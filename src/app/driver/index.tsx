import * as Location from 'expo-location';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Linking, Switch, Text, View } from 'react-native';
import { Button, Card, colors, Field, Note, Row, s, Screen } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { mapsLink } from '../../lib/location';
import { sos } from '../../lib/safety';
import { errorText, supabase } from '../../lib/supabase';
import { PASSENGER_LABEL, PAYMENT_LABEL, type Driver, type Profile, type Ride } from '../../lib/types';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DOC_FIELDS: { key: keyof Driver; label: string; date?: boolean }[] = [
  { key: 'car_make', label: 'Car make and model' },
  { key: 'car_colour', label: 'Car colour' },
  { key: 'plate', label: 'Number plate' },
  { key: 'permit_number', label: 'Passenger transport permit number' },
  { key: 'permit_expiry', label: 'Permit expiry (YYYY-MM-DD)', date: true },
  { key: 'prdp_expiry', label: 'PrDP expiry (YYYY-MM-DD)', date: true },
  { key: 'roadworthy_expiry', label: 'Roadworthy / licence disc expiry (YYYY-MM-DD)', date: true },
  { key: 'insurance_expiry', label: 'Passenger insurance expiry (YYYY-MM-DD)', date: true },
  { key: 'police_clearance_date', label: 'Police clearance issue date (YYYY-MM-DD)', date: true },
];

export default function DriverHome() {
  const { profile, signOut } = useAuth();
  const [driver, setDriver] = useState<Driver | null | undefined>(undefined);
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    const { data } = await supabase.from('drivers').select('*').eq('id', profile!.id).maybeSingle();
    setDriver((data as Driver) ?? null);
  }, [profile]);

  useEffect(() => {
    load();
    const ch = supabase
      .channel('me-driver')
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'drivers', filter: `id=eq.${profile!.id}` }, (pl) =>
        setDriver(pl.new as Driver),
      )
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [load, profile]);

  if (driver === undefined)
    return (
      <Screen>
        <Text style={s.p}>Loading…</Text>
      </Screen>
    );

  if (driver === null || editing)
    return (
      <Screen>
        <Application existing={driver} onDone={() => { setEditing(false); load(); }} />
        <Button title="Sign out" kind="secondary" onPress={signOut} style={{ marginTop: 20 }} />
      </Screen>
    );

  if (driver.status !== 'approved')
    return (
      <Screen>
        <Text style={s.h1}>{driver.status === 'pending' ? 'Checking your documents' : 'Account paused'}</Text>
        <Text style={s.p}>
          {driver.status === 'pending'
            ? 'We are checking your permit and documents. Bring the originals to your onboarding meeting. You can start driving once approved.'
            : 'You cannot take rides right now. Please contact support.'}
        </Text>
        {driver.admin_note ? <Note>{driver.admin_note}</Note> : null}
        <Button title="Update my documents" kind="secondary" onPress={() => setEditing(true)} />
        <Button title="Sign out" kind="secondary" onPress={signOut} style={{ marginTop: 20 }} />
      </Screen>
    );

  return <OnDuty driver={driver} me={profile!} onEditDocs={() => setEditing(true)} signOut={signOut} />;
}

function Application({ existing, onDone }: { existing: Driver | null; onDone: () => void }) {
  const { profile } = useAuth();
  const [form, setForm] = useState<Record<string, string>>(() =>
    Object.fromEntries(DOC_FIELDS.map((f) => [f.key, existing ? String(existing[f.key] ?? '') : ''])),
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function submit() {
    setErr('');
    for (const f of DOC_FIELDS) {
      const v = form[f.key]?.trim();
      if (!v) return setErr(`Please fill in: ${f.label}`);
      if (f.date && !DATE.test(v)) return setErr(`${f.label}: use the format 2027-03-31`);
    }
    const today = new Date().toISOString().slice(0, 10);
    const expired = DOC_FIELDS.filter((f) => f.date && f.key !== 'police_clearance_date' && form[f.key] < today);
    if (expired.length) return setErr(`Expired: ${expired.map((f) => f.label.split(' (')[0]).join(', ')}. Renew before applying.`);

    setBusy(true);
    const row = Object.fromEntries(DOC_FIELDS.map((f) => [f.key, form[f.key].trim()]));
    const { error } = existing
      ? await supabase.from('drivers').update(row).eq('id', profile!.id)
      : await supabase.from('drivers').insert({ id: profile!.id, ...row });
    setBusy(false);
    if (error) setErr(errorText(error));
    else onDone();
  }

  return (
    <>
      <Text style={s.h1}>{existing ? 'Update documents' : 'Become a driver'}</Text>
      <Text style={s.p}>
        Only drivers with a valid passenger transport permit can drive with us. Changing any document sends your account back for a
        check.
      </Text>
      <Card>
        {DOC_FIELDS.map((f) => (
          <Field
            key={f.key}
            label={f.label}
            value={form[f.key]}
            onChangeText={(t) => setForm({ ...form, [f.key]: t })}
            autoCapitalize={f.key === 'plate' ? 'characters' : 'sentences'}
            keyboardType={f.date ? 'numbers-and-punctuation' : 'default'}
            placeholder={f.date ? '2027-03-31' : undefined}
          />
        ))}
        {err ? <Note tone="error">{err}</Note> : null}
        <Button title={existing ? 'Save and resubmit' : 'Submit for checking'} onPress={submit} busy={busy} />
      </Card>
    </>
  );
}

function OnDuty({ driver, me, onEditDocs, signOut }: { driver: Driver; me: Profile; onEditDocs: () => void; signOut: () => void }) {
  const [open, setOpen] = useState<Ride[]>([]);
  const [current, setCurrent] = useState<Ride | null>(null);
  const [rider, setRider] = useState<Profile | null>(null);
  const [fare, setFare] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const watch = useRef<Location.LocationSubscription | null>(null);

  const load = useCallback(async () => {
    const { data } = await supabase
      .from('rides')
      .select('*')
      .in('status', ['requested', 'accepted', 'arrived', 'in_progress'])
      .order('created_at');
    const rides = (data as Ride[]) ?? [];
    const mine = rides.find((r) => r.driver_id === me.id) ?? null;
    setCurrent(mine);
    setOpen(rides.filter((r) => r.status === 'requested'));
    if (mine) {
      const { data: p } = await supabase.from('profiles').select('*').eq('id', mine.rider_id).maybeSingle();
      setRider(p as Profile | null);
    } else setRider(null);
  }, [me.id]);

  useEffect(() => {
    load();
    const ch = supabase
      .channel('driver-rides')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rides' }, () => load())
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [load]);

  // Share live location while online (only while the app is open).
  useEffect(() => {
    let cancelled = false;
    async function start() {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted' || cancelled) return;
      watch.current = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, timeInterval: 10000, distanceInterval: 30 },
        (pos) => {
          supabase
            .from('drivers')
            .update({ lat: pos.coords.latitude, lng: pos.coords.longitude, location_at: new Date().toISOString() })
            .eq('id', driver.id)
            .then();
        },
      );
    }
    if (driver.is_online) start();
    return () => {
      cancelled = true;
      watch.current?.remove();
      watch.current = null;
    };
  }, [driver.is_online, driver.id]);

  async function setOnline(v: boolean) {
    const { error } = await supabase.from('drivers').update({ is_online: v }).eq('id', driver.id);
    if (error) Alert.alert('Could not change status', errorText(error));
  }

  async function act(key: string, fn: () => PromiseLike<{ error: unknown }>) {
    setBusy(key);
    const { error } = await fn();
    setBusy(null);
    if (error) Alert.alert('Something went wrong', errorText(error));
    load();
  }

  function refuse() {
    Alert.alert(
      'Refuse this ride?',
      'Use this if someone is trying to ride who is not on the booking, or you feel unsafe.',
      [
        { text: 'Back', style: 'cancel' },
        {
          text: 'Passenger not on booking',
          style: 'destructive',
          onPress: () => act('refuse', () => supabase.rpc('cancel_ride', { ride: current!.id, reason: 'Passenger not listed on the booking' })),
        },
        {
          text: 'I feel unsafe',
          style: 'destructive',
          onPress: () => act('refuse', () => supabase.rpc('cancel_ride', { ride: current!.id, reason: 'Driver felt unsafe' })),
        },
      ],
    );
  }

  const expiringSoon = (['permit_expiry', 'prdp_expiry', 'roadworthy_expiry', 'insurance_expiry'] as const).filter(
    (k) => new Date(driver[k]).getTime() - Date.now() < 30 * 864e5,
  );

  return (
    <Screen>
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <View>
            <Text style={{ fontSize: 18, fontWeight: '600', color: colors.ink }}>{driver.is_online ? 'You are online' : 'You are offline'}</Text>
            <Text style={s.hint}>{driver.car_colour} {driver.car_make} · {driver.plate}</Text>
          </View>
          <Switch value={driver.is_online} onValueChange={setOnline} trackColor={{ true: colors.accent }} />
        </View>
        {driver.is_online && <Text style={s.hint}>Keep the app open so riders can see where you are.</Text>}
      </Card>

      {expiringSoon.length > 0 && <Note>A document expires within 30 days. Renew it and update your documents so you are not paused.</Note>}

      {current ? (
        <Card title={`Current ride · ${current.code}`} style={{ borderColor: colors.accent }}>
          <Row label="Rider" value={rider?.full_name ?? '…'} />
          <Row label="Pickup" value={current.pickup_text} />
          <Row label="Drop-off" value={current.dropoff_text} />
          <Row label="Payment" value={PAYMENT_LABEL[current.payment_method]} />
          {current.notes ? <Row label="Notes" value={current.notes} /> : null}
          <Text style={[s.label, { marginTop: 10 }]}>Check these names at pickup. Only these people may ride:</Text>
          {current.passengers.map((p, i) => (
            <Text key={i} style={{ color: colors.ink, fontSize: 16 }}>
              {i + 1}. {p.name} – {PASSENGER_LABEL[p.type]}
            </Text>
          ))}

          {current.status === 'accepted' && (
            <>
              <Button title="Navigate to pickup" kind="secondary" onPress={() => Linking.openURL(mapsLink(current.pickup_lat, current.pickup_lng, current.pickup_text))} />
              <Button title="I have arrived" busy={busy === 'adv'} onPress={() => act('adv', () => supabase.rpc('advance_ride', { ride: current.id, new_status: 'arrived' }))} />
            </>
          )}
          {current.status === 'arrived' && (
            <Button
              title="Names checked – start trip"
              busy={busy === 'adv'}
              onPress={() => act('adv', () => supabase.rpc('advance_ride', { ride: current.id, new_status: 'in_progress' }))}
            />
          )}
          {current.status === 'in_progress' && (
            <>
              <Button title="Navigate to drop-off" kind="secondary" onPress={() => Linking.openURL(mapsLink(null, null, current.dropoff_text))} />
              <Field label="Fare charged (N$)" value={fare} onChangeText={setFare} keyboardType="decimal-pad" />
              <Button
                title="Complete trip"
                busy={busy === 'adv'}
                onPress={() => {
                  const f = Number(fare);
                  if (!fare || Number.isNaN(f)) return Alert.alert('Enter the fare first');
                  act('adv', () => supabase.rpc('advance_ride', { ride: current.id, new_status: 'completed', final_fare: f }));
                  setFare('');
                }}
              />
            </>
          )}
          {rider && <Button title="Call rider" kind="secondary" onPress={() => Linking.openURL(`tel:${rider.phone}`)} />}
          {current.status !== 'in_progress' && <Button title="Refuse ride" kind="secondary" busy={busy === 'refuse'} onPress={refuse} />}
          <Button title="SOS – I need help" kind="danger" onPress={() => sos(current, me.id)} />
        </Card>
      ) : driver.is_online ? (
        <>
          <Text style={[s.label, { fontSize: 16, marginTop: 6 }]}>Ride requests</Text>
          {open.length === 0 && <Text style={s.p}>No requests right now. New ones appear here automatically.</Text>}
          {open.map((r) => (
            <Card key={r.id}>
              <Text style={{ fontWeight: '600', color: colors.ink }}>{r.pickup_text} → {r.dropoff_text}</Text>
              <Text style={s.hint}>
                {r.passengers.length} passenger{r.passengers.length > 1 ? 's' : ''}:{' '}
                {r.passengers.map((p) => `${p.name} (${PASSENGER_LABEL[p.type].toLowerCase()})`).join(', ')}
              </Text>
              <Text style={s.hint}>{PAYMENT_LABEL[r.payment_method]}{r.notes ? ` · ${r.notes}` : ''}</Text>
              <Button title="Accept" busy={busy === r.id} onPress={() => act(r.id, () => supabase.rpc('accept_ride', { ride: r.id }))} />
            </Card>
          ))}
        </>
      ) : (
        <Text style={s.p}>Go online to see ride requests.</Text>
      )}

      <Button title="Update my documents" kind="secondary" onPress={onEditDocs} style={{ marginTop: 20 }} />
      <Button title="Sign out" kind="secondary" onPress={signOut} />
    </Screen>
  );
}
