import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { Button, Card, Choice, colors, Field, Note, Row, s } from '../../components/ui';
import { openLink, showDialog } from '../../lib/dialog';
import { errorText, supabase } from '../../lib/supabase';
import { RatingBadge } from '../../components/Stars';
import { PricingAdmin } from '../../components/PricingAdmin';
import { DriverPhoto } from '../../components/DriverPhoto';
import { ageOn, approvalProblems, clearanceTooOld, idBirthDate } from '../../lib/driverChecks';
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

type Tab = 'alerts' | 'drivers' | 'rides' | 'pricing';

// Today's admin tools (moved here unchanged from src/app/admin/index.tsx in Task A1). They stay available
// inside the new dashboard until the Drivers, Safety, Rides, Finance and Settings pages replace them.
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

  const pending = drivers.filter((d) => d.status === 'pending').length;

  return (
    <View style={{ maxWidth: 880, gap: 4 }}>
      <Note tone="info">These are the admin tools from the phone app, kept here until the new pages replace them. Every change you make is recorded in the audit log.</Note>
      <Choice<Tab>
        options={[
          { value: 'alerts', label: `Alerts (${incidents.length})` },
          { value: 'drivers', label: `Drivers${pending ? ` (${pending} to check)` : ''}` },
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

      {tab === 'drivers' && (
        <>
          {drivers.length === 0 && <Text style={s.p}>No driver applications yet.</Text>}
          {[...drivers]
            .sort((a, b) => Number(b.status === 'pending') - Number(a.status === 'pending'))
            .map((d) => (
              <DriverCard key={d.id} driver={d} person={people[d.id]} onChange={load} />
            ))}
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

function DriverCard({ driver: d, person, onChange }: { driver: Driver; person?: Profile; onChange: () => void }) {
  const [note, setNote] = useState(d.admin_note ?? '');
  const [busy, setBusy] = useState(false);
  const today = new Date().toISOString().slice(0, 10);
  const expired = (v: string) => v < today;
  const problems = approvalProblems(d);
  const dateRow = (label: string, v: string) => (
    <Row label={label} value={<Text style={{ color: expired(v) ? colors.danger : colors.ink }}>{v}{expired(v) ? ' (expired)' : ''}</Text>} />
  );

  async function setStatus(status: Driver['status']) {
    setBusy(true);
    const { error } = await supabase.from('drivers').update({ status, admin_note: note.trim() || null }).eq('id', d.id);
    setBusy(false);
    if (error) showDialog('Could not update', errorText(error));
    onChange();
  }

  return (
    <Card>
      <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center', marginBottom: 6 }}>
        <DriverPhoto path={d.selfie_path} name={person?.full_name} size={72} />
        <View style={{ flex: 1 }}>
          <Text style={{ fontWeight: '700', color: colors.ink }}>
            {person?.full_name ?? '…'} · {d.status}
            {d.is_online ? ' · online' : ''}
          </Text>
          <Text style={s.hint}>{d.selfie_path ? `Selfie taken ${d.selfie_at ? new Date(d.selfie_at).toLocaleDateString() : ''}` : 'No selfie yet'}</Text>
        </View>
      </View>
      {person && <Row label="Phone" value={person.phone} />}
      {person && <Row label="Rating" value={<RatingBadge avg={person.rating_avg} count={person.rating_count} />} />}
      <Row label="ID number" value={d.id_number ? `${d.id_number}${idBirthDate(d.id_number) ? ` (age ${ageOn(idBirthDate(d.id_number)!)})` : ''}` : 'Not given'} />
      {d.licence_expiry ? dateRow("Driver's licence expiry", d.licence_expiry) : <Row label="Driver's licence expiry" value="Not given" />}
      <Row label="Car" value={`${d.car_colour} ${d.car_make}, ${d.plate}`} />
      <Row label="Permit no." value={d.permit_number} />
      {dateRow('Permit expiry', d.permit_expiry)}
      {dateRow('PrDP expiry', d.prdp_expiry)}
      {dateRow('Roadworthy expiry', d.roadworthy_expiry)}
      {dateRow('Insurance expiry', d.insurance_expiry)}
      <Row
        label="Police clearance"
        value={<Text style={{ color: clearanceTooOld(d.police_clearance_date) ? colors.danger : colors.ink }}>{d.police_clearance_date}{clearanceTooOld(d.police_clearance_date) ? ' (over 6 months)' : ''}</Text>}
      />
      {d.status === 'pending' && (
        <Note>Meet her before approving. Check the original ID card (number and face match the selfie), driver's licence, permit, PrDP, roadworthy, insurance and police clearance. Call one reference.</Note>
      )}
      <Field label="Note to driver (optional)" value={note} onChangeText={setNote} />
      {d.status !== 'approved' &&
        (problems.length === 0 ? (
          <Button title="Approve" busy={busy} onPress={() => setStatus('approved')} />
        ) : (
          <Note tone="error">Cannot approve yet: {problems.join('; ')}.</Note>
        ))}
      {d.status !== 'suspended' && <Button title="Suspend" kind="secondary" busy={busy} onPress={() => setStatus('suspended')} />}
      {d.status === 'suspended' && <Button title="Move back to review" kind="secondary" busy={busy} onPress={() => setStatus('pending')} />}
    </Card>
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
          <Text style={s.hint}>Call them to talk it through. You can pause a driver under Drivers.</Text>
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
