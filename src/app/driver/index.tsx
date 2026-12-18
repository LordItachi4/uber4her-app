import { useCallback, useEffect, useRef, useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { Button, Card, colors, FareStepper, Field, Note, Row, s, Screen } from '../../components/ui';
import { RateBox, RatingBadge } from '../../components/Stars';
import { money } from '../../lib/fares';
import { toast } from '../../lib/alerts';
import { FareChangeBox, NegotiationHistory } from '../../components/Negotiation';
import { driverEarnings, type PricingConfig } from '../../pricing/engine';
import { canDriverAccept, driverFloor, validateCounter } from '../../pricing/negotiation';
import { usePricingConfig } from '../../pricing/useQuote';
import { DriverPhoto } from '../../components/DriverPhoto';
import { MessagesCard } from '../../components/MessagesCard';
import { takeSelfie, uploadSelfie } from '../../lib/selfie';
import { ageOn, CLEARANCE_MAX_MONTHS, clearanceTooOld, idBirthDate, MIN_DRIVER_AGE } from '../../lib/driverChecks';
import { openLink, showDialog } from '../../lib/dialog';
import { useAuth } from '../../lib/auth';
import { mapsLink, watchPosition } from '../../lib/location';
import { sos } from '../../lib/safety';
import { errorText, supabase } from '../../lib/supabase';
import { PASSENGER_LABEL, PAYMENT_LABEL, type Driver, type OpenRequest, type Partner, type Profile, type Rating, type Ride, type RideOffer } from '../../lib/types';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DOC_FIELDS: { key: keyof Driver; label: string; date?: boolean }[] = [
  { key: 'id_number', label: 'Namibian ID number (11 digits)' },
  { key: 'licence_expiry', label: "Driver's licence expiry (YYYY-MM-DD)", date: true },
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
        <MessagesCard />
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
  const [selfie, setSelfie] = useState<string | null>(null); // new photo, not yet uploaded

  async function snap() {
    setErr('');
    try {
      const uri = await takeSelfie();
      if (uri) setSelfie(uri);
    } catch (e) {
      setErr(errorText(e));
    }
  }

  async function submit() {
    setErr('');
    if (!selfie && !existing?.selfie_path) return setErr('Please take a selfie. Riders use it to check who is picking them up.');
    for (const f of DOC_FIELDS) {
      const v = form[f.key]?.trim();
      if (!v) return setErr(`Please fill in: ${f.label}`);
      if (f.date && !DATE.test(v)) return setErr(`${f.label}: use the format 2027-03-31`);
    }
    const born = idBirthDate(form.id_number?.trim());
    if (!born) return setErr('Check your ID number: it should be the 11 digits on your Namibian ID card.');
    if (ageOn(born) < MIN_DRIVER_AGE) return setErr(`Drivers must be at least ${MIN_DRIVER_AGE}.`);
    if (clearanceTooOld(form.police_clearance_date.trim()))
      return setErr(`Your police clearance must be less than ${CLEARANCE_MAX_MONTHS} months old. Please get a new one first.`);
    const today = new Date().toISOString().slice(0, 10);
    const expired = DOC_FIELDS.filter((f) => f.date && f.key !== 'police_clearance_date' && form[f.key] < today);
    if (expired.length) return setErr(`Expired: ${expired.map((f) => f.label.split(' (')[0]).join(', ')}. Renew before applying.`);

    setBusy(true);
    const row: Record<string, string> = Object.fromEntries(DOC_FIELDS.map((f) => [f.key, form[f.key].trim()]));
    if (selfie) {
      try {
        row.selfie_path = await uploadSelfie(profile!.id, selfie);
      } catch (e) {
        setBusy(false);
        return setErr(`Could not upload your selfie: ${errorText(e)}`);
      }
    }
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
      <Card title="Your selfie">
        <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
          <DriverPhoto uri={selfie} path={existing?.selfie_path} name={profile?.full_name} size={88} />
          <View style={{ flex: 1 }}>
            <Text style={s.hint}>
              Face the camera in good light, no sunglasses, hat or mask. The team compares it with your permit, and riders see it
              when you offer them a ride.
            </Text>
          </View>
        </View>
        <Button title={selfie || existing?.selfie_path ? 'Take a new selfie' : 'Take a selfie'} kind={selfie || existing?.selfie_path ? 'secondary' : 'primary'} onPress={snap} />
        {selfie && existing ? <Text style={s.hint}>A new selfie sends your account back for a quick check.</Text> : null}
      </Card>
      <Card title="Car and documents">
        {DOC_FIELDS.map((f) => (
          <Field
            key={f.key}
            label={f.label}
            value={form[f.key]}
            onChangeText={(t) => setForm({ ...form, [f.key]: t })}
            autoCapitalize={f.key === 'plate' ? 'characters' : 'sentences'}
            keyboardType={f.date ? 'numbers-and-punctuation' : f.key === 'id_number' ? 'number-pad' : 'default'}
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
  // Open requests come from the server's open_ride_requests(): areas, pickup street, counts and prices,
  // but no names, phone numbers, pins or notes until the rider chooses her (010_privacy.sql).
  const [open, setOpen] = useState<OpenRequest[]>([]);
  const pricing = usePricingConfig();
  const [current, setCurrent] = useState<Ride | null>(null);
  const [rider, setRider] = useState<Profile | null>(null);
  const [myOffers, setMyOffers] = useState<RideOffer[]>([]);
  const [done, setDone] = useState<Ride[]>([]);
  const [ratedRides, setRatedRides] = useState<Set<string>>(new Set());
  const [people, setPeople] = useState<Record<string, Partner>>({});
  const seenRequests = useRef<Set<string> | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [{ data }, { data: openData }] = await Promise.all([
      supabase.from('rides').select('*').eq('driver_id', me.id).in('status', ['accepted', 'arrived', 'in_progress']).order('created_at'),
      supabase.rpc('open_ride_requests'),
    ]);
    const mine = ((data as Ride[]) ?? [])[0] ?? null;
    setCurrent(mine);
    const requests = (openData as OpenRequest[] | null) ?? [];
    // A banner for requests that appeared since the last check (not for the ones already there on opening).
    if (seenRequests.current) {
      for (const r of requests)
        if (!seenRequests.current.has(r.id))
          toast({ title: 'New ride request', body: `${r.pickup_area ?? 'Pickup'} → ${r.dropoff_area ?? 'Drop-off'} · ${money(r.offered_fare)}`, href: '/driver' });
    }
    seenRequests.current = new Set(requests.map((r) => r.id));
    setOpen(requests);
    const { data: offers } = await supabase.from('ride_offers').select('*').eq('driver_id', me.id);
    setMyOffers((offers as RideOffer[]) ?? []);
    const [{ data: completed }, { data: myRatings }] = await Promise.all([
      supabase.from('rides').select('*').eq('driver_id', me.id).eq('status', 'completed').order('created_at', { ascending: false }).limit(100),
      supabase.from('ratings').select('*').eq('rater_id', me.id),
    ]);
    const doneList = (completed as Ride[]) ?? [];
    setDone(doneList);
    setRatedRides(new Set(((myRatings as Rating[]) ?? []).map((x) => x.ride_id)));
    const riderIds = [...new Set(doneList.map((r) => r.rider_id))];
    if (riderIds.length) {
      const { data: ps } = await supabase.rpc('ride_partners', { ids: riderIds });
      setPeople(Object.fromEntries(((ps as Partner[] | null) ?? []).map((p) => [p.id, p])));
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
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rides', filter: `driver_id=eq.${me.id}` }, () => load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'ride_offers', filter: `driver_id=eq.${me.id}` }, () => load())
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [load, me.id]);

  // Drivers cannot subscribe to other people's rides, so new requests are checked every 10 seconds
  // while she is online (and phones also get a push notification for each new request).
  useEffect(() => {
    if (!driver.is_online) return;
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, [driver.is_online, load]);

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

  // Nearest pickups first; hide requests she passed on.
  const away = (r: OpenRequest) => (r.km_from_me != null ? Number(r.km_from_me) : 999);
  const visibleOpen = open
    .filter((r) => myOffers.find((o) => o.ride_id === r.id)?.status !== 'rejected')
    .sort((a, b) => away(a) - away(b));

  const expiringSoon = (['permit_expiry', 'prdp_expiry', 'roadworthy_expiry', 'insurance_expiry', 'licence_expiry'] as const).filter(
    (k) => driver[k] && new Date(driver[k]!).getTime() - Date.now() < 30 * 864e5,
  );

  return (
    <Screen>
      <MessagesCard />
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center', flexShrink: 1 }}>
            <DriverPhoto path={driver.selfie_path} name={me.full_name} size={44} />
            <View style={{ flexShrink: 1 }}>
            <Text style={{ fontSize: 18, fontWeight: '600', color: colors.ink }}>{driver.is_online ? 'You are online' : 'You are offline'}</Text>
            <Text style={s.hint}>{driver.car_colour} {driver.car_make} · {driver.plate}</Text>
            </View>
          </View>
          <Switch value={driver.is_online} onValueChange={setOnline} trackColor={{ true: colors.accent }} />
        </View>
        {driver.is_online && <Text style={s.hint}>Keep the app open so riders can see where you are.</Text>}
      </Card>

      {expiringSoon.length > 0 && <Note>A document expires within 30 days. Renew it and update your documents so you are not paused.</Note>}

      {current && <FareChangeBox ride={current} meId={me.id} />}
      {current && <NegotiationHistory rideId={current.id} refreshKey={`${current.fare}-${current.status}`} />}

      {current ? (
        <Card title={`Current ride · ${current.code}`} style={{ borderColor: colors.accent }}>
          <Row label="Rider" value={rider?.full_name ?? '…'} />
          <Row label="Rider rating" value={<RatingBadge avg={rider?.rating_avg} count={rider?.rating_count} />} />
          <Row label="Pickup" value={current.pickup_text} />
          <Row label="Drop-off" value={current.dropoff_text} />
          <Row label="Payment" value={PAYMENT_LABEL[current.payment_method]} />
          <Row label="Agreed fare" value={money(current.fare)} />
          {current.driver_earnings != null && <Row label="You earn" value={`${money(current.driver_earnings)} after ${current.commission_pct ?? 0}% commission`} />}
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
          <Text style={[s.label, { fontSize: 16, marginTop: 6 }]}>Ride requests near you</Text>
          {visibleOpen.length === 0 && <Text style={s.p}>No requests right now. New ones appear here automatically.</Text>}
          {visibleOpen.map((r) => (
            <RequestCard
              key={r.id}
              ride={r}
              myOffer={myOffers.find((o) => o.ride_id === r.id)}
              driver={driver}
              pricing={pricing}
              onDone={load}
            />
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

      <MinimumFare driver={driver} pricing={pricing} />

      <Button title="Update my documents" kind="secondary" onPress={onEditDocs} style={{ marginTop: 20 }} />
      <Button title="Sign out" kind="secondary" onPress={signOut} />
    </Screen>
  );
}

// One open request: accept at the rider's price, send a counter-offer, or pass.
// The rules (her minimum, the platform minimum, counter limits) come from src/pricing/negotiation.ts
// and are enforced again by the server.
function RequestCard({ ride, myOffer, driver, pricing, onDone }: {
  ride: OpenRequest; myOffer?: RideOffer; driver: Driver; pricing: PricingConfig; onDone: () => void;
}) {
  const limits = {
    recommended: Number(ride.recommended_fare ?? ride.offered_fare),
    minimum: Number(ride.minimum_fare ?? 1),
    max_offer: Number(ride.max_offer ?? 5000),
    max_counter: Number(ride.max_counter ?? 5000),
  };
  const offered = Number(ride.offered_fare);
  const floor = driverFloor(limits, driver.min_fare);
  const acceptCheck = canDriverAccept(limits, offered, driver.min_fare);
  const countersUsed = myOffer?.counter_count ?? 0;
  const countersLeft = Math.max(0, pricing.max_counters_per_driver - countersUsed);
  const pending = myOffer?.status === 'pending' ? myOffer : undefined;
  const declined = myOffer?.status === 'declined' ? myOffer : undefined;
  const startCounter = Math.min(limits.max_counter, Math.max(floor, limits.recommended > offered ? limits.recommended : offered + 10));
  const [counter, setCounter] = useState(String(startCounter));
  const tooLowForMe = floor > limits.max_counter; // her own minimum is above anything this trip can pay
  const [showCounter, setShowCounter] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const here = ride.km_from_me != null ? Number(ride.km_from_me) : null;
  const pickup = ride.pickup_street && ride.pickup_street !== ride.pickup_area
    ? `${ride.pickup_street}, ${ride.pickup_area ?? ''}`.replace(/, $/, '')
    : ride.pickup_area ?? 'Pickup';
  const who = (
    [[ride.women, 'woman', 'women'], [ride.girls, 'girl', 'girls'], [ride.men, 'man', 'men'], [ride.boys, 'boy', 'boys']] as const
  )
    .filter(([n]) => n > 0)
    .map(([n, one, many]) => `${n} ${n === 1 ? one : many}`)
    .join(', ');

  async function send(amount: number, key: string) {
    if (key === 'counter') {
      const c = validateCounter(limits, offered, amount, driver.min_fare, countersUsed, pricing.max_counters_per_driver);
      if (!c.ok) return showDialog('Cannot send this price', c.message);
    }
    setBusy(key);
    const { error } = await supabase.rpc('make_offer', { ride: ride.id, amount });
    setBusy(null);
    if (error) showDialog('Could not send offer', errorText(error));
    setShowCounter(false);
    onDone();
  }
  async function call(fn: 'withdraw_offer' | 'pass_ride', key: string) {
    setBusy(key);
    const { error } = fn === 'withdraw_offer'
      ? await supabase.rpc('withdraw_offer', { offer: myOffer!.id })
      : await supabase.rpc('pass_ride', { ride: ride.id });
    setBusy(null);
    if (error) showDialog('Something went wrong', errorText(error));
    onDone();
  }

  return (
    <Card style={pending ? { borderColor: colors.accent } : undefined}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
        <View style={{ flexShrink: 1 }}>
          <Text style={{ fontWeight: '600', color: colors.ink }}>Pickup: {pickup}</Text>
          <Text style={{ fontWeight: '600', color: colors.ink, marginTop: 2 }}>Drop-off: {ride.dropoff_area ?? 'In Windhoek'}</Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={{ fontSize: 22, fontWeight: '700', color: colors.ink }}>{money(offered)}</Text>
          <Text style={[s.hint, { marginTop: 0 }]}>rider offers</Text>
        </View>
      </View>
      <Text style={s.hint}>
        Trip {ride.distance_km != null ? `${Number(ride.distance_km).toFixed(1)} km · ${Math.round(Number(ride.duration_min ?? 0))} min` : 'distance unknown'}
        {here != null ? ` · pickup about ${here} km from you` : ''}
      </Text>
      <Text style={s.hint}>
        Recommended {money(limits.recommended)} · you would earn {money(driverEarnings(pricing, offered))} after {pricing.commission_pct}% commission
      </Text>
      <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center', marginTop: 4 }}>
        <Text style={{ color: colors.ink, fontSize: 13 }}>{ride.rider_first_name ?? 'Rider'}</Text>
        <RatingBadge avg={ride.rider_rating_avg} count={ride.rider_rating_count} />
      </View>
      <Text style={s.hint}>
        {ride.passenger_count} passenger{ride.passenger_count > 1 ? 's' : ''}: {who} · {PAYMENT_LABEL[ride.payment_method]}
      </Text>
      <Text style={s.hint}>You see the full address, names and notes once the rider chooses you.</Text>

      {declined && !showCounter && (
        <Note>The rider declined your price of {money(declined.amount)}. You can accept her price, send another price, or pass.</Note>
      )}

      {pending ? (
        <>
          <Note tone="info">
            You offered {money(pending.amount)}. Waiting for the rider to choose.
          </Note>
          {Number(pending.amount) !== offered && acceptCheck.ok && (
            <Button title={`Match her price, ${money(offered)}`} busy={busy === 'accept'} onPress={() => send(offered, 'accept')} />
          )}
          <Button title="Withdraw my offer" kind="secondary" busy={busy === 'withdraw'} onPress={() => call('withdraw_offer', 'withdraw')} />
        </>
      ) : showCounter ? (
        <>
          <Text style={[s.label, { marginTop: 10 }]}>Your price</Text>
          <FareStepper value={counter} min={floor} max={limits.max_counter} step={5} onChange={setCounter} />
          <Text style={[s.hint, { marginTop: -6 }]}>
            From {money(floor)} to {money(limits.max_counter)} · {countersLeft} counter-offer{countersLeft === 1 ? '' : 's'} left · you would earn{' '}
            {money(driverEarnings(pricing, Number(counter) || 0))}
          </Text>
          <Button title={`Send offer of ${money(Number(counter) || 0)}`} busy={busy === 'counter'} disabled={!Number(counter)} onPress={() => send(Number(counter), 'counter')} />
          <Button title="Back" kind="secondary" onPress={() => setShowCounter(false)} />
        </>
      ) : (
        <>
          {acceptCheck.ok ? (
            <Button title={`Accept for ${money(offered)}`} busy={busy === 'accept'} onPress={() => send(offered, 'accept')} />
          ) : (
            <Note>{acceptCheck.message}</Note>
          )}
          {tooLowForMe ? (
            <Text style={s.hint}>This trip can pay at most {money(limits.max_counter)}, which is below your minimum. You can pass.</Text>
          ) : countersLeft > 0 ? (
            <Button title="Offer a different price" kind="secondary" onPress={() => { setCounter(String(startCounter)); setShowCounter(true); }} />
          ) : (
            <Text style={s.hint}>You have used all your counter-offers for this ride.</Text>
          )}
          <Button title="Pass" kind="secondary" busy={busy === 'pass'} onPress={() => call('pass_ride', 'pass')} />
        </>
      )}
    </Card>
  );
}

// Her own lowest fare. She is never asked to drive below it, and it can never be below the
// platform minimum for a trip (the higher of the two always applies).
function MinimumFare({ driver, pricing }: { driver: Driver; pricing: PricingConfig }) {
  const [value, setValue] = useState(driver.min_fare != null ? String(driver.min_fare) : '');
  const [busy, setBusy] = useState(false);
  async function save(v: number | null) {
    setBusy(true);
    // The driver row updates live, so the screen picks up the new value by itself.
    const { error } = await supabase.from('drivers').update({ min_fare: v }).eq('id', driver.id);
    setBusy(false);
    if (error) return showDialog('Could not save', errorText(error));
    showDialog('Saved', v == null ? 'Your minimum is removed.' : `You will not be asked to accept rides below ${money(v)}.`);
  }
  return (
    <Card title="My minimum fare">
      <Text style={s.hint}>
        You will not be offered Accept on rides below this amount. The platform minimum per trip (at least {money(pricing.min_fare)}) always applies too.
        {driver.min_fare != null ? ` Now: ${money(driver.min_fare)}.` : ' Not set.'}
      </Text>
      <FareStepper value={value || String(pricing.min_fare)} min={pricing.min_fare} max={2000} step={5} onChange={setValue} />
      <Button title="Save my minimum" busy={busy} onPress={() => save(Number(value || pricing.min_fare))} />
      {driver.min_fare != null && <Button title="Remove my minimum" kind="secondary" onPress={() => { setValue(''); save(null); }} />}
    </Card>
  );
}

// After a trip: confirm the fare was paid and rate the rider.
function FinishUp({ ride, rider, rated, onDone }: { ride: Ride; rider?: Partner; rated: boolean; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <Card title={`Finish up · ${ride.code}`}>
      <Row label="Rider" value={rider?.first_name ?? '…'} />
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
            title={`Rate ${rider?.first_name ?? 'the rider'}`}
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
  // What she keeps: the agreed fare minus platform commission.
  const sum = (list: Ride[]) => list.reduce((t, r) => t + Number(r.driver_earnings ?? r.fare ?? 0), 0);
  const today = rides.filter((r) => new Date(r.created_at) >= startOfDay);
  const week = rides.filter((r) => new Date(r.created_at).getTime() >= weekAgo);
  const unpaid = rides.filter((r) => !r.paid);
  return (
    <Card title="Your earnings (after commission)">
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
