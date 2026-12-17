// Overview (Task A2): headline figures, ride and trip-value charts, recent activity and the live map.
// Every number comes from the database functions in 012_admin_overview.sql. The demo build answers the
// same calls with sample data and shows the "Sample data" badge; nothing here is invented.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { LiveMap, type MapPin } from '../../components/LiveMap';
import { DEMO, supabase } from '../../lib/supabase';
import { useAdmin } from '../AdminLayout.web';
import { liveMap, overview, recentActivity, rideSeries, type SeriesPoint } from '../api';
import { BarChart } from '../charts/BarChart.web';
import { LineChart } from '../charts/LineChart.web';
import { dayLabel, hourLabel, money, num, PERIODS, periodRange, pct, TZ, type PeriodKey } from '../format';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { t } from '../theme';
import { ActivityList } from '../ui/ActivityList.web';
import { PeriodPicker } from '../ui/PeriodPicker.web';
import { StatCard } from '../ui/StatCard.web';
import { EmptyState, ErrorState, PageHeader, Skeleton } from '../ui/States.web';

const REFRESH_MS = 60_000;

export default function Overview() {
  const { can } = useAdmin();
  const [period, setPeriod] = useState<PeriodKey>('7d');
  const range = useMemo(() => periodRange(period), [period]);
  const long = PERIODS.find((p) => p.key === period)!.long;

  const ov = useAdminQuery(() => overview(range.from, range.to), [period]);
  const series = useAdminQuery(() => rideSeries(range.from, range.to), [period]);
  const activity = useAdminQuery(() => recentActivity(15), []);
  const map = useAdminQuery(liveMap, [], can('live.view'));

  const refresh = useCallback(() => {
    ov.retry();
    series.retry();
    activity.retry();
    if (can('live.view')) map.retry();
  }, [ov, series, activity, map, can]);
  useAutoRefresh(refresh);

  const o = ov.data;
  const kpi = { loading: ov.loading && !o, error: ov.error };
  const asOf = o ? new Date(o.as_of).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: TZ }) : null;

  return (
    <>
      <PageHeader
        title="Overview"
        subtitle={asOf ? `Figures ${long}, from ${DEMO ? 'sample data (not live)' : 'the live database'}. Updated ${asOf} (Windhoek time).` : `Figures ${long}.`}
        actions={
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <PeriodPicker value={period} onChange={setPeriod} />
            <button className="adm-btn adm-btn-secondary" onClick={refresh} aria-label="Refresh figures">Refresh</button>
          </div>
        }
      />

      {ov.error ? (
        <div className="adm-alert adm-alert-error" role="alert" style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <span style={{ flex: 1 }}>Could not load the figures: {ov.error}</span>
          <button className="adm-btn adm-btn-secondary" onClick={ov.retry}>Try again</button>
        </div>
      ) : null}

      <div className="adm-kpis">
        <StatCard {...kpi} label="Total rides" value={num(o?.total_rides)} sub={`requested ${long}`}
          hint="Rides requested in the period, whatever their status now" />
        <StatCard {...kpi} label="Active rides" value={num(o?.active_rides)} sub="right now: waiting, on the way or on the trip" />
        <StatCard {...kpi} label="Completed rides" value={num(o?.completed_rides)}
          sub={o ? `${pct(o.completed_rides, o.total_rides)} of requests` : undefined} />
        <StatCard {...kpi} label="Cancelled rides" value={num(o?.cancelled_rides)}
          sub={o ? `${pct(o.cancelled_rides, o.total_rides)} of requests` : undefined} />
        <StatCard {...kpi} label="Online drivers" value={num(o?.online_drivers)}
          sub={o ? `of ${num(o.approved_drivers)} approved` : undefined} hint="Approved, marked online, and her location updated in the last 5 minutes" />
        {can('people.view') ? (
          <>
            <StatCard {...kpi} label="Registered passengers" value={num(o?.registered_passengers)}
              sub={o?.new_passengers != null ? `${num(o.new_passengers)} new ${long}` : undefined} />
            <StatCard {...kpi} label="Pending driver verifications" value={num(o?.pending_verifications)}
              sub="waiting for an in-person check" href={can('classic.use') ? '/admin/classic' : undefined} />
          </>
        ) : null}
        {can('safety.view') ? (
          <StatCard {...kpi} label="Open SOS alerts" value={num(o?.open_sos)} alert={(o?.open_sos ?? 0) > 0}
            sub={o ? `${num(o.open_reports)} open reports` : undefined} href={can('classic.use') ? '/admin/classic' : undefined} />
        ) : null}
        {can('finance.view') ? (
          <>
            <StatCard {...kpi} label="Trip value" value={money(o?.trip_value)} sub={`completed trips ${long}`}
              hint="Sum of agreed fares on trips completed in the period. Riders pay drivers directly; the platform does not collect this money." />
            <StatCard {...kpi} label="Commission owed" value={money(o?.commission_owed)} sub="not collected yet"
              hint="Fare minus driver earnings on completed trips. Online payments and commission collection come later (Phase 9)." />
            <StatCard {...kpi} label="Trips not marked paid" value={num(o?.unpaid_trips)}
              sub={o ? `${num(o.paid_trips)} marked paid` : undefined} />
          </>
        ) : null}
      </div>

      <div className={can('finance.view') ? 'adm-row2' : ''} style={can('finance.view') ? undefined : { marginBottom: 24 }}>
        <div className="adm-card">
          <div className="adm-cardhead"><h3>Rides</h3></div>
          <p className="adm-cardsub">Rides requested {long}, by their status now</p>
          <SeriesSection q={series} period={period} empty="No rides in this period yet. They appear here as soon as a passenger books.">
            {(d) => (
              <BarChart title={`Rides requested ${long}`} format={num}
                series={[
                  { key: 'completed', label: 'Completed', color: t.chartCompleted },
                  { key: 'cancelled', label: 'Cancelled', color: t.chartCancelled },
                  { key: 'open', label: 'Not finished', color: t.chartOpen },
                ]}
                data={d.map((p) => ({
                  label: label(p, period),
                  long: longLabel(p, period),
                  values: { completed: p.completed, cancelled: p.cancelled, open: p.requested - p.completed - p.cancelled },
                }))}
              />
            )}
          </SeriesSection>
        </div>
        {can('finance.view') ? (
          <div className="adm-card">
            <div className="adm-cardhead"><h3>Trip value</h3></div>
            <p className="adm-cardsub">Agreed fares of completed trips, in N$</p>
            <SeriesSection q={series} period={period} isEmpty={(d) => d.every((p) => !p.trip_value)}
              empty="No completed trips in this period yet.">
              {(d) => (
                <LineChart title={`Trip value ${long}`} seriesLabel="Trip value" color={t.chartCompleted} format={money}
                  data={d.map((p) => ({ label: label(p, period), long: longLabel(p, period), value: p.trip_value ?? 0 }))} />
              )}
            </SeriesSection>
          </div>
        ) : null}
      </div>

      <div className="adm-row2">
        {can('live.view') ? (
          <div className="adm-card">
            <div className="adm-cardhead">
              <h3>Live operations</h3>
              {map.data ? (
                <span className="adm-legend">
                  <span><i className="adm-swatch" style={{ background: t.chartCompleted, borderRadius: 5 }} />Driver free</span>
                  <span><i className="adm-swatch" style={{ background: t.info, borderRadius: 5 }} />Driver on a trip</span>
                  <span><i className="adm-swatch" style={{ background: t.chartCancelled, borderRadius: 5 }} />Pickup</span>
                </span>
              ) : null}
            </div>
            <LiveSection q={map} />
          </div>
        ) : <div />}
        <div className="adm-card">
          <div className="adm-cardhead"><h3>Recent activity</h3></div>
          {activity.loading && !activity.data ? (
            <ListSkeleton />
          ) : activity.error ? (
            <ErrorState message={activity.error} onRetry={activity.retry} />
          ) : !activity.data?.length ? (
            <EmptyState icon="inbox" title="Nothing yet">Bookings, driver applications and alerts will be listed here.</EmptyState>
          ) : (
            <div className="adm-scroll"><ActivityList items={activity.data} /></div>
          )}
        </div>
      </div>
    </>
  );
}

const label = (p: SeriesPoint, period: PeriodKey) => (period === 'today' ? hourLabel(p.bucket) : dayLabel(p.bucket));
const longLabel = (p: SeriesPoint, period: PeriodKey) =>
  period === 'today' ? `${dayLabel(p.bucket)}, ${hourLabel(p.bucket)}` : new Date(p.bucket).toLocaleDateString('en-GB', {
    weekday: 'short', day: 'numeric', month: 'short', timeZone: TZ });

function SeriesSection({ q, period, empty, isEmpty, children }: {
  q: { data?: SeriesPoint[]; loading: boolean; error: string | null; retry: () => void };
  period: PeriodKey; empty: string; isEmpty?: (d: SeriesPoint[]) => boolean; children: (d: SeriesPoint[]) => ReactNode;
}) {
  void period;
  if (q.loading && !q.data) return <Skeleton height={220} />;
  if (q.error) return <ErrorState message={q.error} onRetry={q.retry} />;
  const d = q.data ?? [];
  if (!d.length || (isEmpty ? isEmpty(d) : d.every((p) => p.requested === 0))) {
    return <EmptyState icon="analytics" title="No data for this period">{empty}</EmptyState>;
  }
  return <>{children(d)}</>;
}

function LiveSection({ q }: { q: ReturnType<typeof useAdminQuery<Awaited<ReturnType<typeof liveMap>>>> }) {
  const pins: MapPin[] = useMemo(() => {
    if (!q.data) return [];
    return [
      ...q.data.drivers.map((d) => ({ id: `d-${d.id}`, lat: d.lat, lng: d.lng, label: d.first_name ?? 'Driver', color: d.on_trip ? t.info : t.chartCompleted })),
      ...q.data.pickups.map((p) => ({ id: `p-${p.id}`, lat: p.lat, lng: p.lng, label: p.code, color: t.chartCancelled })),
    ];
  }, [q.data]);
  if (q.loading && !q.data) return <Skeleton height={340} />;
  if (q.error) return <ErrorState message={q.error} onRetry={q.retry} />;
  const none = pins.length === 0;
  return (
    <>
      <LiveMap pins={pins} height={340} />
      <p className="adm-cardsub" style={{ margin: 0 }}>
        {none ? 'No drivers online and no pickups waiting right now.'
          : `${q.data!.drivers.length} driver${q.data!.drivers.length === 1 ? '' : 's'} online · ${q.data!.pickups.length} pickup${q.data!.pickups.length === 1 ? '' : 's'} waiting or in progress.`}
        {' '}Viewing the map is recorded in the audit log.
      </p>
    </>
  );
}

function ListSkeleton() {
  return (
    <div role="status" aria-label="Loading">
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} style={{ display: 'flex', gap: 12, padding: '10px 0' }}>
          <Skeleton width={28} height={28} style={{ borderRadius: 14 }} />
          <div style={{ flex: 1 }}><Skeleton width="70%" style={{ marginBottom: 6 }} /><Skeleton width="40%" height={10} /></div>
        </div>
      ))}
    </div>
  );
}

/** Refreshes every minute and soon after any ride, driver or incident changes. */
function useAutoRefresh(refresh: () => void) {
  const fn = useRef(refresh);
  fn.current = refresh;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(() => fn.current(), 2000);
    };
    const every = setInterval(() => fn.current(), REFRESH_MS);
    const ch = supabase
      .channel('admin-overview')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rides' }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'incidents' }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'drivers' }, soon)
      .subscribe();
    return () => {
      clearInterval(every);
      clearTimeout(timer);
      supabase.removeChannel(ch);
    };
  }, []);
}
