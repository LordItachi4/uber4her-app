import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { Card, Choice, Note, Row, s } from '../../components/ui';
import { errorText } from '../../lib/supabase';
import { RatingBadge } from '../../components/Stars';
import { PricingAdmin } from '../../components/PricingAdmin';
import { watchList, type WatchList as Watch } from '../api';
import { useTableRefresh } from '../hooks/useTableRefresh';

type Tab = 'watch' | 'pricing';

// Today's admin tools (moved here unchanged from src/app/admin/index.tsx in Task A1). They stay available
// inside the new dashboard until the Safety, Rides, Finance and Settings pages replace them.
// The Drivers tab moved to the Drivers page in Task A3, the Alerts tab to Safety & Incidents in Task A4 and the
// Rides tab to the Rides page in Task A5 (admins can no longer edit drivers or incidents directly, and cancel
// rides only through admin_cancel_ride with a reason). Low-rated passengers moved to Passengers in A6; low-rated
// drivers and the unpaid list stay here until later tasks.
// Since Task A7 it reads through admin_watch_list (017_admin_live.sql), not the tables, and marking a trip paid
// needs the finance.mark_paid permission. Since Task A8 the unpaid list lives on Payments & Finance, where
// marking a trip paid needs a written note (018_admin_finance.sql).
// Their changes are recorded in admin_audit_log by database triggers (011_admin_foundation.sql).
export default function ClassicAdmin() {
  const [tab, setTab] = useState<Tab>('watch');
  const [data, setData] = useState<Watch | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await watchList());
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);
  useTableRefresh('admin-classic', ['rides', 'drivers'], load);

  return (
    <View style={{ maxWidth: 880, gap: 4 }}>
      <Note tone="info">These are the admin tools from the phone app, kept here until the new pages replace them. Rides, Passengers, Drivers, Safety & Incidents and Payments & Finance now have their own pages in the sidebar. Every change you make is recorded in the audit log.</Note>
      <Choice<Tab>
        options={[
          { value: 'watch', label: 'Low ratings' },
          { value: 'pricing', label: 'Pricing' },
        ]}
        value={tab}
        onChange={setTab}
      />

      {error ? <Note tone="error">Could not load: {error}</Note> : null}

      {tab === 'pricing' && <PricingAdmin openRequests={data?.open_requests ?? 0} onlineDrivers={data?.online_drivers ?? 0} />}

      {tab === 'watch' && data && <WatchList data={data} />}
    </View>
  );
}

// Drivers with low ratings. Unconfirmed payments moved to the Payments & Finance page in Task A8.
function WatchList({ data }: { data: Watch }) {
  const low = data.low_drivers ?? [];
  if (!low.length) return <Note tone="info">No drivers with low ratings right now. Trips whose payment is not confirmed are on the Payments &amp; Finance page.</Note>;
  return (
    <Card title="Drivers with low ratings (below 3.5)">
      {low.map((p) => (
        <Row key={p.id} label={p.full_name} value={<RatingBadge avg={p.rating_avg} count={p.rating_count} />} />
      ))}
      <Text style={s.hint}>Call them to talk it through. You can suspend a driver on the Drivers page. Passengers with low ratings are on the Passengers page. Trips whose payment is not confirmed are on the Payments &amp; Finance page.</Text>
    </Card>
  );
}
