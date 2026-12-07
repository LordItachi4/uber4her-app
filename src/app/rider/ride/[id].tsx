import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { LiveMap, type MapPin } from '../../../components/LiveMap';
import { Button, Card, colors, FareStepper, Note, Row, s, Screen } from '../../../components/ui';
import { RateBox, RatingBadge } from '../../../components/Stars';
import { ADMIN_WHATSAPP } from '../../../lib/config';
import { minimumOffer, money } from '../../../lib/fares';
import { openLink, showDialog } from '../../../lib/dialog';
import { useAuth } from '../../../lib/auth';
import { shareTrip, sos, tripText } from '../../../lib/safety';
import { errorText, supabase } from '../../../lib/supabase';
import { PASSENGER_LABEL, PAYMENT_LABEL, STATUS_LABEL, type Driver, type Profile, type Rating, type Ride, type RideOffer } from '../../../lib/types';

type OfferView = RideOffer & { driver?: Driver; person?: Profile };

export default function RideScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { profile } = useAuth();
  const [ride, setRide] = useState<Ride | null>(null);
  const [driver, setDriver] = useState<Driver | null>(null);
  const [driverProfile, setDriverProfile] = useState<Profile | null>(null);
  const [busy, setBusy] = useState(false);
  const [offers, setOffers] = useState<OfferView[]>([]);
  const [newOffer, setNewOffer] = useState('');
  const [offerBusy, setOfferBusy] = useState<string | null>(null);
  const [myRating, setMyRating] = useState<Rating | null | undefined>(undefined);

  const rideDone = ride?.status === 'completed';
  useEffect(() => {
    if (!rideDone || !profile) return;
    supabase
      .from('ratings')
      .select('*')
      .eq('ride_id', id)
      .eq('rater_id', profile.id)
      .maybeSingle()
      .then(({ data }) => setMyRating((data as Rating | null) ?? null));
  }, [rideDone, id, profile]);

  const loadOffers = useCallback(async () => {
    const { data } = await supabase.from('ride_offers').select('*').eq('ride_id', id).eq('status', 'pending').order('amount');
    const list = (data as RideOffer[]) ?? [];
    const ids = list.map((o) => o.driver_id);
    const [d, p] = ids.length
      ? await Promise.all([supabase.from('drivers').select('*').in('id', ids), supabase.from('profiles').select('*').in('id', ids)])
      : [{ data: [] }, { data: [] }];
    setOffers(
      list.map((o) => ({
        ...o,
        driver: ((d.data as Driver[]) ?? []).find((x) => x.id === o.driver_id),
        person: ((p.data as Profile[]) ?? []).find((x) => x.id === o.driver_id),
      })),
    );
  }, [id]);

  useEffect(() => {
    loadOffers();
    const ch = supabase
      .channel(`offers-${id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'ride_offers', filter: `ride_id=eq.${id}` }, () => loadOffers())
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [id, loadOffers]);

  const loadDriver = useCallback(async (driverId: string | null) => {
    if (!driverId) return;
    const [d, p] = await Promise.all([
      supabase.from('drivers').select('*').eq('id', driverId).maybeSingle(),
      supabase.from('profiles').select('*').eq('id', driverId).maybeSingle(),
    ]);
    setDriver(d.data as Driver | null);
    setDriverProfile(p.data as Profile | null);
  }, []);

  useEffect(() => {
    supabase
      .from('rides')
      .select('*')
      .eq('id', id)
      .single()
      .then(({ data }) => {
        setRide(data as Ride | null);
        loadDriver((data as Ride | null)?.driver_id ?? null);
      });
    const ch = supabase
      .channel(`ride-${id}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'rides', filter: `id=eq.${id}` }, (pl) => {
        const r = pl.new as Ride;
        setRide(r);
        loadDriver(r.driver_id);
      })
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [id, loadDriver]);

  // Follow the driver's live position.
  const driverId = ride?.driver_id;
  useEffect(() => {
    if (!driverId) return;
    const ch = supabase
      .channel(`driver-${driverId}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'drivers', filter: `id=eq.${driverId}` }, (pl) =>
        setDriver(pl.new as Driver),
      )
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [driverId]);

  if (!ride)
    return (
      <Screen>
        <Text style={s.p}>Loading…</Text>
      </Screen>
    );

  const pins: MapPin[] = [];
  if (ride.pickup_lat != null && ride.pickup_lng != null)
    pins.push({ id: 'pickup', lat: ride.pickup_lat, lng: ride.pickup_lng, label: 'Pickup', color: colors.ok });
  if (ride.dropoff_lat != null && ride.dropoff_lng != null && ride.status !== 'arrived')
    pins.push({ id: 'dropoff', lat: ride.dropoff_lat, lng: ride.dropoff_lng, label: 'Drop-off', color: colors.accent });
  if (driver?.lat != null && driver?.lng != null && ['accepted', 'arrived', 'in_progress'].includes(ride.status))
    pins.push({ id: 'driver', lat: driver.lat, lng: driver.lng, label: driver.plate });

  const canCancel = ['requested', 'accepted', 'arrived'].includes(ride.status);
  const live = ride.status !== 'cancelled' && ride.status !== 'completed';

  async function choose(o: OfferView) {
    setOfferBusy(o.id);
    const { error } = await supabase.rpc('choose_offer', { offer: o.id });
    setOfferBusy(null);
    if (error) showDialog('Could not accept', errorText(error));
    loadOffers();
  }

  async function changeOffer() {
    const amount = Number(newOffer);
    if (!amount) return;
    const lowest = minimumOffer(ride!.fare_estimate);
    if (amount < lowest) return showDialog('Offer too low', `The lowest offer for this trip is ${money(lowest)}.`);
    setOfferBusy('change');
    const { error } = await supabase.rpc('change_offer', { ride: ride!.id, amount });
    setOfferBusy(null);
    if (error) showDialog('Could not change your offer', errorText(error));
    else setNewOffer('');
  }

  function cancel() {
    showDialog('Cancel this ride?', undefined, [
      { text: 'Keep ride', style: 'cancel' },
      {
        text: 'Cancel ride',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          const { error } = await supabase.rpc('cancel_ride', { ride: ride!.id, reason: 'Cancelled by rider' });
          setBusy(false);
          if (error) showDialog('Could not cancel', errorText(error));
        },
      },
    ]);
  }

  return (
    <Screen>
      <Text style={s.h1}>{STATUS_LABEL[ride.status]}</Text>
      <Text style={s.p}>Booking {ride.code}</Text>

      {ride.status === 'cancelled' && (
        <Note tone="error">
          {ride.cancelled_by === 'driver' ? `The driver cancelled: ${ride.cancel_reason ?? ''}` : 'This ride was cancelled.'}
        </Note>
      )}

      {ride.status === 'requested' && (
        <>
          <Card title={`Your offer: ${money(ride.offered_fare)}`}>
            <Text style={s.hint}>
              Nearby drivers can accept your price or offer a different one. Pick the offer you like.
              {ride.fare_estimate ? ` Suggested fare: ${money(ride.fare_estimate)}; lowest offer ${money(minimumOffer(ride.fare_estimate))}.` : ''}
            </Text>
            <Text style={[s.label, { marginTop: 12 }]}>Change your offer</Text>
            <FareStepper value={newOffer || String(ride.offered_fare)} min={minimumOffer(ride.fare_estimate)} onChange={setNewOffer} />
            <Button
              title="Update offer"
              kind="secondary"
              busy={offerBusy === 'change'}
              disabled={!newOffer || Number(newOffer) === Number(ride.offered_fare)}
              onPress={changeOffer}
            />
          </Card>
          <Text style={[s.label, { fontSize: 16 }]}>Offers from drivers ({offers.length})</Text>
          {offers.length === 0 && <Text style={s.p}>Waiting for drivers to respond…</Text>}
          {offers.map((o) => {
            const same = Number(o.amount) === Number(ride.offered_fare);
            return (
              <Card key={o.id} style={{ borderColor: same ? colors.accent : colors.line }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <View style={{ flexShrink: 1 }}>
                    <Text style={{ fontWeight: '600', color: colors.ink, fontSize: 16 }}>{o.person?.full_name ?? 'Driver'}</Text>
                    <RatingBadge avg={o.person?.rating_avg} count={o.person?.rating_count} />
                    {o.driver && (
                      <Text style={s.hint}>
                        {o.driver.car_colour} {o.driver.car_make} · {o.driver.plate}
                      </Text>
                    )}
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={{ fontSize: 22, fontWeight: '700', color: colors.ink }}>{money(o.amount)}</Text>
                    <Text style={[s.hint, { marginTop: 0 }]}>{same ? 'Your price' : 'Counter-offer'}</Text>
                  </View>
                </View>
                <Button title={`Accept ${money(o.amount)}`} busy={offerBusy === o.id} onPress={() => choose(o)} />
              </Card>
            );
          })}
        </>
      )}

      {pins.length > 0 && <LiveMap pins={pins} />}

      {driver && driverProfile && ride.status !== 'cancelled' && (
        <Card title="Your driver">
          <Row label="Name" value={driverProfile.full_name} />
          <Row label="Rating" value={<RatingBadge avg={driverProfile.rating_avg} count={driverProfile.rating_count} />} />
          <Row label="Car" value={`${driver.car_colour} ${driver.car_make}`} />
          <Row label="Plate" value={driver.plate} />
          <Note tone="info">Check the plate and ask the driver to say your name before you get in.</Note>
          <Button
            title={`Call ${driverProfile.full_name.split(' ')[0]}`}
            kind="secondary"
            onPress={() => openLink(`tel:${driverProfile.phone}`, `Call ${driverProfile.phone}`)}
          />
        </Card>
      )}

      {ride.status === 'completed' && ride.driver_id && myRating !== undefined && (
        <Card title={myRating ? 'Thanks for your rating' : 'How was your trip?'}>
          {myRating ? (
            <Text style={s.p}>
              You gave {'★'.repeat(myRating.stars)}
              {myRating.comment ? ` · “${myRating.comment}”` : ''}
            </Text>
          ) : (
            <RateBox
              title={`Rate ${driverProfile?.full_name.split(' ')[0] ?? 'your driver'}`}
              onSubmit={async (stars, comment) => {
                const { data, error } = await supabase.rpc('rate_ride', { ride: ride.id, stars, comment });
                if (error) showDialog('Could not send rating', errorText(error));
                else setMyRating(data as Rating);
              }}
            />
          )}
          <Text style={s.hint}>Low ratings are reviewed by the team.</Text>
          <Button
            title="Report a problem"
            kind="secondary"
            onPress={async () => {
              await supabase.from('incidents').insert({ ride_id: ride.id, reporter_id: profile!.id, kind: 'report', description: `Problem reported after ride ${ride.code}` });
              openLink(`https://wa.me/${ADMIN_WHATSAPP}?text=${encodeURIComponent(`Problem with ride ${ride.code}: `)}`, `WhatsApp support: +${ADMIN_WHATSAPP}`);
            }}
          />
        </Card>
      )}

      <Card title="Trip">
        <Row label="From" value={ride.pickup_text} />
        <Row label="To" value={ride.dropoff_text} />
        <Row label="Payment" value={PAYMENT_LABEL[ride.payment_method]} />
        <Row label="Fare" value={ride.fare != null ? `${money(ride.fare)} agreed` : `${money(ride.offered_fare)} offered`} />
        <Text style={[s.label, { marginTop: 8 }]}>Passengers</Text>
        {ride.passengers.map((p, i) => (
          <Text key={i} style={{ color: colors.ink }}>
            • {p.name} ({PASSENGER_LABEL[p.type]})
          </Text>
        ))}
      </Card>

      {live && (
        <>
          <Button
            title={ride.trusted_contact_name ? `Share trip with ${ride.trusted_contact_name}` : 'Share trip details'}
            kind="secondary"
            onPress={() => shareTrip(tripText(ride, driver, driverProfile), ride.trusted_contact_phone)}
          />
          <Button title="SOS – I need help" kind="danger" onPress={() => sos(ride, profile!.id)} />
        </>
      )}
      {canCancel && <Button title="Cancel ride" kind="secondary" onPress={cancel} busy={busy} />}
    </Screen>
  );
}
