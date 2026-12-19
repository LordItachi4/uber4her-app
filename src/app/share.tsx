// Public trip share page (Task D2): /share?t=<token>. No sign-in. It calls ONE function, trip_share_view,
// which returns only the driver's first name, car and plate, the status, the pickup and drop-off areas and
// the driver's last position while the trip is under way. No phone numbers, full names or exact addresses.
// Refreshes every 15 seconds. An unknown, revoked or expired link shows nothing about the trip.
import { Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { LiveMap } from '../components/LiveMap';
import { dc, space, type } from '../driver/theme';
import { DriverScreen } from '../driver/ui/DriverScreen';
import { Hint, KeyValue, Notice, Section } from '../driver/ui/Section';
import { StatusBadge, type BadgeTone } from '../driver/ui/StatusBadge';
import { LoadingState } from '../driver/ui/States';
import { BRAND, EMERGENCY_NUMBER } from '../lib/config';
import { supabase } from '../lib/supabase';

type View_ = {
  status: string; ended: boolean; driver_first_name: string | null; car: string | null; plate: string | null;
  pickup_area: string | null; dropoff_area: string | null; lat: number | null; lng: number | null; location_at: string | null; updated_at: string;
};
const STATUS: Record<string, { text: string; tone: BadgeTone }> = {
  accepted: { text: 'Driver on the way to the pickup', tone: 'warn' },
  arrived: { text: 'Driver at the pickup', tone: 'warn' },
  in_progress: { text: 'Trip under way', tone: 'good' },
  completed: { text: 'Trip finished', tone: 'neutral' },
  cancelled: { text: 'Trip cancelled', tone: 'neutral' },
};
const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export default function SharedTrip() {
  const { t } = useLocalSearchParams<{ t?: string }>();
  const [trip, setTrip] = useState<View_ | null | undefined>(undefined);
  const [offline, setOffline] = useState(false);

  const load = useCallback(async () => {
    if (!t || !/^[0-9a-f]{64}$/.test(t)) return setTrip(null);
    const { data, error } = await supabase.rpc('trip_share_view', { p_token: t });
    if (error) return setOffline(true);
    setOffline(false);
    setTrip(((data as View_[] | null) ?? [])[0] ?? null);
  }, [t]);

  useEffect(() => {
    load();
    const timer = setInterval(load, 15000);
    return () => clearInterval(timer);
  }, [load]);

  const header = <Stack.Screen options={{ title: 'Shared trip', headerStyle: { backgroundColor: dc.dark }, headerTintColor: dc.onDark }} />;
  if (trip === undefined && !offline) return <>{header}<LoadingState label="Opening the shared trip…" /></>;

  if (!trip) {
    return (
      <DriverScreen>
        {header}
        {offline ? <Notice tone="error">Could not load the trip. Check your internet connection; this page tries again every 15 seconds.</Notice> : (
          <Section title="This link is not active">
            <Text style={{ color: dc.ink, fontSize: type.body, lineHeight: 22 }}>
              The link has expired (links last 12 hours), was turned off by the person who sent it, or is not complete. Ask them to send a new one.
            </Text>
          </Section>
        )}
        <Hint>{`If you think someone is in danger, call the police on ${EMERGENCY_NUMBER}.`}</Hint>
      </DriverScreen>
    );
  }

  const st = STATUS[trip.status] ?? { text: trip.status, tone: 'neutral' as BadgeTone };
  return (
    <DriverScreen>
      {header}
      <Section tone="dark">
        <Text style={{ color: dc.onDarkMuted, fontSize: type.small, fontWeight: '700' }}>{BRAND.toUpperCase()} · SHARED WITH YOU</Text>
        <Text accessibilityRole="header" style={{ color: dc.onDark, fontSize: type.title, fontWeight: '800', marginTop: 4 }}>
          {trip.pickup_area ?? 'Pickup'} → {trip.dropoff_area ?? 'Drop-off'}
        </Text>
        <View style={{ marginTop: space.s, alignSelf: 'flex-start' }}>
          <StatusBadge text={st.text} tone={st.tone} />
        </View>
      </Section>
      {offline ? <Notice tone="warn">Connection lost. Showing the last update; trying again every 15 seconds.</Notice> : null}

      {trip.ended ? (
        <Notice tone="info" icon="check-circle-outline">This trip is over, so its location is no longer shared.</Notice>
      ) : trip.lat != null && trip.lng != null ? (
        <>
          <LiveMap pins={[{ id: 'car', lat: trip.lat, lng: trip.lng, label: trip.plate ?? 'Car', color: dc.accent }]} height={300} />
          <Hint>{trip.location_at ? `Car position from ${time(trip.location_at)}.` : 'Car position time unknown.'}</Hint>
        </>
      ) : (
        <Notice tone="warn">The driver's phone has not shared a position yet.</Notice>
      )}

      <Section title="The car">
        <KeyValue label="Driver" value={trip.driver_first_name ?? '–'} />
        <KeyValue label="Car" value={trip.car || '–'} />
        <KeyValue label="Number plate" value={trip.plate ?? '–'} strong />
      </Section>
      <Hint>{`Updated ${time(trip.updated_at)}. This page refreshes every 15 seconds. In an emergency call the police on ${EMERGENCY_NUMBER}.`}</Hint>
    </DriverScreen>
  );
}
