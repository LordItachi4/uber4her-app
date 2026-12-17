import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { Button, Card, Choice, colors, Note, Row, s } from '../../components/ui';
import { showDialog } from '../../lib/dialog';
import { errorText } from '../../lib/supabase';
import { RatingBadge } from '../../components/Stars';
import { PricingAdmin } from '../../components/PricingAdmin';
import { markPaid, watchList, type WatchList as Watch } from '../api';
import { useAdmin } from '../AdminLayout.web';
import { useTableRefresh } from '../hooks/useTableRefresh';

type Tab = 'watch' | 'pricing';

// Today's admin tools (moved here unchanged from src/app/admin/index.tsx in Task A1). They stay available
// inside the new dashboard until the Safety, Rides, Finance and Settings pages replace them.
// The Drivers tab moved to the Drivers page in Task A3, the Alerts tab to Safety & Incidents in Task A4 and the
// Rides tab to the Rides page in Task A5 (admins can no longer edit drivers or incidents directly, and cancel
// rides only through admin_cancel_ride with a reason). Low-rated passengers moved to Passengers in A6; low-rated
// drivers and the unpaid list stay here until later tasks.
// Since Task A7 it reads through admin_watch_list (017_admin_live.sql), not the tables, and marking a trip paid
// needs the finance.mark_paid permission.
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
  useTableRefresh('admin-classic', ['rides', 'drivers', 'profiles'], load);

  return (
    <View style={{ maxWidth: 880, gap: 4 }}>
      <Note tone="info">These are the admin tools from the phone app, kept here until the new pages replace them. Rides, Passengers, Drivers and Safety & Incidents now have their own pages in the sidebar. Every change you make is recorded in the audit log.</Note>
      <Choice<Tab>
        options={[
          { value: 'watch', label: 'Ratings & payments' },
          { value: 'pricing', label: 'Pricing' },
        ]}
        value={tab}
        onChange={setTab}
      />

      {error ? <Note tone="error">Could not load: {error}</Note> : null}

      {tab === 'pricing' && <PricingAdmin openRequests={data?.open_requests ?? 0} onlineDrivers={data?.online_drivers ?? 0} />}

      {tab === 'watch' && data && <WatchList data={data} onChange={load} />}
    </View>
  );
}

// Drivers with low ratings and trips whose payment was never confirmed.
function WatchList({ data, onChange }: { data: Watch; onChange: () => void }) {
  const { can } = useAdmin();
  const low = data.low_drivers ?? [];
  const unpaid = data.unpaid ?? [];
  if (!low.length && !unpaid.length) return <Note tone="info">No low ratings and no unconfirmed payments right now.</Note>;
  return (
    <>
      {low.length > 0 && (
        <Card title="Drivers with low ratings (below 3.5)">
          {low.map((p) => (
            <Row key={p.id} label={p.full_name} value={<RatingBadge avg={p.rating_avg} count={p.rating_count} />} />
          ))}
          <Text style={s.hint}>Call them to talk it through. You can suspend a driver on the Drivers page. Passengers with low ratings are on the Passengers page.</Text>
        </Card>
      )}
      {unpaid.length > 0 && (
        <Card title="Payment not confirmed">
          {unpaid.map((r) => (
            <View key={r.id} style={{ borderTopWidth: 1, borderColor: colors.line, paddingTop: 8, marginTop: 8 }}>
              <Row label={`${r.code} · ${r.rider_name ?? '…'} with ${r.driver_name ?? '…'}`} value={`N$${r.fare ?? '–'}`} />
              {can('finance.mark_paid') ? (
                <Button
                  title="Mark paid"
                  kind="secondary"
                  onPress={async () => {
                    try {
                      await markPaid(r.id);
                    } catch (e) {
                      showDialog('Error', errorText(e));
                    }
                    onChange();
                  }}
                />
              ) : null}
            </View>
          ))}
        </Card>
      )}
    </>
  );
}
