import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { Button, Card, Choice, colors, Note, Row, s } from '../../components/ui';
import { showDialog } from '../../lib/dialog';
import { errorText, supabase } from '../../lib/supabase';
import { RatingBadge } from '../../components/Stars';
import { PricingAdmin } from '../../components/PricingAdmin';
import { type Driver, type Profile, type Ride } from '../../lib/types';

type Tab = 'watch' | 'pricing';

// Today's admin tools (moved here unchanged from src/app/admin/index.tsx in Task A1). They stay available
// inside the new dashboard until the Safety, Rides, Finance and Settings pages replace them.
// The Drivers tab moved to the Drivers page in Task A3, the Alerts tab to Safety & Incidents in Task A4 and the
// Rides tab to the Rides page in Task A5 (admins can no longer edit drivers or incidents directly, and cancel
// rides only through admin_cancel_ride with a reason). Low-rated passengers moved to Passengers in A6; low-rated
// drivers and the unpaid list stay here until later tasks.
// Their changes are recorded in admin_audit_log by database triggers (011_admin_foundation.sql).
export default function ClassicAdmin() {
  const [tab, setTab] = useState<Tab>('watch');
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [people, setPeople] = useState<Record<string, Profile>>({});
  const [rides, setRides] = useState<Ride[]>([]);

  const load = useCallback(async () => {
    const [d, p, r] = await Promise.all([
      supabase.from('drivers').select('*').order('created_at', { ascending: false }),
      supabase.from('profiles').select('*'),
      supabase.from('rides').select('*').order('created_at', { ascending: false }).limit(50),
    ]);
    setDrivers((d.data as Driver[]) ?? []);
    setPeople(Object.fromEntries(((p.data as Profile[]) ?? []).map((x) => [x.id, x])));
    setRides((r.data as Ride[]) ?? []);
  }, []);

  useEffect(() => {
    load();
    const ch = supabase
      .channel('admin')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rides' }, () => load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'drivers' }, () => load())
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [load]);

  return (
    <View style={{ maxWidth: 880, gap: 4 }}>
      <Note tone="info">These are the admin tools from the phone app, kept here until the new pages replace them. Rides, Passengers, Drivers and Safety & Incidents now have their own pages in the sidebar. Every change you make is recorded in the audit log.</Note>
      <Choice<Tab>
        options={[
          { value: 'watch', label: 'Ratings & payments' },
          { value: 'pricing', label: 'Pricing' },
        ]}
        value={tab}
        onChange={setTab}
      />

      {tab === 'pricing' && (
        <PricingAdmin
          openRequests={rides.filter((r) => r.status === 'requested').length}
          onlineDrivers={drivers.filter((d) => d.is_online && d.status === 'approved').length}
        />
      )}

      {tab === 'watch' && <WatchList people={Object.values(people)} rides={rides} onChange={load} />}

    </View>
  );
}

// People with low ratings and trips whose payment was never confirmed.
function WatchList({ people, rides, onChange }: { people: Profile[]; rides: Ride[]; onChange: () => void }) {
  // Passengers with low ratings moved to the Passengers page (Task A6); drivers stay here for now.
  const low = people.filter((p) => p.role === 'driver' && (p.rating_count ?? 0) >= 3 && Number(p.rating_avg) < 3.5);
  const unpaid = rides.filter((r) => r.status === 'completed' && !r.paid);
  const name = (id: string | null) => people.find((p) => p.id === id)?.full_name ?? '…';
  if (!low.length && !unpaid.length) return <Note tone="info">No low ratings and no unconfirmed payments right now.</Note>;
  return (
    <>
      {low.length > 0 && (
        <Card title="Drivers with low ratings (below 3.5)">
          {low.map((p) => (
            <Row key={p.id} label={`${p.full_name} (${p.role})`} value={<RatingBadge avg={p.rating_avg} count={p.rating_count} />} />
          ))}
          <Text style={s.hint}>Call them to talk it through. You can suspend a driver on the Drivers page. Passengers with low ratings are on the Passengers page.</Text>
        </Card>
      )}
      {unpaid.length > 0 && (
        <Card title="Payment not confirmed">
          {unpaid.map((r) => (
            <View key={r.id} style={{ borderTopWidth: 1, borderColor: colors.line, paddingTop: 8, marginTop: 8 }}>
              <Row label={`${r.code} · ${name(r.rider_id)} with ${name(r.driver_id)}`} value={`N$${r.fare}`} />
              <Button
                title="Mark paid"
                kind="secondary"
                onPress={async () => {
                  const { error } = await supabase.rpc('admin_mark_paid', { ride: r.id });
                  if (error) showDialog('Error', errorText(error));
                  onChange();
                }}
              />
            </View>
          ))}
        </Card>
      )}
    </>
  );
}
