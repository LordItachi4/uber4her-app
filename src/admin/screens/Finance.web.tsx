// Payments & Finance (Task A8): trip value, commission owed, payment confirmation and driver statements,
// from the database functions in 018_admin_finance.sql. The platform does not collect money yet: riders pay
// drivers directly, so every figure here is what riders paid drivers and what drivers owe, never money received.
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { DEMO } from '../../lib/supabase';
import { adminHref, go, useAdmin } from '../AdminLayout.web';
import {
  driverStatements, financeExport, financeSummary, financeTrips, markPaid, PAYMENT_LABEL,
  type FinanceExportRow, type FinanceRange, type FinanceTab, type FinanceTrip, type PaymentMethod,
} from '../api';
import { dateTime, fullDate, money, num, pct, periodRange, timeAgo, TZ, type PeriodKey } from '../format';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { useTableRefresh } from '../hooks/useTableRefresh';
import { ConfirmDialog } from '../ui/ConfirmDialog.web';
import { Pagination, SearchInput, Tabs } from '../ui/ListControls.web';
import { StatCard } from '../ui/StatCard.web';
import { Badge } from '../ui/StatusBadge.web';
import { EmptyState, ErrorState, PageHeader, Skeleton } from '../ui/States.web';

type View = FinanceTab | 'drivers';
const VIEWS: { key: View; label: string; empty: string }[] = [
  { key: 'unpaid', label: 'Not marked paid', empty: 'Every completed trip in this period is marked paid.' },
  { key: 'paid', label: 'Marked paid', empty: 'No trip in this period is marked paid yet.' },
  { key: 'all', label: 'All trips', empty: 'No completed trips in this period.' },
  { key: 'drivers', label: 'Driver statements', empty: 'No driver completed a trip in this period.' },
];
type Period = PeriodKey | 'all' | 'dates';
const PERIOD_BUTTONS: { key: Period; label: string; long: string }[] = [
  { key: 'today', label: 'Today', long: 'today' },
  { key: '7d', label: '7 days', long: 'in the last 7 days' },
  { key: '30d', label: '30 days', long: 'in the last 30 days' },
  { key: 'all', label: 'All time', long: 'since the start' },
  { key: 'dates', label: 'Dates', long: 'in the chosen dates' },
];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 400; // the database refuses longer periods
/** Midnight in Windhoek (UTC+2, no daylight saving) at the start of a YYYY-MM-DD day. */
const windhoekMidnight = (day: string) => new Date(`${day}T00:00:00+02:00`);

export default function Finance() {
  const { can } = useAdmin();
  const params = useLocalSearchParams<{ view?: string; period?: string; from?: string; to?: string; pay?: string; q?: string; page?: string }>();
  const view = (VIEWS.some((x) => x.key === params.view) ? params.view : 'unpaid') as View;
  const period = (PERIOD_BUTTONS.some((x) => x.key === params.period) ? params.period : '30d') as Period;
  const fromDay = params.from && DAY.test(params.from) ? params.from : '';
  const toDay = params.to && DAY.test(params.to) ? params.to : '';
  const payment = (params.pay && params.pay in PAYMENT_LABEL ? params.pay : null) as PaymentMethod | null;
  const q = params.q ?? '';
  const page = Math.max(1, Number(params.page) || 1);
  const allowed = can('finance.view');

  // Whole days in Windhoek time; "to" includes that day.
  const range: FinanceRange & { error: string | null } = useMemo(() => {
    if (period === 'today' || period === '7d' || period === '30d') return { from: periodRange(period).from, to: null, error: null };
    if (period === 'dates') {
      const from = fromDay ? windhoekMidnight(fromDay) : null;
      const to = toDay ? new Date(windhoekMidnight(toDay).getTime() + 86400000) : null;
      if (from && to && to <= from) return { from: null, to: null, error: 'The end date is before the start date.' };
      if (from && to && to.getTime() - from.getTime() > MAX_DAYS * 86400000) return { from: null, to: null, error: `Choose at most ${MAX_DAYS} days.` };
      return { from, to, error: null };
    }
    return { from: null, to: null, error: null };
  }, [period, fromDay, toDay]);
  const long = PERIOD_BUTTONS.find((p) => p.key === period)!.long;

  const rangeKey = [range.from?.getTime(), range.to?.getTime()];
  const ok = allowed && !range.error;
  const summary = useAdminQuery(() => financeSummary(range), rangeKey, ok);
  const trips = useAdminQuery(() => financeTrips(view as FinanceTab, range, payment, q, page), [view, ...rangeKey, payment, q, page], ok && view !== 'drivers');
  const drivers = useAdminQuery(() => driverStatements(range, q, page), [view, ...rangeKey, q, page], ok && view === 'drivers');
  const refresh = useCallback(() => {
    summary.retry();
    if (view === 'drivers') drivers.retry(); else trips.retry();
  }, [summary, trips, drivers, view]);
  useTableRefresh('admin-finance', ['rides'], refresh);

  const [paying, setPaying] = useState<FinanceTrip | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [download, setDownload] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const set = (p: Record<string, string | undefined>) => router.setParams({ ...p, page: undefined } as never);

  if (!allowed) {
    return <div className="adm-card"><EmptyState icon="lock" title="Not available for your role">Ask an owner if you need access to Payments & Finance.</EmptyState></div>;
  }

  // The download needs both ends of the period (all time has none).
  const exportRange = period === 'all' || range.error ? null
    : period === 'dates' ? (range.from && range.to ? { from: range.from, to: range.to } : null)
    : { from: range.from!, to: new Date(Date.now() + 60_000) };
  async function downloadCsv() {
    if (!exportRange) return;
    setDownload({ busy: true, error: null });
    try {
      const rows = await financeExport(exportRange.from, exportRange.to);
      const day = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: TZ });
      saveCsv(`uber4her-trips-${day(exportRange.from)}-to-${day(new Date(exportRange.to.getTime() - 1))}.csv`, rows);
      setDownload({ busy: false, error: null });
    } catch (e) {
      setDownload({ busy: false, error: e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e) });
    }
  }

  const s = summary.data;
  const kpi = { loading: summary.loading && !s, error: summary.error };
  const methods = s ? (Object.keys(PAYMENT_LABEL) as PaymentMethod[]).map((m) => ({ m, ...(s.by_method[m] ?? { trips: 0, trip_value: 0 }) })) : [];
  const filtered = Boolean(q || payment);
  const viewInfo = VIEWS.find((x) => x.key === view)!;
  const asOf = s ? new Date(s.as_of).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: TZ }) : null;

  return (
    <>
      <PageHeader title="Payments & Finance"
        subtitle={asOf ? `Completed trips ${long}, from ${DEMO ? 'sample data (not live)' : 'the live database'}. Updated ${asOf} (Windhoek time).` : `Completed trips ${long}.`}
        actions={
          <button className="adm-btn adm-btn-secondary" onClick={downloadCsv} disabled={!exportRange || download.busy}
            title={exportRange ? 'Download every completed trip in this period as a spreadsheet (CSV). The download is recorded in the audit log.' : 'Choose a period with a start and an end to download.'}>
            {download.busy ? 'Preparing…' : 'Download CSV'}
          </button>
        } />

      <div className="adm-alert adm-alert-info" role="note">
        The platform does not collect money yet. Riders pay drivers directly in cash, EFT or eWallet. Commission is what drivers owe the platform; collecting it comes with online payments. “Marked paid” means an admin confirmed the rider paid the driver.
      </div>
      {download.error ? <div className="adm-alert adm-alert-error" role="alert">Could not download: {download.error}</div> : null}
      {done ? <div className="adm-alert adm-alert-info" role="status">{done}</div> : null}

      <div className="adm-toolbar" style={{ marginBottom: 16 }}>
        <div className="adm-seg" role="group" aria-label="Completed">
          {PERIOD_BUTTONS.map((p) => (
            <button key={p.key} aria-pressed={period === p.key}
              onClick={() => set({ period: p.key === '30d' ? undefined : p.key, from: undefined, to: undefined })}>{p.label}</button>
          ))}
        </div>
        {period === 'dates' ? (
          <>
            <label className="adm-check">From
              <input className="adm-input" type="date" value={fromDay} max={toDay || undefined} aria-invalid={!!range.error}
                onChange={(e) => set({ from: e.target.value || undefined })} />
            </label>
            <label className="adm-check">To
              <input className="adm-input" type="date" value={toDay} min={fromDay || undefined} aria-invalid={!!range.error}
                onChange={(e) => set({ to: e.target.value || undefined })} />
            </label>
            <span className={range.error ? 'adm-problem' : 'adm-field-hint'} role={range.error ? 'alert' : undefined}>
              {range.error ?? `Whole days, Windhoek time, up to ${MAX_DAYS} days.`}
            </span>
          </>
        ) : null}
      </div>

      {summary.error && !range.error ? (
        <div className="adm-alert adm-alert-error" role="alert" style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <span style={{ flex: 1 }}>Could not load the figures: {summary.error}</span>
          <button className="adm-btn adm-btn-secondary" onClick={summary.retry}>Try again</button>
        </div>
      ) : null}

      {range.error ? null : (
        <>
          <div className="adm-kpis">
            <StatCard {...kpi} label="Trip value" value={money(s?.trip_value)} sub={s ? `${num(s.trips)} completed trips` : undefined}
              hint="Sum of agreed fares on trips completed in the period. Riders paid this to drivers; the platform did not receive it." />
            <StatCard {...kpi} label="Commission owed" value={money(s?.commission_owed)} sub="owed by drivers, not collected yet"
              hint="Fare minus driver earnings on completed trips. Collecting it comes with online payments (Phase 9)." />
            <StatCard {...kpi} label="Driver earnings" value={money(s?.driver_earnings)} sub="fare minus commission"
              hint="What drivers keep from these trips" />
            <StatCard {...kpi} label="Not marked paid" value={num(s?.unpaid_trips)}
              sub={s ? `${money(s.unpaid_value)} trip value · ${num(s.paid_trips)} marked paid` : undefined}
              hint="Completed trips where nobody has confirmed yet that the rider paid the driver" />
          </div>

          {summary.error && !s ? null : <div className="adm-card" style={{ marginBottom: 24 }}>
            <div className="adm-cardhead"><h2>By payment method</h2></div>
            {!s ? (
              <div aria-busy="true" aria-label="Loading"><Skeleton height={60} /></div>
            ) : s.trips === 0 ? (
              <p className="adm-cardsub">No completed trips {long}.</p>
            ) : (
              <table className="adm-dtable">
                <thead>
                  <tr><th scope="col">Method</th><th scope="col" className="adm-num">Trips</th><th scope="col" className="adm-num">Trip value</th><th scope="col" className="adm-num">Share of value</th></tr>
                </thead>
                <tbody>
                  {methods.map((x) => (
                    <tr key={x.m} style={{ cursor: 'default' }}>
                      <td>{PAYMENT_LABEL[x.m]}</td>
                      <td className="adm-num">{num(x.trips)}</td>
                      <td className="adm-num">{money(x.trip_value)}</td>
                      <td className="adm-num">{pct(x.trip_value, s.trip_value)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>}

          <Tabs label="Finance view" value={view} onChange={(k) => set({ view: k === 'unpaid' ? undefined : k, pay: undefined })}
            tabs={VIEWS.map((x) => ({ key: x.key, label: x.label, count: x.key === 'drivers' ? drivers.data?.total : trips.data?.counts[x.key as FinanceTab] }))} />
          <div className="adm-card" style={{ padding: 16 }}>
            <div className="adm-toolbar">
              <SearchInput label={view === 'drivers' ? 'Search drivers' : 'Search trips'}
                placeholder={view === 'drivers' ? 'Search by driver name' : 'Search by booking code, rider or driver'} value={q}
                onSearch={(v) => set({ q: v || undefined })} />
              {view !== 'drivers' ? (
                <select className="adm-input" aria-label="Payment method" value={payment ?? ''} style={{ width: 'auto' }}
                  onChange={(e) => set({ pay: e.target.value || undefined })}>
                  <option value="">All payments</option>
                  {(Object.keys(PAYMENT_LABEL) as PaymentMethod[]).map((k) => <option key={k} value={k}>{PAYMENT_LABEL[k]}</option>)}
                </select>
              ) : null}
              {filtered ? <button className="adm-btn adm-btn-ghost" onClick={() => set({ q: undefined, pay: undefined })}>Clear</button> : null}
            </div>
            {view === 'drivers'
              ? <DriverTable q={drivers} filtered={filtered} empty={viewInfo.empty} canOpen={can('people.view')} />
              : <TripTable q={trips} filtered={filtered} empty={viewInfo.empty} label={viewInfo.label}
                  canMark={can('finance.mark_paid')} onMark={(t) => { setDone(null); setPaying(t); }} />}
          </div>
        </>
      )}

      <ConfirmDialog open={!!paying} onClose={() => setPaying(null)}
        title={paying ? `Mark ${paying.code} as paid?` : ''} confirmLabel="Mark paid"
        message={paying ? `This confirms that ${paying.rider_name ?? 'the rider'} paid ${paying.driver_name ?? 'the driver'} ${money(paying.fare)} (${PAYMENT_LABEL[paying.payment_method] ?? paying.payment_method}). It does not move any money. It cannot be undone from the dashboard.` : ''}
        reason={{ label: 'How do you know it was paid?', minLength: 10, hint: 'For example "Driver confirmed cash by phone". 10 to 300 characters, saved in the audit log.' }}
        onConfirm={async (note) => {
          if (!paying) return;
          if (note.length > 300) throw new Error('Keep the note under 300 characters.');
          await markPaid(paying.id, note);
          setDone(`${paying.code} is marked paid.`);
          refresh();
        }} />
    </>
  );
}

function TripTable({ q, filtered, empty, label, canMark, onMark }: {
  q: ReturnType<typeof useAdminQuery<Awaited<ReturnType<typeof financeTrips>>>>;
  filtered: boolean; empty: string; label: string; canMark: boolean; onMark: (t: FinanceTrip) => void;
}) {
  const d = q.data;
  if (q.error && !d) return <ErrorState message={q.error} onRetry={q.retry} />;
  if (!d) return <div aria-busy="true" aria-label="Loading trips">{[0, 1, 2, 3, 4].map((i) => <div key={i} style={{ padding: '14px 0' }}><Skeleton height={20} /></div>)}</div>;
  if (d.rows.length === 0) {
    return (
      <EmptyState icon={filtered ? 'search' : 'finance'} title={filtered ? 'No matching trips' : 'Nothing here'}>
        {filtered ? `No trip in "${label}" matches your search or filter.` : empty}
      </EmptyState>
    );
  }
  return (
    <>
      {q.error ? <div className="adm-alert adm-alert-error" role="alert">Could not refresh: {q.error}</div> : null}
      <div style={{ overflowX: 'auto' }}>
        <table className="adm-dtable">
          <thead>
            <tr>
              <th scope="col">Booking</th>
              <th scope="col" className="adm-hide-md">Completed</th>
              <th scope="col" className="adm-hide-lg">Payment</th>
              <th scope="col" className="adm-num">Fare</th>
              <th scope="col" className="adm-num adm-hide-md">Commission</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {d.rows.map((r) => {
              const path = `/admin/rides/${r.id}`;
              return (
                <tr key={r.id} onClick={() => router.push(path as never)}>
                  <td>
                    <div className="adm-person">
                      <div style={{ minWidth: 0 }}>
                        <a href={adminHref(path)} onClick={(e) => { e.stopPropagation(); go(e, path); }} style={{ color: 'inherit', textDecoration: 'none' }}>
                          <b className="adm-mono">{r.code}</b>
                        </a>
                        <span>{r.rider_name ?? 'Rider'} paid {r.driver_name ?? 'the driver'}</span>
                      </div>
                    </div>
                  </td>
                  <td className="adm-hide-md" title={dateTime(r.completed_at)}>{timeAgo(r.completed_at)}</td>
                  <td className="adm-hide-lg">{PAYMENT_LABEL[r.payment_method] ?? r.payment_method}</td>
                  <td className="adm-num">{money(r.fare)}</td>
                  <td className="adm-num adm-hide-md" title={r.commission_pct != null ? `${r.commission_pct}% of the fare` : undefined}>{money(r.commission)}</td>
                  <td onClick={(e) => e.stopPropagation()} style={{ whiteSpace: 'nowrap' }}>
                    {r.paid ? (
                      <span title={r.paid_at ? `Marked paid ${dateTime(r.paid_at)}` : undefined}><Badge tone="success">Paid</Badge></span>
                    ) : canMark ? (
                      <button className="adm-btn adm-btn-secondary" onClick={() => onMark(r)}>Mark paid</button>
                    ) : (
                      <Badge tone="warning">Not confirmed</Badge>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Pagination page={d.page} perPage={d.per_page} total={d.total} noun="trips"
        onPage={(p) => router.setParams({ page: p > 1 ? String(p) : undefined } as never)} />
    </>
  );
}

function DriverTable({ q, filtered, empty, canOpen }: {
  q: ReturnType<typeof useAdminQuery<Awaited<ReturnType<typeof driverStatements>>>>;
  filtered: boolean; empty: string; canOpen: boolean;
}) {
  const d = q.data;
  if (q.error && !d) return <ErrorState message={q.error} onRetry={q.retry} />;
  if (!d) return <div aria-busy="true" aria-label="Loading statements">{[0, 1, 2, 3].map((i) => <div key={i} style={{ padding: '14px 0' }}><Skeleton height={20} /></div>)}</div>;
  if (d.rows.length === 0) {
    return <EmptyState icon={filtered ? 'search' : 'drivers'} title={filtered ? 'No matching drivers' : 'Nothing here'}>{filtered ? 'No driver matches your search.' : empty}</EmptyState>;
  }
  return (
    <>
      {q.error ? <div className="adm-alert adm-alert-error" role="alert">Could not refresh: {q.error}</div> : null}
      <div style={{ overflowX: 'auto' }}>
        <table className="adm-dtable">
          <thead>
            <tr>
              <th scope="col">Driver</th>
              <th scope="col" className="adm-num">Trips</th>
              <th scope="col" className="adm-num adm-hide-md">Trip value</th>
              <th scope="col" className="adm-num">Commission owed</th>
              <th scope="col" className="adm-num adm-hide-lg">She earned</th>
              <th scope="col" className="adm-num">Not marked paid</th>
              <th scope="col" className="adm-hide-md">Last trip</th>
            </tr>
          </thead>
          <tbody>
            {d.rows.map((r) => {
              const path = `/admin/drivers/${r.driver_id}`;
              return (
                <tr key={r.driver_id} onClick={canOpen ? () => router.push(path as never) : undefined} style={canOpen ? undefined : { cursor: 'default' }}>
                  <td>
                    {canOpen ? (
                      <a href={adminHref(path)} onClick={(e) => { e.stopPropagation(); go(e, path); }} style={{ color: 'inherit', textDecoration: 'none' }}><b>{r.driver_name}</b></a>
                    ) : <b>{r.driver_name}</b>}
                  </td>
                  <td className="adm-num">{num(r.trips)}</td>
                  <td className="adm-num adm-hide-md">{money(r.trip_value)}</td>
                  <td className="adm-num">{money(r.commission_owed)}</td>
                  <td className="adm-num adm-hide-lg">{money(r.driver_earnings)}</td>
                  <td className="adm-num">{r.unpaid_trips ? <span className="adm-problem">{num(r.unpaid_trips)}</span> : '0'}</td>
                  <td className="adm-hide-md" title={dateTime(r.last_trip)}>{fullDate(r.last_trip)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Pagination page={d.page} perPage={d.per_page} total={d.total} noun="drivers"
        onPage={(p) => router.setParams({ page: p > 1 ? String(p) : undefined } as never)} />
    </>
  );
}

/** Builds the spreadsheet in the browser. Cells that start with = + - @ get a leading ' so spreadsheet apps never run them as formulas. */
function saveCsv(filename: string, rows: FinanceExportRow[]) {
  const head = ['Booking', 'Completed (Windhoek)', 'Rider', 'Driver', 'Payment', 'Fare (N$)', 'Commission %', 'Commission (N$)', 'Driver earnings (N$)', 'Marked paid', 'Marked paid at (Windhoek)'];
  const when = (v: string | null) => (v ? new Date(v).toLocaleString('sv-SE', { timeZone: TZ }) : '');
  const cell = (v: unknown) => {
    let t = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
    return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const lines = [head, ...rows.map((r) => [
    r.code, when(r.completed_at), r.rider ?? '', r.driver ?? '', PAYMENT_LABEL[r.payment_method] ?? r.payment_method,
    Number(r.fare).toFixed(2), r.commission_pct ?? '', Number(r.commission).toFixed(2), Number(r.driver_earnings).toFixed(2),
    r.paid ? 'yes' : 'no', when(r.paid_at),
  ])].map((l) => l.map(cell).join(','));
  const blob = new Blob(['\ufeff' + lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
