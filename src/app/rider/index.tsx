import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Button, Card, Check, Choice, colors, FareStepper, Field, Note, Row, s, Screen } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { LiveMap, type MapPin } from '../../components/LiveMap';
import { PlacePicker } from '../../components/PlacePicker';
import { money } from '../../lib/fares';
import { validatePassengerOffer } from '../../pricing/negotiation';
import { useQuote } from '../../pricing/useQuote';
import { FareBreakdown } from '../../components/FareBreakdown';
import { MessagesCard } from '../../components/MessagesCard';
import { nearestArea, streetOf, type Place } from '../../lib/places';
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
  const { profile, signOut, switchAccount } = useAuth();
  const [rides, setRides] = useState<Ride[]>([]);
  const [from, setFrom] = useState<Place | null>(null);
  const [pickup, setPickup] = useState('');
  const [to, setTo] = useState<Place | null>(null);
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

  // Live price from the server's pricing engine (re-quoted when the trip or the price settings change).
  const { quote, error: quoteError, loading: quoting, refresh } = useQuote(from, to);
  const recommended = quote?.recommended;
  // Start her offer at the recommended fare until she changes it herself.
  useEffect(() => {
    if (!offerTouched) setOffer(recommended ? String(recommended) : '');
  }, [recommended, offerTouched]);
  const offerCheck = quote && offer ? validatePassengerOffer(quote, Number(offer)) : null;

  async function book() {
    setErr('');
    if (!from || !to) return setErr('Choose where to pick you up and where you are going.');
    if (when === 'later' && !laterText.trim()) return setErr('Say when you need the ride, e.g. "Sat 18:30".');
    if (!passengers.length) return setErr('Add at least one passenger.');
    if (passengers.some((p) => !p.name.trim())) return setErr('Give every passenger a name.');
    if (!passengers.some((p) => p.type === 'woman')) return setErr('At least one adult woman must be riding.');
    if (passengers.length > 4) return setErr('A car takes up to 4 passengers. Please make two bookings.');
    if (!quote) return setErr(quoteError || 'Getting the price for this trip. Please wait a moment.');
    const offered = Number(offer);
    const check = validatePassengerOffer(quote, offered);
    if (!check.ok) return setErr(check.message);
    if (!agree) return setErr('Please tick the box about listed passengers.');

    setBusy(true);
    try {
      const { data, error } = await supabase
        .from('rides')
        .insert({
          rider_id: profile!.id,
          pickup_area: nearestArea(from),
          pickup_text: place(from, pickup),
          pickup_street: streetOf(from), // drivers see this (not the full address) before she chooses one
          pickup_lat: from.lat,
          pickup_lng: from.lng,
          dropoff_area: nearestArea(to),
          dropoff_text: place(to, dropoff),
          dropoff_lat: to.lat,
          dropoff_lng: to.lng,
          quote_id: quote.id,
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
      setPickup(''); setDropoff(''); setFrom(null); setTo(null); setOfferTouched(false); setOthers([]); setNotes(''); setAgree(false); setLaterText('');
      router.push(`/rider/ride/${(data as Ride).id}`);
    } catch (e) {
      const msg = errorText(e);
      // The server refuses stale prices; get a fresh one and let her try again.
      if (/expired|changed|price for this trip first/i.test(msg)) refresh();
      setErr(msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Text style={s.h1}>Hi {profile?.full_name.split(' ')[0]}</Text>
      <MessagesCard />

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
        <PlacePicker label="Pickup" value={from} onChange={setFrom} allowGps pinColor={colors.ok} />
        <Field label="Pickup directions (optional)" value={pickup} onChangeText={setPickup} placeholder="House number, gate colour, entrance…" />
        <PlacePicker label="Drop-off" value={to} onChange={setTo} pinColor={colors.charcoal} />
        <Field label="Drop-off directions (optional)" value={dropoff} onChangeText={setDropoff} placeholder="House number, entrance…" />
        {(from || to) && <LiveMap pins={tripPins(from, to)} height={220} />}
        {quote ? <FareBreakdown quote={quote} /> : null}
        {quoteError ? <Note tone="error">{quoteError}</Note> : null}
        <Text style={s.label}>Your offer</Text>
        <FareStepper
          value={offer}
          min={quote?.minimum ?? 0}
          max={quote?.max_offer}
          step={5}
          onChange={(v) => { setOffer(v); setOfferTouched(true); }}
        />
        {offerCheck && !offerCheck.ok ? <Note tone="error">{offerCheck.message}</Note> : null}
        {quote && offerTouched && Number(offer) !== quote.recommended ? (
          <Pressable accessibilityRole="button" onPress={() => { setOffer(String(quote.recommended)); }}>
            <Text style={[s.hint, { color: colors.accent, marginTop: -6, marginBottom: 8 }]}>Use the recommended fare ({money(quote.recommended)})</Text>
          </Pressable>
        ) : null}
        <Text style={[s.hint, { marginTop: -6, marginBottom: 12 }]}>
          {quote
            ? `You can offer ${money(quote.minimum)} to ${money(quote.max_offer)}. ${Number(offer) < quote.recommended ? 'Offers below the recommended fare may get fewer drivers. ' : ''}Drivers accept your price or counter, and you choose.`
            : quoting
              ? 'Getting the price…'
              : 'Choose a pickup and drop-off to see the recommended fare. Drivers accept your offer or counter, and you choose.'}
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
            <Pressable key={r.id} onPress={() => router.push(`/rider/ride/${r.id}`)} accessibilityRole="button">
              <Row label={`${new Date(r.created_at).toLocaleDateString()} · ${r.dropoff_text}`} value={`${STATUS_LABEL[r.status]} ›`} />
            </Pressable>
          ))}
          <Text style={s.hint}>Tap a trip to see details or rate your driver.</Text>
        </Card>
      )}
      {switchAccount ? <Button title="Use another account in this tab" kind="secondary" onPress={switchAccount} style={{ marginTop: 20 }} /> : null}
      <Button title="Sign out" kind="secondary" onPress={signOut} style={{ marginTop: switchAccount ? 8 : 20 }} />
    </Screen>
  );
}

function place(p: Place, extra: string) {
  const base = p.detail && p.detail !== 'Area' ? `${p.name}, ${p.detail}` : p.name;
  return extra.trim() ? `${base} (${extra.trim()})` : base;
}

function tripPins(from: Place | null, to: Place | null): MapPin[] {
  const pins: MapPin[] = [];
  if (from) pins.push({ id: 'from', lat: from.lat, lng: from.lng, label: 'Pickup', color: '#1d7a46' });
  if (to) pins.push({ id: 'to', lat: to.lat, lng: to.lng, label: 'Drop-off', color: '#36454f' });
  return pins;
}
