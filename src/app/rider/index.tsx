import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Button, Card, Check, Choice, colors, FareStepper, Field, Note, Row, s, Screen } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { AreaPicker, OTHER_AREA } from '../../components/AreaPicker';
import { AREAS, distanceKm, estimateFare, findArea, money } from '../../lib/fares';
import { currentPosition } from '../../lib/location';
import { errorText, supabase } from '../../lib/supabase';
import {
  ACTIVE,
  PASSENGER_LABEL,
  STATUS_LABEL,
  type Passenger,
  type PassengerType,
  type PaymentMethod,
  type Ride,
} from '../../lib/types';

const TYPES = (Object.keys(PASSENGER_LABEL) as PassengerType[]).map((t) => ({ value: t, label: PASSENGER_LABEL[t] }));

export default function RiderHome() {
  const { profile, signOut } = useAuth();
  const [rides, setRides] = useState<Ride[]>([]);
  const [pickupArea, setPickupArea] = useState('');
  const [pickup, setPickup] = useState('');
  const [pickupGps, setPickupGps] = useState<{ lat: number; lng: number } | null>(null);
  const [dropoffArea, setDropoffArea] = useState('');
  const [dropoff, setDropoff] = useState('');
  const [when, setWhen] = useState<'now' | 'later'>('now');
  const [laterText, setLaterText] = useState('');
  const [pay, setPay] = useState<PaymentMethod>('cash');
  const [selfRiding, setSelfRiding] = useState(true);
  const [others, setOthers] = useState<Passenger[]>([]);
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [agree, setAgree] = useState(false);
  const [offer, setOffer] = useState('');
  const [offerTouched, setOfferTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [locBusy, setLocBusy] = useState(false);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    const { data } = await supabase.from('rides').select('*').order('created_at', { ascending: false }).limit(10);
    setRides((data as Ride[]) ?? []);
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const active = rides.filter((r) => ACTIVE.includes(r.status));
  const passengers: Passenger[] = [
    ...(selfRiding ? [{ name: profile?.full_name ?? 'Me', type: 'woman' as const }] : []),
    ...others,
  ];

  const from = pickupGps ?? findArea(pickupArea);
  const to = findArea(dropoffArea);
  const estimate = estimateFare(from, to);
  // Start her offer at the suggested fare until she changes it herself.
  const suggested = estimate?.fare;
  useEffect(() => {
    if (!offerTouched) setOffer(suggested ? String(suggested) : '');
  }, [suggested, offerTouched]);

  async function useMyLocation() {
    setLocBusy(true);
    try {
      const pos = await currentPosition();
      if (!pos) setErr('Location permission was not given. Type your pickup instead.');
      else {
        setPickupGps(pos);
        // Pick the nearest listed area so the fare can be estimated.
        const nearest = [...AREAS].sort((a, b) => distanceKm(pos, a) - distanceKm(pos, b))[0];
        if (!pickupArea && distanceKm(pos, nearest) < 5) setPickupArea(nearest.name);
      }
    } finally {
      setLocBusy(false);
    }
  }

  async function book() {
    setErr('');
    if (!pickupArea || !dropoffArea) return setErr('Choose a pickup and a drop-off area.');
    if (pickupArea === OTHER_AREA && !pickup.trim()) return setErr('Describe where we should pick you up.');
    if (dropoffArea === OTHER_AREA && !dropoff.trim()) return setErr('Describe where you are going.');
    if (when === 'later' && !laterText.trim()) return setErr('Say when you need the ride, e.g. "Sat 18:30".');
    if (!passengers.length) return setErr('Add at least one passenger.');
    if (passengers.some((p) => !p.name.trim())) return setErr('Give every passenger a name.');
    if (!passengers.some((p) => p.type === 'woman')) return setErr('At least one adult woman must be riding.');
    if (passengers.length > 4) return setErr('A car takes up to 4 passengers. Please make two bookings.');
    const offered = Number(offer);
    if (!offered || offered < 1) return setErr('Enter the fare you offer in N$.');
    if (offered > 5000) return setErr('That fare is too high. Please check the amount.');
    if (!agree) return setErr('Please tick the box about listed passengers.');

    setBusy(true);
    try {
      const { data, error } = await supabase
        .from('rides')
        .insert({
          rider_id: profile!.id,
          pickup_area: pickupArea,
          pickup_text: place(pickup, pickupArea),
          pickup_lat: from?.lat ?? null,
          pickup_lng: from?.lng ?? null,
          dropoff_area: dropoffArea,
          dropoff_text: place(dropoff, dropoffArea),
          dropoff_lat: to?.lat ?? null,
          dropoff_lng: to?.lng ?? null,
          fare_estimate: estimate?.fare ?? null,
          offered_fare: offered,
          payment_method: pay,
          passengers: passengers.map((p) => ({ name: p.name.trim(), type: p.type })),
          trusted_contact_name: contactName.trim() || null,
          trusted_contact_phone: contactPhone.trim() || null,
          notes: [when === 'later' ? `Scheduled: ${laterText.trim()}` : '', notes.trim()].filter(Boolean).join(' · ') || null,
        })
        .select()
        .single();
      if (error) throw error;
      setPickup(''); setPickupGps(null); setDropoff(''); setPickupArea(''); setDropoffArea(''); setOfferTouched(false); setOthers([]); setNotes(''); setAgree(false); setLaterText('');
      router.push(`/rider/ride/${(data as Ride).id}`);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Text style={s.h1}>Hi {profile?.full_name.split(' ')[0]}</Text>

      {active.map((r) => (
        <Pressable key={r.id} onPress={() => router.push(`/rider/ride/${r.id}`)}>
          <Card style={{ borderColor: colors.accent }}>
            <Text style={{ color: colors.accent, fontWeight: '600' }}>{STATUS_LABEL[r.status]} · {r.code}</Text>
            <Text style={{ color: colors.ink, marginTop: 4 }}>{r.pickup_text} → {r.dropoff_text}</Text>
            <Text style={s.hint}>Tap to open</Text>
          </Card>
        </Pressable>
      ))}

      <Card title="Where to?">
        <AreaPicker label="Pickup area" value={pickupArea} onChange={setPickupArea} />
        <Field label="Pickup details" value={pickup} onChangeText={setPickup} placeholder="Street and house number, or landmark" />
        <Button
          title={pickupGps ? 'GPS location added ✓' : 'Use my current location'}
          kind="secondary"
          busy={locBusy}
          onPress={useMyLocation}
          style={{ marginTop: -4, marginBottom: 12 }}
        />
        <AreaPicker label="Drop-off area" value={dropoffArea} onChange={setDropoffArea} />
        <Field label="Drop-off details" value={dropoff} onChangeText={setDropoff} placeholder="Street and house number, or landmark" />
        <Text style={s.label}>Your offer</Text>
        <FareStepper value={offer} onChange={(v) => { setOffer(v); setOfferTouched(true); }} />
        <Text style={[s.hint, { marginTop: -6, marginBottom: 12 }]}>
          {estimate
            ? `Suggested fare for about ${estimate.km} km: ${money(estimate.fare)}. Offer what you think is fair. Drivers accept or counter, and you choose.`
            : 'Choose both areas to see a suggested fare. Drivers accept your offer or counter, and you choose.'}
        </Text>
        <Text style={s.label}>When</Text>
        <Choice options={[{ value: 'now', label: 'Now' }, { value: 'later', label: 'Later' }]} value={when} onChange={setWhen} />
        {when === 'later' && <Field label="Date and time" value={laterText} onChangeText={setLaterText} placeholder="e.g. Sat 18:30" />}
        <Text style={s.label}>Payment</Text>
        <Choice
          options={[{ value: 'cash', label: 'Cash' }, { value: 'eft', label: 'EFT' }, { value: 'ewallet', label: 'eWallet' }]}
          value={pay}
          onChange={setPay}
        />
      </Card>

      <Card title="Who is riding?">
        <Check checked={selfRiding} onToggle={() => setSelfRiding(!selfRiding)} label="I am riding" />
        {others.map((p, i) => (
          <View key={i} style={{ borderTopWidth: 1, borderColor: colors.line, paddingTop: 10, marginTop: 6 }}>
            <Field
              label={`Passenger ${i + (selfRiding ? 2 : 1)}`}
              value={p.name}
              onChangeText={(t) => setOthers(others.map((o, j) => (j === i ? { ...o, name: t } : o)))}
              placeholder="Full name"
            />
            <Choice options={TYPES} value={p.type} onChange={(t) => setOthers(others.map((o, j) => (j === i ? { ...o, type: t } : o)))} />
            <Button title="Remove" kind="secondary" onPress={() => setOthers(others.filter((_, j) => j !== i))} />
          </View>
        ))}
        {passengers.length < 4 && (
          <Button title="+ Add passenger" kind="secondary" onPress={() => setOthers([...others, { name: '', type: 'woman' }])} />
        )}
        <Text style={[s.hint, { marginTop: 10 }]}>
          Riders are women. A man or boy can come only if you add him here by name. Your driver checks names at pickup.
        </Text>
      </Card>

      <Card title="Safety">
        <Field label="Trusted contact name (optional)" value={contactName} onChangeText={setContactName} />
        <Field label="Trusted contact phone (optional)" value={contactPhone} onChangeText={setContactPhone} keyboardType="phone-pad" hint="You can share your live trip with them from the ride screen." />
        <Field label="Notes for the driver (optional)" value={notes} onChangeText={setNotes} placeholder="Gate code, luggage, child seat..." multiline />
        <Check
          checked={agree}
          onToggle={() => setAgree(!agree)}
          label="I understand the driver may refuse anyone not listed on this booking."
        />
      </Card>

      {err ? <Note tone="error">{err}</Note> : null}
      <Button title="Request ride" onPress={book} busy={busy} />

      {rides.some((r) => !ACTIVE.includes(r.status)) && (
        <Card title="Past rides" style={{ marginTop: 20 }}>
          {rides.filter((r) => !ACTIVE.includes(r.status)).map((r) => (
            <Row key={r.id} label={`${new Date(r.created_at).toLocaleDateString()} · ${r.dropoff_text}`} value={STATUS_LABEL[r.status]} />
          ))}
        </Card>
      )}
      <Button title="Sign out" kind="secondary" onPress={signOut} style={{ marginTop: 20 }} />
    </Screen>
  );
}

function place(detail: string, area: string) {
  const d = detail.trim();
  if (area === OTHER_AREA) return d;
  return d ? `${d}, ${area}` : area;
}
