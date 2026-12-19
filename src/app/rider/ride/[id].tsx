import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { LiveMap, type MapPin } from '../../../components/LiveMap';
import { Button, Card, colors, FareStepper, Note, Row, s, Screen } from '../../../components/ui';
import { RateBox, RatingBadge } from '../../../components/Stars';
import { money } from '../../../lib/fares';
import { FareBreakdown } from '../../../components/FareBreakdown';
import { DriverPhoto } from '../../../components/DriverPhoto';
import { FareChangeBox, NegotiationHistory } from '../../../components/Negotiation';
import { rankOffers, validatePassengerOffer } from '../../../pricing/negotiation';
import { usePricingConfig } from '../../../pricing/useQuote';
import { openLink, showDialog } from '../../../lib/dialog';
import { useAuth } from '../../../lib/auth';
import { loadContacts, raiseSos, shareTripLink, tripText } from '../../../lib/safety';
import { ReportForm } from '../../../driver/components/ReportForm';
import { errorText, supabase } from '../../../lib/supabase';
import { PASSENGER_LABEL, PAYMENT_LABEL, STATUS_LABEL, type OfferCard, type Rating, type Ride, type RideDriver } from '../../../lib/types';

const TRIP_ACTIVE: Ride['status'][] = ['accepted', 'arrived', 'in_progress'];

export default function RideScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { profile } = useAuth();
  const [ride, setRide] = useState<Ride | null>(null);
  // Her driver, from the server's ride_driver(): phone, photo and location only during the trip.
  const [driver, setDriver] = useState<RideDriver | null>(null);
  const [busy, setBusy] = useState(false);
  const [offers, setOffers] = useState<OfferCard[]>([]);
  const [newOffer, setNewOffer] = useState('');
  const [offerBusy, setOfferBusy] = useState<string | null>(null);
  const [myRating, setMyRating] = useState<Rating | null | undefined>(undefined);
  const [reporting, setReporting] = useState(false);
  const pricing = usePricingConfig();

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
    // Safe driver details only (no documents, distance rounded): see 010_privacy.sql.
    const { data } = await supabase.rpc('ride_offers_for_rider', { ride: id });
    setOffers((data as OfferCard[] | null) ?? []);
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
    if (!driverId) return setDriver(null);
    const { data } = await supabase.rpc('ride_driver', { ride: id });
    setDriver(((data as RideDriver[] | null) ?? [])[0] ?? null);
  }, [id]);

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

  // Follow the driver's live position while the trip is active. The server shares it only then,
  // so we ask every 5 seconds (her phone sends it about every 10 seconds).
  const driverId = ride?.driver_id ?? null;
  const tracking = ride != null && TRIP_ACTIVE.includes(ride.status);
  useEffect(() => {
    if (!driverId || !tracking) return;
    const t = setInterval(() => loadDriver(driverId), 5000);
    return () => clearInterval(t);
  }, [driverId, tracking, loadDriver]);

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
    pins.push({ id: 'dropoff', lat: ride.dropoff_lat, lng: ride.dropoff_lng, label: 'Drop-off', color: colors.charcoal });
  if (driver?.lat != null && driver?.lng != null && TRIP_ACTIVE.includes(ride.status))
    pins.push({ id: 'driver', lat: driver.lat, lng: driver.lng, label: driver.plate, color: '#c98a00' });

  const canCancel = ['requested', 'accepted', 'arrived'].includes(ride.status);
  const live = ride.status !== 'cancelled' && ride.status !== 'completed';

  async function choose(o: OfferCard) {
    setOfferBusy(o.id);
    const { error } = await supabase.rpc('choose_offer', { offer: o.id });
    setOfferBusy(null);
    if (error) showDialog('Could not accept', errorText(error));
    loadOffers();
  }

  const limits = {
    recommended: Number(ride.recommended_fare ?? ride.offered_fare),
    minimum: Number(ride.minimum_fare ?? 1),
    max_offer: Number(ride.max_offer ?? 5000),
    max_counter: Number(ride.max_counter ?? 5000),
  };
  const changesLeft = Math.max(0, pricing.max_offer_changes - (ride.offer_changes ?? 0));
  const ranked = rankOffers(offers.map((o) => ({ ...o, amount: Number(o.amount), rating: o.rating_avg })));
  const cheapest = ranked[0]?.id;

  async function decline(o: OfferCard) {
    setOfferBusy(o.id + '-no');
    const { error } = await supabase.rpc('decline_offer', { offer: o.id });
    setOfferBusy(null);
    if (error) showDialog('Could not decline', errorText(error));
    loadOffers();
  }

  async function changeOffer() {
    const amount = Number(newOffer);
    if (!amount) return;
    const check = validatePassengerOffer(limits, amount, ride!.offer_changes ?? 0, pricing.max_offer_changes);
    if (!check.ok) return showDialog('Cannot change your offer', check.message);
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
            {ride.recommended_fare != null && (
              <FareBreakdown
                title="Price when you booked"
                quote={{ recommended: limits.recommended, minimum: limits.minimum, distance_km: ride.distance_km ?? 0, duration_min: ride.duration_min ?? 0, multiplier: ride.price_multiplier ?? undefined }}
              />
            )}
            <Text style={s.hint}>
              Nearby drivers can accept your price or send a counter-offer. Accept the one you like, or decline a counter-offer.
            </Text>
            <Text style={[s.label, { marginTop: 12 }]}>Raise or lower your offer</Text>
            {changesLeft > 0 ? (
              <>
                <FareStepper value={newOffer || String(ride.offered_fare)} min={limits.minimum} max={limits.max_offer} step={5} onChange={setNewOffer} />
                <Button
                  title="Update offer"
                  kind="secondary"
                  busy={offerBusy === 'change'}
                  disabled={!newOffer || Number(newOffer) === Number(ride.offered_fare)}
                  onPress={changeOffer}
                />
                <Text style={s.hint}>
                  From {money(limits.minimum)} to {money(limits.max_offer)}. {changesLeft} change{changesLeft === 1 ? '' : 's'} left.
                </Text>
              </>
            ) : (
              <Text style={s.hint}>You have used all your offer changes for this ride.</Text>
            )}
          </Card>
          <Text style={[s.label, { fontSize: 16 }]}>Offers from drivers ({offers.length})</Text>
          {offers.length === 0 && <Text style={s.p}>Waiting for drivers to respond…</Text>}
          {offers.length > 1 && <Text style={s.hint}>Sorted by price, lowest first.</Text>}
          {ranked.map((o) => {
            const same = Number(o.amount) === Number(ride.offered_fare);
            const diff = Number(o.amount) - Number(ride.offered_fare);
            return (
              <Card key={o.id} style={{ borderColor: same ? colors.accent : colors.line }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                  <DriverPhoto path={o.selfie_path} name={o.first_name ?? undefined} size={52} />
                  <View style={{ flexShrink: 1, flex: 1 }}>
                    <Text style={{ fontWeight: '600', color: colors.ink, fontSize: 16 }}>{o.first_name ?? 'Driver'}</Text>
                    <RatingBadge avg={o.rating_avg} count={o.rating_count} />
                    <Text style={s.hint}>
                      {o.car_colour} {o.car_make} · {o.plate}
                    </Text>
                    {o.km_away != null && <Text style={[s.hint, { marginTop: 0 }]}>About {Number(o.km_away)} km away</Text>}
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={{ fontSize: 22, fontWeight: '700', color: colors.ink }}>{money(o.amount)}</Text>
                    <Text style={[s.hint, { marginTop: 0 }]}>
                      {same ? 'Your price' : `Counter-offer (${diff > 0 ? '+' : '−'}${money(Math.abs(diff))})`}
                    </Text>
                    {o.id === cheapest && offers.length > 1 ? <Text style={[s.hint, { marginTop: 0, color: colors.ok }]}>Lowest price</Text> : null}
                  </View>
                </View>
                <Button title={`Accept ${money(o.amount)}`} busy={offerBusy === o.id} onPress={() => choose(o)} />
                {!same && <Button title="Decline" kind="secondary" busy={offerBusy === o.id + '-no'} onPress={() => decline(o)} />}
              </Card>
            );
          })}
        </>
      )}

      {pins.length > 0 && <LiveMap pins={pins} />}

      {profile && <FareChangeBox ride={ride} meId={profile.id} />}

      {driver && ride.status !== 'cancelled' && (
        <Card title={tracking ? 'Your driver' : 'Your driver on this trip'}>
          {tracking && (
            <View style={{ alignItems: 'center', marginBottom: 10 }}>
              <DriverPhoto path={driver.selfie_path} name={driver.name} size={120} />
            </View>
          )}
          <Row label="Name" value={driver.name} />
          <Row label="Rating" value={<RatingBadge avg={driver.rating_avg} count={driver.rating_count} />} />
          <Row label="Car" value={`${driver.car_colour} ${driver.car_make}`} />
          <Row label="Plate" value={driver.plate} />
          {tracking && (
            <Note tone="info">Check that the driver is the woman in this photo, check the plate, and ask her to say your name before you get in.</Note>
          )}
          {driver.phone && (
            <Button
              title={`Call ${driver.name.split(' ')[0]}`}
              kind="secondary"
              onPress={() => openLink(`tel:${driver.phone}`, `Call ${driver.phone}`)}
            />
          )}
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
              title={`Rate ${driver?.name.split(' ')[0] ?? 'your driver'}`}
              onSubmit={async (stars, comment) => {
                const { data, error } = await supabase.rpc('rate_ride', { ride: ride.id, stars, comment });
                if (error) showDialog('Could not send rating', errorText(error));
                else setMyRating(data as Rating);
              }}
            />
          )}
          <Text style={s.hint}>Low ratings are reviewed by the team.</Text>
          {reporting ? (
            <ReportForm rideId={ride.id} rideCode={ride.code} as="rider" />
          ) : (
            <Button title="Report a problem" kind="secondary" onPress={() => setReporting(true)} />
          )}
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

      <NegotiationHistory rideId={ride.id} refreshKey={`${ride.offered_fare}-${ride.fare}-${ride.status}-${offers.length}`} />

      {live && (
        <>
          <Button
            title={ride.trusted_contact_name ? `Share trip with ${ride.trusted_contact_name}` : 'Share trip details'}
            kind="secondary"
            onPress={async () => {
              // Trusted contact on the booking first, then her saved emergency contacts (Task D2).
              const saved = (await loadContacts()).map((c) => c.phone);
              const phones = ride.trusted_contact_phone ? [ride.trusted_contact_phone, ...saved.filter((p) => p !== ride.trusted_contact_phone)] : saved;
              shareTripLink(ride, tripText(ride, driver), phones);
            }}
          />
          <Button title="SOS – I need help" kind="danger" onPress={() => raiseSos(ride)} />
        </>
      )}
      {canCancel && <Button title="Cancel ride" kind="secondary" onPress={cancel} busy={busy} />}
    </Screen>
  );
}
