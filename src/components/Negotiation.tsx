// Negotiation widgets shared by the rider and driver screens:
// - FareChangeBox: change an agreed fare, only if both people agree.
// - NegotiationHistory: the audit trail of offers, counters and agreements for a ride.
import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { showDialog } from '../lib/dialog';
import { money } from '../lib/fares';
import { errorText, supabase } from '../lib/supabase';
import type { FareChangeRequest, NegotiationEvent, Ride } from '../lib/types';
import { Button, Card, colors, FareStepper, Field, Note, s } from './ui';

const ACTION_TEXT: Record<NegotiationEvent['action'], string> = {
  requested: 'Ride requested with an offer of',
  offer_changed: 'Rider changed her offer to',
  driver_accepted: 'A driver accepted the price of',
  driver_countered: 'A driver counter-offered',
  driver_passed: 'A driver passed on the request at',
  driver_withdrew: 'A driver withdrew her offer of',
  rider_declined: 'Rider declined a counter-offer of',
  rider_accepted: 'Rider accepted an offer of',
  fare_agreed: 'Fare agreed and locked at',
  fare_change_proposed: 'New fare proposed:',
  fare_change_accepted: 'Fare change accepted. New fare',
  fare_change_rejected: 'Fare change declined. Fare stays as agreed, not',
  cancelled: 'Ride cancelled',
};

export function NegotiationHistory({ rideId, refreshKey }: { rideId: string; refreshKey?: unknown }) {
  const [events, setEvents] = useState<NegotiationEvent[]>([]);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    supabase
      .from('negotiation_events')
      .select('*')
      .eq('ride_id', rideId)
      .order('created_at', { ascending: true })
      .then(({ data }) => setEvents((data as NegotiationEvent[]) ?? []));
  }, [rideId, open, refreshKey]);
  return (
    <Card>
      <Button title={open ? 'Hide price history' : 'Show price history'} kind="secondary" onPress={() => setOpen(!open)} />
      {open &&
        (events.length ? (
          events.map((e) => (
            <View key={String(e.id)} style={{ flexDirection: 'row', gap: 8, paddingVertical: 4, borderTopWidth: 1, borderColor: colors.line }}>
              <Text style={[s.hint, { width: 48, marginTop: 0 }]}>
                {new Date(e.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </Text>
              <Text style={{ flex: 1, color: colors.ink }}>
                {ACTION_TEXT[e.action] ?? e.action} {e.amount != null ? money(e.amount) : ''}
                {typeof e.details?.reason === 'string' && e.action === 'fare_change_proposed' ? ` (${e.details.reason})` : ''}
              </Text>
            </View>
          ))
        ) : (
          <Text style={s.hint}>No history yet.</Text>
        ))}
      <Text style={s.hint}>Every offer and change is recorded and cannot be edited.</Text>
    </Card>
  );
}

// Agreed fares are locked. Either person can propose a new one (for example an extra stop);
// it changes only if the other person accepts.
export function FareChangeBox({ ride, meId }: { ride: Ride; meId: string }) {
  const [requests, setRequests] = useState<FareChangeRequest[]>([]);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data } = await supabase.from('fare_change_requests').select('*').eq('ride_id', ride.id).order('created_at', { ascending: false });
    setRequests((data as FareChangeRequest[]) ?? []);
  }, [ride.id]);
  useEffect(() => {
    load();
    const ch = supabase
      .channel(`fare-change-${ride.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'fare_change_requests', filter: `ride_id=eq.${ride.id}` }, () => load())
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [ride.id, load]);

  const pending = requests.find((r) => r.status === 'pending');
  const last = requests[0];

  async function propose() {
    setBusy(true);
    const { error } = await supabase.rpc('propose_fare_change', { ride: ride.id, amount: Number(amount), reason });
    setBusy(false);
    if (error) return showDialog('Could not propose a new fare', errorText(error));
    setOpen(false);
    setAmount('');
    setReason('');
    load();
  }
  async function respond(accept: boolean) {
    setBusy(true);
    const { error } = await supabase.rpc('respond_fare_change', { request: pending!.id, accept });
    setBusy(false);
    if (error) showDialog('Could not answer', errorText(error));
    load();
  }

  if (!['accepted', 'arrived', 'in_progress'].includes(ride.status)) return null;
  return (
    <Card title={`Agreed fare: ${money(ride.fare)}`}>
      {pending ? (
        pending.proposed_by === meId ? (
          <Note tone="info">You proposed {money(pending.amount)} ({pending.reason}). Waiting for an answer. The fare stays {money(ride.fare)} unless they accept.</Note>
        ) : (
          <>
            <Note tone="info">New fare proposed: {money(pending.amount)} instead of {money(ride.fare)}. Reason: {pending.reason}</Note>
            <Button title={`Accept ${money(pending.amount)}`} busy={busy} onPress={() => respond(true)} />
            <Button title={`Keep ${money(ride.fare)}`} kind="secondary" busy={busy} onPress={() => respond(false)} />
          </>
        )
      ) : (
        <>
          {last && last.status !== 'pending' ? (
            <Text style={s.hint}>
              Last change request ({money(last.amount)}) was {last.status === 'accepted' ? 'accepted' : 'declined'}.
            </Text>
          ) : null}
          <Text style={s.hint}>This price is locked. It can change only if you both agree.</Text>
          {open ? (
            <>
              <FareStepper value={amount || String(ride.fare ?? '')} min={Number(ride.minimum_fare ?? 1)} step={5} onChange={setAmount} />
              <Field label="Reason" value={reason} onChangeText={setReason} placeholder="e.g. Extra stop at the pharmacy" />
              <Button title="Send proposal" busy={busy} disabled={!amount || Number(amount) === Number(ride.fare) || reason.trim().length < 3} onPress={propose} />
              <Button title="Never mind" kind="secondary" onPress={() => setOpen(false)} />
            </>
          ) : (
            <Button title="Propose a different fare" kind="secondary" onPress={() => setOpen(true)} />
          )}
        </>
      )}
    </Card>
  );
}
