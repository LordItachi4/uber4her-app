// Earnings: what she keeps after commission, from her own completed trips (same totals as before D1).
// The full dashboard (week and month, gross, commission, cash vs other methods, history) is step D7,
// computed by the server.
import { Text } from 'react-native';
import { useDriverWork } from '../../../driver/hooks/useDriverWork';
import { lastDaysTotals, todayTotals, unpaidTotals } from '../../../driver/earnings';
import { dc, space, type } from '../../../driver/theme';
import { DriverScreen } from '../../../driver/ui/DriverScreen';
import { Hint, Notice } from '../../../driver/ui/Section';
import { StatTile } from '../../../driver/ui/StatTile';
import { ComingLater } from '../../../driver/ui/States';
import { money } from '../../../lib/fares';
import { View } from 'react-native';

export default function Earnings() {
  const w = useDriverWork();
  const today = todayTotals(w.done);
  const week = lastDaysTotals(w.done, 7);
  const unpaid = unpaidTotals(w.done);
  return (
    <DriverScreen onRefresh={w.load}>
      <Text accessibilityRole="header" style={{ fontSize: type.title, fontWeight: '800', color: dc.ink }}>What you keep</Text>
      <Hint style={{ marginBottom: space.m }}>After the platform commission. Counted from your last 100 completed trips.</Hint>
      {w.loaded ? (
        <>
          <View style={{ flexDirection: 'row', gap: space.s, marginBottom: space.m }}>
            <StatTile label="Today" value={money(today.kept)} sub={`${today.trips} trip${today.trips === 1 ? '' : 's'}`} />
            <StatTile label="Last 7 days" value={money(week.kept)} sub={`${week.trips} trip${week.trips === 1 ? '' : 's'}`} />
          </View>
          {unpaid.trips > 0 && (
            <Notice>{unpaid.trips} trip{unpaid.trips === 1 ? '' : 's'} not marked paid ({money(unpaid.kept)}). Confirm payment on Home.</Notice>
          )}
        </>
      ) : (
        <Hint>Loading…</Hint>
      )}
      <ComingLater
        step="D7"
        title="Full earnings"
        body="Day, week and month; gross fares, commission and what you keep; cash and other methods; commission owed; and every transaction, all worked out by the server."
      />
      <Hint>Payouts are not available yet: riders pay you directly until a payment provider is chosen.</Hint>
    </DriverScreen>
  );
}
