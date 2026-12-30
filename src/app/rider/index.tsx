// Rider booking screen: a full map with one panel. Computers show the panel beside the trip, phones as a bottom sheet.
import { useFonts } from 'expo-font';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, TextInput, useWindowDimensions, View, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MessagesCard } from '../../components/MessagesCard';
import { Icon } from '../../rider/Icon';
import { useAuth } from '../../lib/auth';
import { BRAND } from '../../lib/config';
import { money } from '../../lib/fares';
import { LANDMARKS, nearestArea, streetOf, type Place } from '../../lib/places';
import { errorText, supabase } from '../../lib/supabase';
import { ACTIVE, PASSENGER_LABEL, PAYMENT_LABEL, STATUS_LABEL, type Passenger, type PassengerType, type PaymentMethod, type Ride } from '../../lib/types';
import { validatePassengerOffer } from '../../pricing/negotiation';
import { useQuote, type FareQuote } from '../../pricing/useQuote';
import { AccountPanel } from '../../rider/AccountPanel';
import { PlaceLine, PlaceSearch } from '../../rider/PlaceSearch';
import { RouteMap } from '../../rider/RouteMap';
import { font, FONT_FILES, PANEL, rc, shadow, WIDE } from '../../rider/theme';
import { Alert, Chips, Input, MainButton, OptionRow, OptionTile, Overlay, SoftButton, T, Tap } from '../../rider/ui';

const TYPES = (Object.keys(PASSENGER_LABEL) as PassengerType[]).map((t) => ({ value: t, label: PASSENGER_LABEL[t] }));
const PAYMENTS = (Object.keys(PAYMENT_LABEL) as PaymentMethod[]).map((v) => ({ value: v, label: PAYMENT_LABEL[v] }));
const POPULAR = ['Maerua Mall', 'Grove Mall of Namibia', 'Hosea Kutako International Airport'].map((n) => LANDMARKS.find((l) => l.name === n)!);
const STEP = 5;
const SHEET_LAP = 26; // how far the phone sheet's round corners reach over the map

type Option = 'when' | 'pay' | 'who' | 'contact';

export default function RiderHome() {
  const { profile } = useAuth();
  const [fontsLoaded, fontError] = useFonts(FONT_FILES);
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const wide = width >= WIDE;

  const [rides, setRides] = useState<Ride[]>([]);
  const [from, setFrom] = useState<Place | null>(null);
  const [to, setTo] = useState<Place | null>(null);
  const [pickup, setPickup] = useState('');
  const [dropoff, setDropoff] = useState('');
  const [gate, setGate] = useState<{ from: boolean; to: boolean }>({ from: false, to: false });
  const [when, setWhen] = useState<'now' | 'later'>('now');
  const [laterText, setLaterText] = useState('');
  const [pay, setPay] = useState<PaymentMethod>('cash');
  const [selfRiding, setSelfRiding] = useState(true);
  const [others, setOthers] = useState<Passenger[]>([]);
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [offer, setOffer] = useState('');
  const [offerTouched, setOfferTouched] = useState(false);
  const [open, setOpen] = useState<Option | null>(null);
  const [picking, setPicking] = useState<'from' | 'to' | null>(null);
  const [account, setAccount] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const scroller = useRef<ScrollViewInstance>(null);
  const optionsTop = useRef(0);

  // Bring an option into view when it opens.
  useEffect(() => {
    if (open) scroller.current?.scrollTo({ y: optionsTop.current, animated: true });
  }, [open]);
  // A message about something missing goes away once she changes it.
  useEffect(() => setErr(''), [when, laterText, selfRiding, others]);

  const load = useCallback(async () => {
    const { data } = await supabase.from('rides').select('*').order('created_at', { ascending: false }).limit(10);
    setRides((data as Ride[]) ?? []);
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const active = rides.filter((r) => ACTIVE.includes(r.status));
  const recent = useMemo(() => recentPlaces(rides), [rides]);
  const passengers: Passenger[] = [...(selfRiding ? [{ name: profile?.full_name ?? 'Me', type: 'woman' as const }] : []), ...others];

  // Live price from the server's pricing engine (re-quoted when the trip or the price settings change).
  const { quote, error: quoteError, loading: quoting, refresh } = useQuote(from, to);
  const recommended = quote?.recommended;
  // Start her offer at the recommended fare until she changes it herself.
  useEffect(() => {
    if (!offerTouched) setOffer(recommended ? String(recommended) : '');
  }, [recommended, offerTouched]);
  const offerCheck = quote && offer ? validatePassengerOffer(quote, Number(offer)) : null;

  function choose(p: Place) {
    const other = picking === 'from' ? to : from;
    if (picking === 'from') { setFrom(p); setPickup(''); setGate((g) => ({ ...g, from: false })); }
    else { setTo(p); setDropoff(''); setGate((g) => ({ ...g, to: false })); }
    setErr('');
    setOfferTouched(false); // a new trip has a new price
    // After the destination, go straight on to the pickup if it is still missing.
    setPicking(picking === 'to' && !other ? 'from' : null);
  }

  function clearTrip() {
    setTo(null); setDropoff(''); setGate((g) => ({ ...g, to: false })); setOfferTouched(false); setErr(''); setOpen(null);
  }

  function step(d: number) {
    if (!quote) return;
    setOfferTouched(true);
    setOffer(String(Math.min(quote.max_offer, Math.max(quote.minimum, (Number(offer) || 0) + d))));
  }

  // Say what is missing and open the option it belongs to.
  function stop(message: string, option?: Option) {
    setErr(message);
    if (option) setOpen(option);
  }

  async function book() {
    setErr('');
    if (!from || !to) return stop('Choose where to pick you up and where you are going.');
    if (when === 'later' && !laterText.trim()) return stop('Say when you need the ride, e.g. "Sat 18:30".', 'when');
    if (!passengers.length) return stop('Add at least one passenger.', 'who');
    if (passengers.some((p) => !p.name.trim())) return stop('Give every passenger a name.', 'who');
    if (!passengers.some((p) => p.type === 'woman')) return stop('At least one adult woman must be riding.', 'who');
    if (passengers.length > 4) return stop('A car takes up to 4 passengers. Please make two bookings.', 'who');
    if (!quote) return stop(quoteError || 'Getting the price for this trip. Please wait a moment.');
    const offered = Number(offer);
    const check = validatePassengerOffer(quote, offered);
    if (!check.ok) return stop(check.message);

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
          notes: when === 'later' ? `Scheduled: ${laterText.trim()}` : null,
        })
        .select()
        .single();
      if (error) throw error;
      clearTrip();
      setFrom(null); setPickup(''); setGate({ from: false, to: false }); setOthers([]); setSelfRiding(true); setLaterText(''); setWhen('now');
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

  if (Platform.OS !== 'web' && !fontsLoaded && !fontError) return <View style={{ flex: 1, backgroundColor: '#EFEEE8' }} />;

  const first = profile?.full_name.split(' ')[0];
  const planning = !!to;
  const side = wide ? 24 : 20;

  const values: Record<Option, string> = {
    when: when === 'now' ? 'Now' : laterText.trim() || 'Later',
    pay: PAYMENT_LABEL[pay],
    who: selfRiding && !others.length ? 'Just me' : passengers.length === 1 ? passengers[0].name.trim() || '1 person' : `${passengers.length} people`,
    contact: contactName.trim() || contactPhone.trim() || 'Add',
  };
  const toggle = (o: Option) => () => setOpen(open === o ? null : o);

  const settings: Record<Option, React.ReactNode> = {
    when: (
      <>
        <Chips options={[{ value: 'now', label: 'Now' }, { value: 'later', label: 'Later' }]} value={when} onChange={setWhen} />
        {when === 'later' ? <View style={{ marginTop: 12 }}><Input label="Day and time" value={laterText} onChangeText={setLaterText} placeholder="Sat 18:30" /></View> : null}
      </>
    ),
    pay: <Chips options={PAYMENTS} value={pay} onChange={setPay} />,
    who: (
      <>
        <T size={14} color={rc.grey} style={{ marginBottom: 10 }}>Riders are women. A man or boy can come only if you add him by name. Your driver checks names at pickup.</T>
        <Tap onPress={() => setSelfRiding(!selfRiding)} selected={selfRiding} label="I am riding" style={{ marginLeft: -8, paddingHorizontal: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Icon name={selfRiding ? 'checkbox-marked' : 'checkbox-blank-outline'} size={24} color={selfRiding ? rc.dark : rc.grey} />
            <T>I am riding</T>
          </View>
        </Tap>
        {others.map((p, i) => (
          <View key={i} style={{ borderTopWidth: 1, borderColor: rc.hair, paddingTop: 12, marginTop: 10 }}>
            <Input label={`Passenger ${i + (selfRiding ? 2 : 1)}`} value={p.name} placeholder="Full name" onChangeText={(t) => setOthers(others.map((o, j) => (j === i ? { ...o, name: t } : o)))} />
            <Chips options={TYPES} value={p.type} onChange={(t) => setOthers(others.map((o, j) => (j === i ? { ...o, type: t } : o)))} />
            <Tap onPress={() => setOthers(others.filter((_, j) => j !== i))} label={`Remove passenger ${i + (selfRiding ? 2 : 1)}`} style={{ alignSelf: 'flex-start', marginLeft: -8, paddingHorizontal: 8 }}>
              <T size={15} weight="semi" color={rc.danger}>Remove</T>
            </Tap>
          </View>
        ))}
        {passengers.length < 4 ? <View style={{ marginTop: 10 }}><SoftButton title="Add a passenger" icon="plus" onPress={() => setOthers([...others, { name: '', type: 'woman' }])} /></View> : null}
      </>
    ),
    contact: (
      <>
        <Input label="Name" value={contactName} onChangeText={setContactName} />
        <Input label="Phone" value={contactPhone} onChangeText={setContactPhone} keyboardType="phone-pad" />
        <T size={14} color={rc.grey}>You can share your live trip with them from the ride screen.</T>
      </>
    ),
  };

  const notices = (
    <>
      {active.map((r) => (
        <Tap key={r.id} onPress={() => router.push(`/rider/ride/${r.id}`)} tint="#D3ECDF" style={{ backgroundColor: rc.accentSoft, borderRadius: 14, minHeight: 60, paddingHorizontal: 14, marginBottom: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <T weight="bold">{STATUS_LABEL[r.status]}</T>
              <T size={14} color="#3F4A44" lines={1}>To {r.dropoff_text}</T>
            </View>
            <Icon name="chevron-right" size={22} color={rc.ink} />
          </View>
        </Tap>
      ))}
      <MessagesCard />
    </>
  );

  const leg = (kind: 'from' | 'to') => {
    const p = kind === 'from' ? from : to;
    const text = kind === 'from' ? pickup : dropoff;
    const word = kind === 'from' ? 'Pickup' : 'Drop-off';
    return (
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <View style={{ width: 16, alignItems: 'center', paddingTop: 20 }}>
          {kind === 'from'
            ? <View style={{ width: 16, height: 16, borderRadius: 8, borderWidth: 3.5, borderColor: rc.dark }} />
            : <View style={{ width: 14, height: 14, borderRadius: 3, backgroundColor: rc.dark }} />}
          {kind === 'from' ? <View style={{ flex: 1, width: 2, backgroundColor: rc.field, marginTop: 4, marginBottom: -16 }} /> : null}
        </View>
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Tap onPress={() => setPicking(kind)} label={p ? `${word}: ${p.name}. Change` : `Choose ${word.toLowerCase()}`} style={{ flex: 1, minHeight: 56, paddingHorizontal: 8 }}>
              <T size={17} weight="semi" lines={1} color={p ? rc.ink : rc.accentText}>{p ? p.name : `Choose ${word.toLowerCase()}`}</T>
              <T size={14} color={rc.grey} lines={1}>{!wide && kind === 'to' && quote ? `${word}, about ${tripLength(quote)}` : word}</T>
            </Tap>
            {p && !gate[kind] ? (
              <Tap onPress={() => setGate({ ...gate, [kind]: true })} label={`Add gate or directions for ${word.toLowerCase()}`} style={{ paddingHorizontal: 8 }}>
                <T size={14} weight="semi" color={rc.accentText}>Add gate</T>
              </Tap>
            ) : null}
          </View>
          {p && gate[kind] ? (
            <View style={{ paddingHorizontal: 8 }}>
              <Input label={`${word} directions`} hideLabel autoFocus={!text} value={text} onChangeText={kind === 'from' ? setPickup : setDropoff} placeholder={kind === 'from' ? 'House number, gate colour, entrance' : 'House number, entrance'} />
            </View>
          ) : null}
        </View>
      </View>
    );
  };

  const canStep = !!quote;
  const n = Number(offer) || 0;
  const numberSize = wide ? 46 : 42;
  const fare = (
    <View style={{ backgroundColor: rc.page, paddingHorizontal: side, paddingVertical: wide ? 18 : 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Tap onPress={() => step(-STEP)} disabled={!canStep || n <= (quote?.minimum ?? 0)} label={`Offer N$${STEP} less`} tint="#E2E4DA" style={{ width: 48, height: 48, borderRadius: 14, backgroundColor: rc.soft, alignItems: 'center' }}>
          <Icon name="minus" size={24} color={rc.ink} />
        </Tap>
        <View style={{ flexDirection: 'row', alignItems: 'center', opacity: quote ? 1 : 0.35 }}>
          <T size={numberSize} line={numberSize + 8} weight="bold">N$</T>
          <TextInput
            value={offer}
            editable={canStep}
            onChangeText={(t) => { setOffer(t.replace(/[^0-9]/g, '').slice(0, 5)); setOfferTouched(true); }}
            keyboardType="number-pad"
            placeholder="0"
            placeholderTextColor={rc.ink}
            accessibilityLabel="Your offer in Namibian dollars"
            style={{ width: Math.max(1, offer.length) * numberSize * 0.62 + 4, height: numberSize + 8, padding: 0, fontSize: numberSize, fontFamily: font.bold, fontVariant: ['tabular-nums'], color: rc.ink }}
          />
        </View>
        <Tap onPress={() => step(STEP)} disabled={!canStep || n >= (quote?.max_offer ?? 0)} label={`Offer N$${STEP} more`} tint="#E2E4DA" style={{ width: 48, height: 48, borderRadius: 14, backgroundColor: rc.soft, alignItems: 'center' }}>
          <Icon name="plus" size={24} color={rc.ink} />
        </Tap>
      </View>
      <T size={14} color={quoteError || (offerCheck && !offerCheck.ok) ? rc.danger : rc.grey} style={{ textAlign: 'center', marginTop: 8 }}>
        {quoteError || (offerCheck && !offerCheck.ok ? offerCheck.message : fareNote(quote, n, quoting))}
      </T>
      {quote && offerTouched && n !== quote.recommended ? (
        <Tap onPress={() => { setOffer(String(quote.recommended)); setOfferTouched(false); }} style={{ alignSelf: 'center', paddingHorizontal: 12 }}>
          <T size={14} weight="semi" color={rc.accentText}>Use the recommended {money(quote.recommended)}</T>
        </Tap>
      ) : null}
    </View>
  );

  const options = wide ? (
    <View style={{ paddingHorizontal: 16, paddingTop: 6 }}>
      <OptionRow label="Pickup time" value={values.when} open={open === 'when'} onPress={toggle('when')}>{settings.when}</OptionRow>
      <OptionRow label="Pay with" value={values.pay} open={open === 'pay'} onPress={toggle('pay')}>{settings.pay}</OptionRow>
      <OptionRow label="Riding" value={values.who} open={open === 'who'} onPress={toggle('who')}>{settings.who}</OptionRow>
      <OptionRow label="Trusted contact" value={values.contact} open={open === 'contact'} onPress={toggle('contact')} last>{settings.contact}</OptionRow>
    </View>
  ) : (
    <View style={{ paddingHorizontal: 16, paddingTop: 12 }}>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <OptionTile label="When" value={values.when} open={open === 'when'} onPress={toggle('when')} />
        <OptionTile label="Pay with" value={values.pay} open={open === 'pay'} onPress={toggle('pay')} />
        <OptionTile label="Riding" value={values.who} open={open === 'who'} onPress={toggle('who')} />
      </View>
      {open && open !== 'contact' ? <View style={{ paddingTop: 14, paddingBottom: 6 }}>{settings[open]}</View> : null}
      <OptionRow label="Trusted contact" value={values.contact} open={open === 'contact'} onPress={toggle('contact')} last>{settings.contact}</OptionRow>
    </View>
  );

  const greeting = (
    <View style={{ backgroundColor: rc.dark, paddingHorizontal: side, paddingTop: 18, paddingBottom: planning ? 18 : 20 }}>
      {wide ? <T size={14} color={rc.onDarkMuted}>{BRAND}</T> : null}
      <T heading size={wide ? 26 : 30} weight="bold" color={rc.onDark}>{first ? `Where to, ${first}?` : 'Where to?'}</T>
      {planning ? null : (
        <>
          <Tap onPress={() => setPicking('to')} label="Search for your destination" style={{ backgroundColor: rc.card, borderRadius: 16, minHeight: 58, paddingHorizontal: 16, marginTop: 14 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Icon name="magnify" size={24} color={rc.ink} />
              <T size={17} color={rc.grey}>Street or landmark</T>
            </View>
          </Tap>
          <Tap onPress={() => setPicking('from')} label={from ? `Pickup: ${from.name}. Change` : 'Choose pickup'} tint="#24382F" style={{ marginTop: 6, marginBottom: -8, marginLeft: -8, paddingHorizontal: 8 }}>
            <T size={15} color={rc.onDarkMuted} lines={1}>
              {from ? 'Picking you up at ' : 'Pickup: '}
              <T size={15} weight="semi" color={rc.onDark}>{from ? from.name : 'choose where'}</T>
            </T>
          </Tap>
        </>
      )}
    </View>
  );

  const ready = !!(from && to);
  const body = planning ? (
    <>
      <View style={{ paddingLeft: side, paddingRight: 12, paddingVertical: 8 }}>{leg('from')}{leg('to')}</View>
      {fare}
      <View onLayout={(e) => { optionsTop.current = e.nativeEvent.layout.y; }}>{options}</View>
    </>
  ) : (
    <View style={{ paddingHorizontal: 12, paddingTop: 12, paddingBottom: 16 + (wide ? 0 : insets.bottom) }}>
      {notices}
      {(recent.length ? recent : POPULAR).map((p) => (
        <PlaceLine key={`${p.name}-${p.lat}`} place={p} icon={recent.length ? 'history' : 'map-marker-outline'} onPress={() => { setTo(p); setErr(''); setOfferTouched(false); if (!from) setPicking('from'); }} />
      ))}
    </View>
  );
  const footer = planning ? (
    <View style={{ paddingHorizontal: wide ? 24 : 16, paddingTop: 10, paddingBottom: wide ? 20 : 14 + insets.bottom }}>
      {err ? <Alert>{err}</Alert> : null}
      {ready ? (
        <MainButton title={quote && n ? `Request ride for ${money(n)}` : 'Request ride'} onPress={book} busy={busy} disabled={!quote} />
      ) : (
        <MainButton title="Choose pickup" onPress={() => setPicking('from')} />
      )}
      <T size={13} color={rc.grey} style={{ textAlign: 'center', marginTop: 8 }}>Your driver may refuse anyone not listed on this booking.</T>
    </View>
  ) : null;

  const pad = wide ? { top: 90, right: 90, bottom: 90, left: PANEL + 80 } : { top: 76, right: 48, bottom: SHEET_LAP + 60, left: 48 };
  const map = <RouteMap from={from} to={to} pad={pad} covered={wide ? 0 : SHEET_LAP} />;
  const tripPill = quote ? (
    <View pointerEvents="none" style={{ backgroundColor: rc.dark, borderRadius: 14, paddingVertical: 10, paddingHorizontal: 16 }}>
      <T size={15} weight="semi" color={rc.onDark}>About {tripLength(quote)}</T>
    </View>
  ) : null;
  const accountButton = (
    <Tap onPress={() => setAccount(true)} style={{ backgroundColor: rc.card, borderRadius: 14, paddingHorizontal: 16, minHeight: 48, ...shadow }}>
      <T size={15} weight="semi">{wide ? 'My rides and account' : 'Account'}</T>
    </Tap>
  );

  return (
    <View style={{ flex: 1, backgroundColor: '#EFEEE8' }}>
      {wide ? (
        <>
          <View style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}>{map}</View>
          {picking ? null : (
            <Overlay wide side="left" onClose={() => {}}>
              {greeting}
              <ScrollView ref={scroller} style={{ flexGrow: 0, flexShrink: 1 }} keyboardShouldPersistTaps="handled">{body}</ScrollView>
              {footer}
            </Overlay>
          )}
          <View style={{ position: 'absolute', right: 24, top: 24 }}>{accountButton}</View>
          <View style={{ position: 'absolute', left: PANEL + 48, bottom: 24 }}>{tripPill}</View>
        </>
      ) : (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={{ flex: 1, minHeight: 150 }}>
            {map}
            <View style={{ position: 'absolute', top: insets.top + 16, right: 16 }}>{accountButton}</View>
            {planning ? (
              <View style={{ position: 'absolute', top: insets.top + 16, left: 16 }}>
                <Tap onPress={clearTrip} label="Back" style={{ width: 48, height: 48, borderRadius: 14, backgroundColor: rc.card, alignItems: 'center', ...shadow }}>
                  <Icon name="arrow-left" size={24} color={rc.ink} />
                </Tap>
              </View>
            ) : null}
          </View>
          <View style={{ maxHeight: '78%', marginTop: -SHEET_LAP, backgroundColor: rc.card, borderTopLeftRadius: SHEET_LAP, borderTopRightRadius: SHEET_LAP, overflow: 'hidden' }}>
            {planning ? null : greeting}
            <ScrollView ref={scroller} style={{ flexGrow: 0, flexShrink: 1 }} keyboardShouldPersistTaps="handled">{body}</ScrollView>
            {footer}
          </View>
        </KeyboardAvoidingView>
      )}
      {picking ? <PlaceSearch key={picking} kind={picking} wide={wide} suggestions={(recent.length ? recent : POPULAR)} onChoose={choose} onClose={() => setPicking(null)} /> : null}
      {account ? <AccountPanel wide={wide} rides={rides} onClose={() => setAccount(false)} /> : null}
    </View>
  );
}

const tripLength = (q: FareQuote) => `${Math.round(Number(q.duration_min))} min, ${Number(q.distance_km).toFixed(1)} km`;

function fareNote(quote: FareQuote | null, offer: number, quoting: boolean) {
  if (!quote) return quoting ? 'Getting the price…' : 'Choose a pickup to see the price.';
  if (offer < quote.recommended) return `Fewer drivers may accept below ${money(quote.recommended)}.`;
  if (offer > quote.recommended) return `Above the recommended fare. The most is ${money(quote.max_offer)}.`;
  const why = (quote.adjustments ?? []).map((a) => `${a.reason.toLowerCase()} ${a.multiplier >= 1 ? '+' : '−'}${Math.round(Math.abs(a.multiplier - 1) * 100)}%`).join(', ');
  return `Recommended fare${why ? ` (${why})` : ''}\nYou can offer from ${money(quote.minimum)}`;
}

function place(p: Place, extra: string) {
  const base = p.detail && p.detail !== 'Area' ? `${p.name}, ${p.detail}` : p.name;
  return extra.trim() ? `${base} (${extra.trim()})` : base;
}

// The places she went to last, newest first, without the directions she typed for those trips.
function recentPlaces(rides: Ride[]): Place[] {
  const out: Place[] = [];
  for (const r of rides) {
    if (r.dropoff_lat == null || r.dropoff_lng == null) continue;
    const [name, ...rest] = r.dropoff_text.replace(/\s*\([^()]*\)\s*$/, '').split(', ');
    if (out.some((p) => p.name === name)) continue;
    // Postgres numerics can arrive as text.
    out.push({ name, detail: rest.join(', '), lat: Number(r.dropoff_lat), lng: Number(r.dropoff_lng) });
    if (out.length === 3) break;
  }
  return out;
}
