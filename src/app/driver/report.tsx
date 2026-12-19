// Report a problem (Task D2): about one of her recent rides, or not about a ride.
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { ReportForm } from '../../driver/components/ReportForm';
import { dc, space, touch, type } from '../../driver/theme';
import { DriverScreen } from '../../driver/ui/DriverScreen';
import { Section } from '../../driver/ui/Section';
import { useAuth } from '../../lib/auth';
import { supabase } from '../../lib/supabase';
import type { Ride } from '../../lib/types';

export default function Report() {
  const { ride: rideParam } = useLocalSearchParams<{ ride?: string }>();
  const { profile } = useAuth();
  const [rides, setRides] = useState<Pick<Ride, 'id' | 'code' | 'created_at' | 'status'>[]>([]);
  const [chosen, setChosen] = useState<string | null>(rideParam ?? null);

  useEffect(() => {
    if (!profile) return;
    supabase.from('rides').select('id, code, created_at, status').eq('driver_id', profile.id).order('created_at', { ascending: false }).limit(5)
      .then(({ data }) => setRides((data as typeof rides | null) ?? []));
  }, [profile]);

  const chosenRide = rides.find((r) => r.id === chosen);
  const option = (id: string | null, label: string) => {
    const on = chosen === id;
    return (
      <Pressable key={id ?? 'none'} accessibilityRole="radio" accessibilityState={{ checked: on }} onPress={() => setChosen(id)}
        style={{ minHeight: touch.min, flexDirection: 'row', alignItems: 'center', gap: space.s, borderBottomWidth: 1, borderColor: dc.line }}>
        <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: dc.ink, alignItems: 'center', justifyContent: 'center' }}>
          {on ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: dc.ink }} /> : null}
        </View>
        <Text style={{ color: dc.ink, fontSize: type.body }}>{label}</Text>
      </Pressable>
    );
  };

  return (
    <DriverScreen>
      <Section title="Which ride?">
        <View accessibilityRole="radiogroup">
          {rides.map((r) => option(r.id, `${r.code} · ${new Date(r.created_at).toLocaleDateString([], { day: 'numeric', month: 'short' })}`))}
          {option(null, 'Not about a ride')}
        </View>
      </Section>
      <Section title="Report a problem">
        <ReportForm key={chosen ?? 'none'} rideId={chosen} rideCode={chosenRide?.code} as="driver" />
      </Section>
    </DriverScreen>
  );
}
