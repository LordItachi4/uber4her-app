import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { Button, Card, Choice, colors, Note, Row, s } from '../../components/ui';
import { openLink, showDialog } from '../../lib/dialog';
import { errorText, supabase } from '../../lib/supabase';
import { RatingBadge } from '../../components/Stars';
import { PricingAdmin } from '../../components/PricingAdmin';
import { PASSENGER_LABEL, STATUS_LABEL, type Driver, type Profile, type Ride } from '../../lib/types';

type Incident = {
  id: string;
  ride_id: string | null;
  reporter_id: string;
  kind: 'sos' | 'report';
  description: string | null;
  lat: number | null;
  lng: number | null;
  resolved: boolean;
  created_at: string;
};

type Tab = 'alerts' | 'rides' | 'pricing';

// Today's admin tools (moved here unchanged from src/app/admin/index.tsx in Task A1). They stay available
// inside the new dashboard until the Safety, Rides, Finance and Settings pages replace them.
// The Drivers tab moved to the Drivers page in Task A3 (admins can no longer edit the drivers table directly).
// Their changes are recorded in admin_audit_log by database triggers (011_admin_foundation.sql).
export default function ClassicAdmin() {
  const [tab, setTab] = useState<Tab>('alerts');
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [people, setPeople] = useState<Record<string, Profile>>({});
  const [rides, setRides] = useState<Ride[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);

  const load = useCallback(async () => {
    const [d, p, r, i] = await Promise.all([
      supabase.from('drivers').select('*').order('created_at', { ascending: false }),
      supabase.from('profiles').select('*'),
      supabase.from('rides').select('*').order('created_at', { ascending: false }).limit(50),
      supabase.from('incidents').select('*').eq('resolved', false).order('created_at', { ascending: false }),
    ]);
    setDrivers((d.data as Driver[]) ?? []);
    setPeople(Object.fromEntries(((p.data as Profile[]) ?? []).map((x) => [x.id, x])));
    setRides((r.data as Ride[]) ?? []);
    setIncidents((i.data as Incident[]) ?? []);
  }, []);

  useEffect(() => {
    load();
    const ch = supabase
      .channel('admin')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'incidents' }, (pl) => {
        if (pl.eventType === 'INSERT' && (pl.new as Incident).kind === 'sos') showDialog('SOS received', 'Open Alerts now.');
        load();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rides' }, () => load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'drivers' }, () => load())
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [load]);

  return (
    <View style={{ maxWidth: 880, gap: 4 }}>
      <Note tone="info">These are the admin tools from the phone app, kept here until the new pages replace them. Drivers now have their own page in the sidebar. Every change you make is recorded in the audit log.</Note>
      <Choice<Tab>
        options={[
          { value: 'alerts', label: `Alerts (${incidents.length})` },
          { value: 'rides', label: 'Rides' },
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

      {tab === 'alerts' && (
        <>
          {incidents.length === 0 && <Text style={s.p}>No open alerts.</Text>}
          <WatchList people={Object.values(people)} rides={rides} onChange={load} />
          {incidents.map((i) => {
            const who = people[i.reporter_id];
            return (
              <Card key={i.id} style={{ borderColor: i.kind === 'sos' ? colors.danger : colors.line }}>
                <Text style={{ fontWeight: '700', color: i.kind === 'sos' ? colors.danger : colors.ink }}>
                  {i.kind === 'sos' ? 'SOS' : 'Report'} · {new Date(i.created_at).toLocaleString()}
                </Text>
                <Row label="From" value={who ? `${who.full_name} (${who.role})` : '…'} />
                {i.description ? <Row label="Details" value={i.description} /> : null}
                {who && <Button title={`Call ${who.full_name.split(' ')[0]}`} onPress={() => openLink(`tel:${who.phone}`, `Call ${who.phone}`)} />}
                {i.lat != null && (
                  <Button title="Open location" kind="secondary" onPress={() => openLink(`https://maps.google.com/?q=${i.lat},${i.lng}`)} />
                )}
                <Button
                  title="Mark resolved"
                  kind="secondary"
                  onPress={async () => {
                    await supabase.from('incidents').update({ resolved: true }).eq('id', i.id);
                    load();
                  }}
                />
              </Card>
            );
          })}
        </>
      )}

      {tab === 'rides' &&
        rides.map((r) => (
          <Card key={r.id}>
            <Text style={{ fontWeight: '600', color: colors.ink }}>
              {r.code} · {STATUS_LABEL[r.status]}
            </Text>
            <Text style={s.hint}>{new Date(r.created_at).toLocaleString()}</Text>
            <Row label="Rider" value={people[r.rider_id]?.full_name ?? '…'} />
            <Row label="Driver" value={r.driver_id ? people[r.driver_id]?.full_name ?? '…' : '–'} />
            <Row label="Trip" value={`${r.pickup_text} → ${r.dropoff_text}`} />
            <Row label="Passengers" value={r.passengers.map((p) => `${p.name} (${PASSENGER_LABEL[p.type]})`).join(', ')} />
            <Row label="Fare" value={r.fare != null ? `N$${r.fare} agreed` : `N$${r.offered_fare} offered`} />
            {r.status === 'completed' && <Row label="Payment" value={r.paid ? 'Paid' : 'Not confirmed'} />}
            {r.cancel_reason ? <Row label="Cancelled" value={`${r.cancelled_by}: ${r.cancel_reason}`} /> : null}
            {['requested', 'accepted', 'arrived', 'in_progress'].includes(r.status) && (
              <Button
                title="Cancel ride"
                kind="secondary"
                onPress={async () => {
                  const { error } = await supabase.rpc('cancel_ride', { ride: r.id, reason: 'Cancelled by admin' });
                  if (error) showDialog('Error', errorText(error));
                  load();
                }}
              />
            )}
          </Card>
        ))}

    </View>
  );
}

// People with low ratings and trips whose payment was never confirmed.
function WatchList({ people, rides, onChange }: { people: Profile[]; rides: Ride[]; onChange: () => void }) {
  const low = people.filter((p) => (p.rating_count ?? 0) >= 3 && Number(p.rating_avg) < 3.5);
  const unpaid = rides.filter((r) => r.status === 'completed' && !r.paid);
  const name = (id: string | null) => people.find((p) => p.id === id)?.full_name ?? '…';
  if (!low.length && !unpaid.length) return null;
  return (
    <>
      {low.length > 0 && (
        <Card title="Low ratings (below 3.5)">
          {low.map((p) => (
            <Row key={p.id} label={`${p.full_name} (${p.role})`} value={<RatingBadge avg={p.rating_avg} count={p.rating_count} />} />
          ))}
          <Text style={s.hint}>Call them to talk it through. You can suspend a driver on the Drivers page.</Text>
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
