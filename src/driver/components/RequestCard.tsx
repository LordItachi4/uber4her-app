// One open request: accept at the rider's price, send a counteroffer, or pass. Moved from the old driver
// screen with the same rules and server calls (make_offer, withdraw_offer, pass_ride). The rules (her
// minimum, the platform minimum, counter limits) come from src/pricing/negotiation.ts and are enforced
// again by the server.
import { useState } from 'react';
import { Text, View } from 'react-native';
import { FareStepper } from '../../components/ui';
import { RatingBadge } from '../../components/Stars';
import { showDialog } from '../../lib/dialog';
import { money } from '../../lib/fares';
import { errorText, supabase } from '../../lib/supabase';
import { PAYMENT_LABEL, type Driver, type OpenRequest, type RideOffer } from '../../lib/types';
import { driverEarnings, type PricingConfig } from '../../pricing/engine';
import { canDriverAccept, driverFloor, validateCounter } from '../../pricing/negotiation';
import { dc, radius, space, type } from '../theme';
import { BigButton } from '../ui/BigButton';
import { Icon } from '../ui/Icon';
import { Hint, Notice } from '../ui/Section';

export function RequestCard({ ride, myOffer, driver, pricing, onDone }: {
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
    <View style={{ backgroundColor: dc.card, borderRadius: radius, borderWidth: pending ? 2 : 1, borderColor: pending ? dc.accent : dc.line, marginBottom: space.m, overflow: 'hidden' }}>
      {/* Price band: the rider's offer and what she would keep. */}
      <View style={{ backgroundColor: dc.dark, padding: space.l, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <View>
          <Text style={{ color: dc.onDarkMuted, fontSize: type.small }}>Rider offers</Text>
          <Text style={{ color: dc.onDark, fontSize: type.money, fontWeight: '800', fontVariant: ['tabular-nums'] }}>{money(offered)}</Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={{ color: dc.onDarkMuted, fontSize: type.small }}>You keep</Text>
          <Text style={{ color: dc.accent, fontSize: type.title, fontWeight: '800', fontVariant: ['tabular-nums'] }}>{money(driverEarnings(pricing, offered))}</Text>
          <Text style={{ color: dc.onDarkMuted, fontSize: type.small }}>after {pricing.commission_pct}% commission</Text>
        </View>
      </View>

      <View style={{ padding: space.l }}>
        <Stop icon="map-marker-outline" label="Pickup" value={pickup} />
        <Stop icon="flag-checkered" label="Drop-off" value={ride.dropoff_area ?? 'In Windhoek'} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s, marginTop: space.s }}>
          <Fact text={here != null ? `${here} km to pickup` : 'Distance to pickup unknown'} />
          <Fact text={ride.distance_km != null ? `Trip ${Number(ride.distance_km).toFixed(1)} km` : 'Trip distance unknown'} />
          {ride.duration_min != null ? <Fact text={`About ${Math.round(Number(ride.duration_min))} min`} /> : null}
          <Fact text={PAYMENT_LABEL[ride.payment_method]} />
        </View>
        <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center', marginTop: space.m }}>
          <Text style={{ color: dc.ink, fontSize: type.body, fontWeight: '600' }}>{ride.rider_first_name ?? 'Rider'}</Text>
          <RatingBadge avg={ride.rider_rating_avg} count={ride.rider_rating_count} />
        </View>
        <Text style={{ color: dc.grey, fontSize: type.small, marginTop: 2 }}>
          {ride.passenger_count} passenger{ride.passenger_count > 1 ? 's' : ''}: {who}
        </Text>
        <Hint>Recommended {money(limits.recommended)}. You see the full address, names and notes once the rider chooses you.</Hint>

        {declined && !showCounter && (
          <View style={{ marginTop: space.m }}>
            <Notice>The rider declined your price of {money(declined.amount)}. You can accept her price, send another price, or pass.</Notice>
          </View>
        )}

        {pending ? (
          <View style={{ marginTop: space.m }}>
            <Notice tone="info" icon="clock-outline">You offered {money(pending.amount)}. Waiting for the rider to choose.</Notice>
            {Number(pending.amount) !== offered && acceptCheck.ok && (
              <BigButton title={`Match her price, ${money(offered)}`} busy={busy === 'accept'} onPress={() => send(offered, 'accept')} />
            )}
            <BigButton title="Withdraw my offer" kind="secondary" size="normal" busy={busy === 'withdraw'} onPress={() => call('withdraw_offer', 'withdraw')} />
          </View>
        ) : showCounter ? (
          <View style={{ marginTop: space.m }}>
            <Text style={{ color: dc.ink, fontSize: type.body, fontWeight: '600', marginBottom: 6 }}>Your price</Text>
            <FareStepper value={counter} min={floor} max={limits.max_counter} step={5} onChange={setCounter} />
            <Hint style={{ marginTop: -6 }}>
              From {money(floor)} to {money(limits.max_counter)} · {countersLeft} counteroffer{countersLeft === 1 ? '' : 's'} left · you would keep{' '}
              {money(driverEarnings(pricing, Number(counter) || 0))}
            </Hint>
            <BigButton title={`Send ${money(Number(counter) || 0)}`} busy={busy === 'counter'} disabled={!Number(counter)} onPress={() => send(Number(counter), 'counter')} />
            <BigButton title="Back" kind="secondary" size="normal" onPress={() => setShowCounter(false)} />
          </View>
        ) : (
          <View style={{ marginTop: space.m }}>
            {acceptCheck.ok ? (
              <BigButton title={`Accept ${money(offered)}`} icon="check-circle" busy={busy === 'accept'} onPress={() => send(offered, 'accept')} />
            ) : (
              <Notice>{acceptCheck.message}</Notice>
            )}
            {tooLowForMe ? (
              <Hint>This trip can pay at most {money(limits.max_counter)}, which is below your minimum. You can pass.</Hint>
            ) : countersLeft > 0 ? (
              <BigButton title="Counteroffer" kind="dark" size="normal" onPress={() => { setCounter(String(startCounter)); setShowCounter(true); }} />
            ) : (
              <Hint>You have used all your counteroffers for this ride.</Hint>
            )}
            {/* Pass sits apart from Accept so a slip cannot hit the wrong one. */}
            <BigButton title="Pass" kind="secondary" size="normal" busy={busy === 'pass'} onPress={() => call('pass_ride', 'pass')} style={{ marginTop: space.l }} />
          </View>
        )}
      </View>
    </View>
  );
}

function Stop({ icon, label, value }: { icon: 'map-marker-outline' | 'flag-checkered'; label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', gap: space.s, alignItems: 'flex-start', marginBottom: 6 }}>
      <Icon name={icon} color={dc.accentText} size={20} />
      <View style={{ flexShrink: 1 }}>
        <Text style={{ color: dc.grey, fontSize: type.small }}>{label}</Text>
        <Text style={{ color: dc.ink, fontSize: type.large, fontWeight: '600' }}>{value}</Text>
      </View>
    </View>
  );
}

function Fact({ text }: { text: string }) {
  return (
    <View style={{ backgroundColor: dc.page, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5, borderWidth: 1, borderColor: dc.line }}>
      <Text style={{ color: dc.ink, fontSize: type.small, fontWeight: '500' }}>{text}</Text>
    </View>
  );
}
