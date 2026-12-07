import { useCallback, useEffect, useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { Button, Card, colors, FareStepper, Field, Note, Row, s, Screen } from '../../components/ui';
import { RateBox, RatingBadge } from '../../components/Stars';
import { money } from '../../lib/fares';
import { openLink, showDialog } from '../../lib/dialog';
import { useAuth } from '../../lib/auth';
import { mapsLink, watchPosition } from '../../lib/location';
import { sos } from '../../lib/safety';
import { errorText, supabase } from '../../lib/supabase';
import { PASSENGER_LABEL, PAYMENT_LABEL, type Driver, type Profile, type Rating, type Ride, type RideOffer } from '../../lib/types';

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
  const [myOffers, setMyOffers] = useState<RideOffer[]>([]);
  const [done, setDone] = useState<Ride[]>([]);
  const [ratedRides, setRatedRides] = useState<Set<string>>(new Set());
  const [people, setPeople] = useState<Record<string, Profile>>({});
  const [busy, setBusy] = useState<string | null>(null);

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
    const { data: offers } = await supabase.from('ride_offers').select('*').eq('driver_id', me.id).eq('status', 'pending');
    setMyOffers((offers as RideOffer[]) ?? []);
    const [{ data: completed }, { data: myRatings }] = await Promise.all([
      supabase.from('rides').select('*').eq('driver_id', me.id).eq('status', 'completed').order('created_at', { ascending: false }).limit(100),
      supabase.from('ratings').select('*').eq('rater_id', me.id),
    ]);
    const doneList = (completed as Ride[]) ?? [];
    setDone(doneList);
    setRatedRides(new Set(((myRatings as Rating[]) ?? []).map((x) => x.ride_id)));
    const riderIds = [...new Set([...rides, ...doneList].map((r) => r.rider_id))];
    if (riderIds.length) {
      const { data: ps } = await supabase.from('profiles').select('*').in('id', riderIds);
      setPeople(Object.fromEntries(((ps as Profile[]) ?? []).map((p) => [p.id, p])));
    }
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
      .on('postgres_changes', { event: '*', schema: 'public', table: 'ride_offers', filter: `driver_id=eq.${me.id}` }, () => load())
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [load, me.id]);

  // Share live location while online (only while the app is open).
  useEffect(() => {
    if (!driver.is_online) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    watchPosition(({ lat, lng }) => {
      supabase.from('drivers').update({ lat, lng, location_at: new Date().toISOString() }).eq('id', driver.id).then();
    }).then((fn) => {
      if (cancelled) fn();
      else stop = fn;
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [driver.is_online, driver.id]);

  async function setOnline(v: boolean) {
    const { error } = await supabase.from('drivers').update({ is_online: v }).eq('id', driver.id);
    if (error) showDialog('Could not change status', errorText(error));
  }

  async function act(key: string, fn: () => PromiseLike<{ error: unknown }>) {
    setBusy(key);
    const { error } = await fn();
    setBusy(null);
    if (error) showDialog('Something went wrong', errorText(error));
    load();
  }

  function refuse() {
    showDialog(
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
          <Row label="Rider rating" value={<RatingBadge avg={rider?.rating_avg} count={rider?.rating_count} />} />
          <Row label="Pickup" value={current.pickup_text} />
          <Row label="Drop-off" value={current.dropoff_text} />
          <Row label="Payment" value={PAYMENT_LABEL[current.payment_method]} />
          <Row label="Agreed fare" value={money(current.fare)} />
          {current.notes ? <Row label="Notes" value={current.notes} /> : null}
          <Text style={[s.label, { marginTop: 10 }]}>Check these names at pickup. Only these people may ride:</Text>
          {current.passengers.map((p, i) => (
            <Text key={i} style={{ color: colors.ink, fontSize: 16 }}>
              {i + 1}. {p.name} – {PASSENGER_LABEL[p.type]}
            </Text>
          ))}

          {current.status === 'accepted' && (
            <>
              <Button title="Navigate to pickup" kind="secondary" onPress={() => openLink(mapsLink(current.pickup_lat, current.pickup_lng, current.pickup_text))} />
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
              <Button title="Navigate to drop-off" kind="secondary" onPress={() => openLink(mapsLink(current.dropoff_lat, current.dropoff_lng, current.dropoff_text))} />
              <Button
                title={`Complete trip · collect ${money(current.fare)}`}
                busy={busy === 'adv'}
                onPress={() => act('adv', () => supabase.rpc('advance_ride', { ride: current.id, new_status: 'completed' }))}
              />
            </>
          )}
          {rider && <Button title="Call rider" kind="secondary" onPress={() => openLink(`tel:${rider.phone}`, `Call ${rider.phone}`)} />}
          {current.status !== 'in_progress' && <Button title="Refuse ride" kind="secondary" busy={busy === 'refuse'} onPress={refuse} />}
          <Button title="SOS – I need help" kind="danger" onPress={() => sos(current, me.id)} />
        </Card>
      ) : driver.is_online ? (
        <>
          <Text style={[s.label, { fontSize: 16, marginTop: 6 }]}>Ride requests</Text>
          {open.length === 0 && <Text style={s.p}>No requests right now. New ones appear here automatically.</Text>}
          {open.map((r) => (
            <RequestCard key={r.id} ride={r} rider={people[r.rider_id]} myOffer={myOffers.find((o) => o.ride_id === r.id)} onDone={load} />
          ))}
        </>
      ) : (
        <Text style={s.p}>Go online to see ride requests.</Text>
      )}

      {done
        .filter((r) => !r.paid || !ratedRides.has(r.id))
        .slice(0, 5)
        .map((r) => (
          <FinishUp key={r.id} ride={r} rider={people[r.rider_id]} rated={ratedRides.has(r.id)} onDone={load} />
        ))}

      {done.length > 0 && <Earnings rides={done} />}

      <Button title="Update my documents" kind="secondary" onPress={onEditDocs} style={{ marginTop: 20 }} />
      <Button title="Sign out" kind="secondary" onPress={signOut} />
    </Screen>
  );
}

// One open request: accept at the rider's price, or send a counter-offer.
function RequestCard({ ride, rider, myOffer, onDone }: { ride: Ride; rider?: Profile; myOffer?: RideOffer; onDone: () => void }) {
  const [counter, setCounter] = useState(String(Number(ride.offered_fare) + 10));
  const [showCounter, setShowCounter] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  async function send(amount: number, key: string) {
    setBusy(key);
    const { error } = await supabase.rpc('make_offer', { ride: ride.id, amount });
    setBusy(null);
    if (error) showDialog('Could not send offer', errorText(error));
    setShowCounter(false);
    onDone();
  }

  async function withdraw() {
    if (!myOffer) return;
    setBusy('withdraw');
    const { error } = await supabase.rpc('withdraw_offer', { offer: myOffer.id });
    setBusy(null);
    if (error) showDialog('Could not withdraw', errorText(error));
    onDone();
  }

  return (
    <Card style={myOffer ? { borderColor: colors.accent } : undefined}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
        <Text style={{ fontWeight: '600', color: colors.ink, flexShrink: 1 }}>
          {ride.pickup_text} → {ride.dropoff_text}
        </Text>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={{ fontSize: 22, fontWeight: '700', color: colors.ink }}>{money(ride.offered_fare)}</Text>
          <Text style={[s.hint, { marginTop: 0 }]}>rider offers</Text>
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center', marginTop: 4 }}>
        <Text style={{ color: colors.ink, fontSize: 13 }}>{rider?.full_name ?? 'Rider'}</Text>
        <RatingBadge avg={rider?.rating_avg} count={rider?.rating_count} />
      </View>
      <Text style={s.hint}>
        {ride.passengers.length} passenger{ride.passengers.length > 1 ? 's' : ''}:{' '}
        {ride.passengers.map((p) => `${p.name} (${PASSENGER_LABEL[p.type].toLowerCase()})`).join(', ')}
      </Text>
      <Text style={s.hint}>
        {PAYMENT_LABEL[ride.payment_method]}
        {ride.fare_estimate ? ` · suggested ${money(ride.fare_estimate)}` : ''}
        {ride.notes ? ` · ${ride.notes}` : ''}
      </Text>

      {myOffer ? (
        <>
          <Note tone="info">
            You offered {money(myOffer.amount)}. Waiting for the rider to choose.
          </Note>
          {Number(myOffer.amount) !== Number(ride.offered_fare) && (
            <Button title={`Match her price, ${money(ride.offered_fare)}`} busy={busy === 'accept'} onPress={() => send(Number(ride.offered_fare), 'accept')} />
          )}
          <Button title="Withdraw my offer" kind="secondary" busy={busy === 'withdraw'} onPress={withdraw} />
        </>
      ) : showCounter ? (
        <>
          <Text style={[s.label, { marginTop: 10 }]}>Your price</Text>
          <FareStepper value={counter} onChange={setCounter} />
          <Button title={`Send offer of ${money(Number(counter) || 0)}`} busy={busy === 'counter'} disabled={!Number(counter)} onPress={() => send(Number(counter), 'counter')} />
          <Button title="Back" kind="secondary" onPress={() => setShowCounter(false)} />
        </>
      ) : (
        <>
          <Button title={`Accept for ${money(ride.offered_fare)}`} busy={busy === 'accept'} onPress={() => send(Number(ride.offered_fare), 'accept')} />
          <Button title="Offer a different price" kind="secondary" onPress={() => setShowCounter(true)} />
        </>
      )}
    </Card>
  );
}

// After a trip: confirm the fare was paid and rate the rider.
function FinishUp({ ride, rider, rated, onDone }: { ride: Ride; rider?: Profile; rated: boolean; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <Card title={`Finish up · ${ride.code}`}>
      <Row label="Rider" value={rider?.full_name ?? '…'} />
      <Row label="Trip" value={`${ride.pickup_area ?? ride.pickup_text} → ${ride.dropoff_area ?? ride.dropoff_text}`} />
      <Row label="Fare" value={`${money(ride.fare)} · ${PAYMENT_LABEL[ride.payment_method]}`} />
      {!ride.paid ? (
        <Button
          title={`I received ${money(ride.fare)}`}
          busy={busy}
          onPress={async () => {
            setBusy(true);
            const { error } = await supabase.rpc('confirm_payment', { ride: ride.id });
            setBusy(false);
            if (error) showDialog('Could not confirm', errorText(error));
            onDone();
          }}
        />
      ) : (
        <Note tone="info">Payment confirmed.</Note>
      )}
      {!ride.paid && (
        <Text style={s.hint}>Not paid? Tell support on WhatsApp and leave this open; the team will follow up.</Text>
      )}
      {!rated && (
        <View style={{ marginTop: 12 }}>
          <RateBox
            title={`Rate ${rider?.full_name.split(' ')[0] ?? 'the rider'}`}
            onSubmit={async (stars, comment) => {
              const { error } = await supabase.rpc('rate_ride', { ride: ride.id, stars, comment });
              if (error) showDialog('Could not send rating', errorText(error));
              onDone();
            }}
          />
        </View>
      )}
    </Card>
  );
}

function Earnings({ rides }: { rides: Ride[] }) {
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const weekAgo = Date.now() - 7 * 864e5;
  const sum = (list: Ride[]) => list.reduce((t, r) => t + Number(r.fare ?? 0), 0);
  const today = rides.filter((r) => new Date(r.created_at) >= startOfDay);
  const week = rides.filter((r) => new Date(r.created_at).getTime() >= weekAgo);
  const unpaid = rides.filter((r) => !r.paid);
  return (
    <Card title="Your earnings">
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <View style={{ flex: 1 }}>
          <Text style={s.hint}>Today</Text>
          <Text style={{ fontSize: 22, fontWeight: '700', color: colors.ink }}>{money(sum(today))}</Text>
          <Text style={[s.hint, { marginTop: 0 }]}>{today.length} trip{today.length === 1 ? '' : 's'}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={s.hint}>Last 7 days</Text>
          <Text style={{ fontSize: 22, fontWeight: '700', color: colors.ink }}>{money(sum(week))}</Text>
          <Text style={[s.hint, { marginTop: 0 }]}>{week.length} trip{week.length === 1 ? '' : 's'}</Text>
        </View>
      </View>
      {unpaid.length > 0 && <Note>{unpaid.length} trip{unpaid.length === 1 ? '' : 's'} not marked paid ({money(sum(unpaid))}).</Note>}
    </Card>
  );
}
