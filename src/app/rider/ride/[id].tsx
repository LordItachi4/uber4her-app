import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Text } from 'react-native';
import { LiveMap, type MapPin } from '../../../components/LiveMap';
import { Button, Card, colors, Note, Row, s, Screen } from '../../../components/ui';
import { openLink, showDialog } from '../../../lib/dialog';
import { useAuth } from '../../../lib/auth';
import { shareTrip, sos, tripText } from '../../../lib/safety';
import { errorText, supabase } from '../../../lib/supabase';
import { PASSENGER_LABEL, PAYMENT_LABEL, STATUS_LABEL, type Driver, type Profile, type Ride } from '../../../lib/types';

export default function RideScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { profile } = useAuth();
  const [ride, setRide] = useState<Ride | null>(null);
  const [driver, setDriver] = useState<Driver | null>(null);
  const [driverProfile, setDriverProfile] = useState<Profile | null>(null);
  const [busy, setBusy] = useState(false);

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
  if (driver?.lat != null && driver?.lng != null && ['accepted', 'arrived', 'in_progress'].includes(ride.status))
    pins.push({ id: 'driver', lat: driver.lat, lng: driver.lng, label: driver.plate });

  const canCancel = ['requested', 'accepted', 'arrived'].includes(ride.status);
  const live = ride.status !== 'cancelled' && ride.status !== 'completed';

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

      {pins.length > 0 && <LiveMap pins={pins} />}

      {driver && driverProfile && ride.status !== 'cancelled' && (
        <Card title="Your driver">
          <Row label="Name" value={driverProfile.full_name} />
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

      <Card title="Trip">
        <Row label="From" value={ride.pickup_text} />
        <Row label="To" value={ride.dropoff_text} />
        <Row label="Payment" value={PAYMENT_LABEL[ride.payment_method]} />
        {ride.fare != null && <Row label="Fare" value={`N$${ride.fare}`} />}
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
