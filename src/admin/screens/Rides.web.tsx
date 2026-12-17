// Rides (Task A5): every booking, from admin_rides_list (015_admin_rides.sql).
// The list only holds first names and areas; phone numbers, street addresses and positions stay in the database.
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo } from 'react';
import { adminHref, go, useAdmin } from '../AdminLayout.web';
import { PAYMENT_LABEL, ridesList, type PaymentMethod, type RideFilters, type RideTab } from '../api';
import { dateTime, money, periodRange, timeAgo, type PeriodKey } from '../format';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { useTableRefresh } from '../hooks/useTableRefresh';
import { Pagination, SearchInput, Tabs } from '../ui/ListControls.web';
import { Badge, RideStatusBadge } from '../ui/StatusBadge.web';
import { EmptyState, ErrorState, PageHeader, Skeleton } from '../ui/States.web';

const TABS: { key: RideTab; label: string; empty: string }[] = [
  { key: 'active', label: 'Active now', empty: 'No rides are happening right now. New bookings appear here at once.' },
  { key: 'scheduled', label: 'Scheduled', empty: 'No rides are booked for later.' },
  { key: 'completed', label: 'Completed', empty: 'No completed rides yet.' },
  { key: 'cancelled', label: 'Cancelled', empty: 'No cancelled rides.' },
  { key: 'all', label: 'All', empty: 'No rides have been booked yet.' },
];
type Period = PeriodKey | 'any' | 'dates';
const PERIOD_BUTTONS: { key: Period; label: string }[] = [
  { key: 'any', label: 'Any time' },
  { key: 'today', label: 'Today' },
  { key: '7d', label: '7 days' },
  { key: '30d', label: '30 days' },
  { key: 'dates', label: 'Dates' },
];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Midnight in Windhoek (UTC+2, no daylight saving) at the start of a YYYY-MM-DD day. */
const windhoekMidnight = (day: string) => new Date(`${day}T00:00:00+02:00`);

export default function Rides() {
  const { can } = useAdmin();
  const params = useLocalSearchParams<{ tab?: string; period?: string; from?: string; to?: string; pay?: string; inc?: string; q?: string; page?: string; open?: string }>();
  const tab = (TABS.some((x) => x.key === params.tab) ? params.tab : 'active') as RideTab;
  const period = (PERIOD_BUTTONS.some((x) => x.key === params.period) ? params.period : 'any') as Period;
  const fromDay = params.from && DAY.test(params.from) ? params.from : '';
  const toDay = params.to && DAY.test(params.to) ? params.to : '';
  const payment = (params.pay && params.pay in PAYMENT_LABEL ? params.pay : null) as PaymentMethod | null;
  const showIncidents = can('safety.view');
  const hasIncident = showIncidents && params.inc === '1';
  const q = params.q ?? '';
  const page = Math.max(1, Number(params.page) || 1);

  // A reload of /admin/rides/<id> on GitHub Pages arrives here as ?open=<id>.
  useEffect(() => {
    if (params.open && /^[0-9a-z-]{4,40}$/i.test(params.open)) router.replace(`/admin/rides/${params.open}` as never);
  }, [params.open]);

  // Dates are whole days in Windhoek time; "to" includes that day.
  const datesError = period === 'dates' && fromDay && toDay && toDay < fromDay ? 'The end date is before the start date.' : null;
  const filters: RideFilters = useMemo(() => {
    let from: Date | null = null;
    let to: Date | null = null;
    if (period === 'today' || period === '7d' || period === '30d') {
      // Only the start: a ride booked a second after the page loaded still counts.
      from = periodRange(period).from;
    } else if (period === 'dates' && !datesError) {
      if (fromDay) from = windhoekMidnight(fromDay);
      if (toDay) to = new Date(windhoekMidnight(toDay).getTime() + 86400000);
    }
    return { from, to, payment, hasIncident, search: q };
  }, [period, fromDay, toDay, datesError, payment, hasIncident, q]);

  const key = [tab, filters.from?.getTime(), filters.to?.getTime(), payment, hasIncident, q, page];
  const list = useAdminQuery(() => ridesList(tab, filters, page), key, can('rides.view'));
  useTableRefresh('admin-rides', ['rides'], list.retry);
  const set = (p: Record<string, string | undefined>) => router.setParams({ ...p, page: undefined } as never);

  if (!can('rides.view')) {
    return <div className="adm-card"><EmptyState icon="lock" title="Not available for your role">Ask an owner if you need access to Rides.</EmptyState></div>;
  }
  const d = list.data;
  const tabInfo = TABS.find((x) => x.key === tab)!;
  const filtered = Boolean(q || payment || hasIncident || period !== 'any');

  return (
    <>
      <PageHeader title="Rides"
        subtitle={can('rides.cancel')
          ? 'Every booking, live. Open one to see its fares, timeline and incidents, or to cancel it with a reason.'
          : 'Every booking, live. Open one to see its fares, timeline and incidents.'} />
      <Tabs label="Ride status" value={tab} onChange={(k) => set({ tab: k === 'active' ? undefined : k })}
        tabs={TABS.map((x) => ({ key: x.key, label: x.label, count: d?.counts[x.key] }))} />
      <div className="adm-card" style={{ padding: 16 }}>
        <div className="adm-toolbar">
          <SearchInput label="Search rides" placeholder="Search by booking code, rider or driver" value={q}
            onSearch={(v) => set({ q: v || undefined })} />
          <div className="adm-seg" role="group" aria-label="Booked">
            {PERIOD_BUTTONS.map((p) => (
              <button key={p.key} aria-pressed={period === p.key}
                onClick={() => set({ period: p.key === 'any' ? undefined : p.key, from: undefined, to: undefined })}>{p.label}</button>
            ))}
          </div>
          <select className="adm-input" aria-label="Payment method" value={payment ?? ''} style={{ width: 'auto' }}
            onChange={(e) => set({ pay: e.target.value || undefined })}>
            <option value="">All payments</option>
            {(Object.keys(PAYMENT_LABEL) as PaymentMethod[]).map((k) => <option key={k} value={k}>{PAYMENT_LABEL[k]}</option>)}
          </select>
          {showIncidents ? (
            <label className="adm-check">
              <input type="checkbox" checked={hasIncident} onChange={(e) => set({ inc: e.target.checked ? '1' : undefined })} />
              Has an incident
            </label>
          ) : null}
          {filtered ? (
            <button className="adm-btn adm-btn-ghost"
              onClick={() => set({ q: undefined, period: undefined, from: undefined, to: undefined, pay: undefined, inc: undefined })}>Clear</button>
          ) : null}
        </div>
        {period === 'dates' ? (
          <div className="adm-toolbar" role="group" aria-label="Booked between">
            <label className="adm-check">From
              <input className="adm-input" type="date" value={fromDay} max={toDay || undefined} aria-invalid={!!datesError}
                onChange={(e) => set({ from: e.target.value || undefined })} />
            </label>
            <label className="adm-check">To
              <input className="adm-input" type="date" value={toDay} min={fromDay || undefined} aria-invalid={!!datesError}
                onChange={(e) => set({ to: e.target.value || undefined })} />
            </label>
            <span className={datesError ? 'adm-problem' : 'adm-field-hint'} role={datesError ? 'alert' : undefined}>
              {datesError ?? 'Whole days, Windhoek time. Leave one empty for no limit.'}
            </span>
          </div>
        ) : null}
        {list.error && !d ? (
          <ErrorState message={list.error} onRetry={list.retry} />
        ) : !d ? (
          <div aria-busy="true" aria-label="Loading rides">{[0, 1, 2, 3, 4].map((i) => <div key={i} style={{ padding: '14px 0' }}><Skeleton height={20} /></div>)}</div>
        ) : d.rows.length === 0 ? (
          <EmptyState icon={filtered ? 'search' : 'rides'} title={filtered ? 'No matching rides' : 'Nothing here'}>
            {filtered ? `No ride in "${tabInfo.label}" matches your search or filters.` : tabInfo.empty}
          </EmptyState>
        ) : (
          <>
            {list.error ? <div className="adm-alert adm-alert-error" role="alert">Could not refresh: {list.error}</div> : null}
            <div style={{ overflowX: 'auto' }}>
              <table className="adm-dtable">
                <thead>
                  <tr>
                    <th scope="col">Booking</th>
                    <th scope="col" className="adm-hide-md">Trip</th>
                    <th scope="col">Status</th>
                    <th scope="col" className="adm-num">Fare</th>
                    <th scope="col" className="adm-hide-lg">Payment</th>
                    <th scope="col" className="adm-hide-md">When</th>
                  </tr>
                </thead>
                <tbody>
                  {d.rows.map((r) => {
                    const path = `/admin/rides/${r.id}`;
                    const later = r.tab === 'scheduled' && r.scheduled_at;
                    return (
                      <tr key={r.id} onClick={() => router.push(path as never)}>
                        <td>
                          <div className="adm-person">
                            <div style={{ minWidth: 0 }}>
                              <a href={adminHref(path)} onClick={(e) => { e.stopPropagation(); go(e, path); }} style={{ color: 'inherit', textDecoration: 'none' }}>
                                <b className="adm-mono">{r.code}</b>
                              </a>
                              <span>
                                {r.rider_name ?? 'Rider'}{r.driver_name ? ` with ${r.driver_name}` : ''}
                                {r.incident_count ? <> · <span className="adm-problem">{r.incident_count === 1 ? '1 incident' : `${r.incident_count} incidents`}</span></> : null}
                              </span>
                            </div>
                          </div>
                        </td>
                        <td className="adm-hide-md">{r.pickup_area} <span aria-label="to">→</span> {r.dropoff_area}</td>
                        <td><RideStatusBadge status={r.status} scheduled={r.tab === 'scheduled'} /></td>
                        <td className="adm-num">
                          {r.fare != null ? money(Number(r.fare)) : <span title="Offered by the rider, not agreed yet">{money(Number(r.offered_fare))} <small className="adm-field-hint">offered</small></span>}
                        </td>
                        <td className="adm-hide-lg">
                          {PAYMENT_LABEL[r.payment_method] ?? r.payment_method}
                          {r.status === 'completed' ? <> {r.paid ? <Badge tone="success">Paid</Badge> : <Badge tone="warning">Not confirmed</Badge>}</> : null}
                        </td>
                        <td className="adm-hide-md" title={dateTime(r.created_at)}>
                          {later ? <>For {dateTime(r.scheduled_at!)}</> : timeAgo(r.created_at)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination page={d.page} perPage={d.per_page} total={d.total} noun="rides"
              onPage={(p) => router.setParams({ page: p > 1 ? String(p) : undefined } as never)} />
          </>
        )}
      </div>
    </>
  );
}
