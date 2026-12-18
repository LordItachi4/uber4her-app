// Trips: her completed trips (up to the last 100), newest first, with payment and rating state.
// Same query as before D1. Filters, cancelled trips and a trip detail page arrive in step D6.
import { Text, View } from 'react-native';
import { useDriverWork } from '../../../driver/hooks/useDriverWork';
import { kept } from '../../../driver/earnings';
import { dc, space, type } from '../../../driver/theme';
import { DriverScreen } from '../../../driver/ui/DriverScreen';
import { Hint, Section } from '../../../driver/ui/Section';
import { StatusBadge } from '../../../driver/ui/StatusBadge';
import { ComingLater, EmptyState } from '../../../driver/ui/States';
import { money } from '../../../lib/fares';
import { PAYMENT_LABEL } from '../../../lib/types';

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Windhoek' });

export default function Trips() {
  const w = useDriverWork();
  return (
    <DriverScreen onRefresh={w.load}>
      <Text accessibilityRole="header" style={{ fontSize: type.title, fontWeight: '800', color: dc.ink, marginBottom: space.s }}>Completed trips</Text>
      {!w.loaded ? (
        <Hint>Loading trips…</Hint>
      ) : w.done.length === 0 ? (
        <Section>
          <EmptyState icon="car-clock" title="No completed trips yet" body="Your trips appear here once you complete them." />
        </Section>
      ) : (
        <Section>
          {w.done.map((r, i) => (
            <View key={r.id} style={{ paddingVertical: space.m, borderTopWidth: i ? 1 : 0, borderTopColor: dc.line }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.m }}>
                <Text style={{ color: dc.ink, fontSize: type.body, fontWeight: '600', flexShrink: 1 }}>
                  {r.pickup_area ?? r.pickup_text} → {r.dropoff_area ?? r.dropoff_text}
                </Text>
                <Text style={{ color: dc.ink, fontSize: type.body, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{money(r.fare)}</Text>
              </View>
              <Text style={{ color: dc.grey, fontSize: type.small, marginTop: 2 }}>
                {when(r.completed_at ?? r.created_at)} · {r.code} · {PAYMENT_LABEL[r.payment_method]} · you keep {money(kept(r))}
              </Text>
              <View style={{ flexDirection: 'row', gap: space.s, marginTop: 6 }}>
                <StatusBadge text={r.paid ? 'Paid' : 'Not marked paid'} tone={r.paid ? 'good' : 'warn'} />
                {!w.ratedRides.has(r.id) ? <StatusBadge text="Not rated" tone="neutral" /> : null}
              </View>
            </View>
          ))}
          {w.done.length >= 100 ? <Hint>Showing your last 100 trips.</Hint> : null}
        </Section>
      )}
      <ComingLater step="D6" title="Trip filters and details" body="Today, this week, completed and cancelled filters, and a page for each trip." />
    </DriverScreen>
  );
}
