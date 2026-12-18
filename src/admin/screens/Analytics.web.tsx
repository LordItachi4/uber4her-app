// Analytics & Reports (Task A12): how the service is doing over a chosen period, from the database functions in
// 022_admin_analytics.sql. Totals and counts only: no names, phone numbers, addresses or ride IDs reach this page.
// Places and routes with fewer than 3 trips are added up as "Other". Money comes back from the database only for
// roles with finance.view, and incident numbers only for roles with safety.view; the page never decides that itself.
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState, type ReactNode } from 'react';
import { DEMO } from '../../lib/supabase';
import { useAdmin } from '../AdminLayout.web';
import {
  analytics, analyticsExport,
  type AnalyticsData, type AnalyticsReport, type DemandReport, type Minutes, type PeopleReport, type PlaceRow,
  type PricingReport, type ServiceReport,
} from '../api';
import { BarChart } from '../charts/BarChart.web';
import { Heatmap } from '../charts/Heatmap.web';
import { dayLabel, fullDate, money, num, pct, TZ } from '../format';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { t } from '../theme';
import { Icon } from '../ui/Icons.web';
import { Tabs } from '../ui/ListControls.web';
import { StatCard } from '../ui/StatCard.web';
import { EmptyState, ErrorState, PageHeader, Skeleton } from '../ui/States.web';

const VIEWS: { key: AnalyticsReport; label: string; what: string }[] = [
  { key: 'demand', label: 'Demand', what: 'when and where women ride' },
  { key: 'service', label: 'Service', what: 'how requests turn into trips, and how long women wait' },
  { key: 'pricing', label: 'Pricing', what: 'agreed fares, offers and counter-offers' },
  { key: 'people', label: 'People', what: 'riders, drivers, ratings and safety' },
];
type Period = '7d' | '30d' | '90d' | 'dates';
const PERIODS: { key: Period; label: string; long: string; days?: number }[] = [
  { key: '7d', label: '7 days', long: 'in the last 7 days', days: 7 },
  { key: '30d', label: '30 days', long: 'in the last 30 days', days: 30 },
  { key: '90d', label: '90 days', long: 'in the last 90 days', days: 90 },
  { key: 'dates', label: 'Dates', long: 'in the chosen dates' },
];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 400; // the database refuses longer periods
/** Midnight in Windhoek (UTC+2, no daylight saving) at the start of a YYYY-MM-DD day. */
const windhoekMidnight = (day: string) => new Date(`${day}T00:00:00+02:00`);
const todayInWindhoek = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
const mins = (v: number | null) => (v == null ? '–' : v < 60 ? `${num(Math.round(v * 10) / 10)} min` : `${Math.floor(v / 60)} h ${Math.round(v % 60)} min`);

export default function Analytics() {
  const { can } = useAdmin();
  const params = useLocalSearchParams<{ view?: string; period?: string; from?: string; to?: string }>();
  const view = (VIEWS.some((x) => x.key === params.view) ? params.view : 'demand') as AnalyticsReport;
  const period = (PERIODS.some((x) => x.key === params.period) ? params.period : '30d') as Period;
  const fromDay = params.from && DAY.test(params.from) ? params.from : '';
  const toDay = params.to && DAY.test(params.to) ? params.to : '';
  const allowed = can('analytics.view');

  // Whole days in Windhoek time. Presets end at midnight tonight; "to" includes that day.
  const range = useMemo((): { from: Date | null; to: Date | null; error: string | null } => {
    if (period !== 'dates') {
      const end = new Date(windhoekMidnight(todayInWindhoek()).getTime() + 86400000);
      return { from: new Date(end.getTime() - PERIODS.find((p) => p.key === period)!.days! * 86400000), to: end, error: null };
    }
    if (!fromDay || !toDay) return { from: null, to: null, error: 'Choose a start and an end date.' };
    const from = windhoekMidnight(fromDay);
    const to = new Date(windhoekMidnight(toDay).getTime() + 86400000);
    if (to <= from) return { from: null, to: null, error: 'The end date is before the start date.' };
    if (to.getTime() - from.getTime() > MAX_DAYS * 86400000) return { from: null, to: null, error: `Choose at most ${MAX_DAYS} days.` };
    if (from.getTime() > Date.now()) return { from: null, to: null, error: 'The start date is in the future.' };
    return { from, to, error: null };
  }, [period, fromDay, toDay]);
  const long = PERIODS.find((p) => p.key === period)!.long;

  const ok = allowed && !range.error && !!range.from && !!range.to;
  // The result carries its own section and period, so a tab or period change never draws the old data with the new layout.
  const rangeKey = `${range.from?.getTime()}-${range.to?.getTime()}`;
  const q = useAdminQuery(async () => ({ view, rangeKey, data: await analytics(view, range.from!, range.to!) }), [view, rangeKey], ok);
  const current = q.data && q.data.view === view && q.data.rangeKey === rangeKey ? q.data.data : null;
  const [download, setDownload] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const set = (p: Record<string, string | undefined>) => router.setParams(p as never);

  if (!allowed) {
    return <div className="adm-card"><EmptyState icon="lock" title="Not available for your role">Ask an owner if you need access to Analytics & Reports.</EmptyState></div>;
  }

  async function downloadCsv() {
    if (!range.from || !range.to) return;
    setDownload({ busy: true, error: null });
    try {
      const data = await analyticsExport(view, range.from, range.to);
      const day = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: TZ });
      saveCsv(`uber4her-${view}-${day(range.from)}-to-${day(new Date(range.to.getTime() - 1))}.csv`, csvRows(view, data));
      setDownload({ busy: false, error: null });
    } catch (e) {
      setDownload({ busy: false, error: e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e) });
    }
  }

  const asOf = current ? new Date(current.as_of).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: TZ }) : null;
  const span = range.from && range.to ? `${fullDate(range.from.toISOString())} to ${fullDate(new Date(range.to.getTime() - 1).toISOString())}` : '';

  return (
    <>
      <PageHeader title="Analytics & Reports"
        subtitle={`Trips requested ${long}${span ? ` (${span})` : ''}, from ${DEMO ? 'sample data (not live)' : 'the live database'}.${asOf ? ` Updated ${asOf} (Windhoek time).` : ''}`}
        actions={
          <button className="adm-btn adm-btn-secondary" onClick={downloadCsv} disabled={!ok || download.busy}
            title="Download this section's totals as a spreadsheet (CSV). The download is recorded in the audit log.">
            {download.busy ? 'Preparing…' : 'Download CSV'}
          </button>
        } />

      <div className="adm-alert adm-alert-info" role="note">
        Totals only: no names, phone numbers or addresses. A place or route with fewer than 3 trips is added to “Other” so nobody's regular trip can be picked out. Days and hours are Windhoek time.
      </div>
      {download.error ? <div className="adm-alert adm-alert-error" role="alert">Could not download: {download.error}</div> : null}

      <div className="adm-toolbar" style={{ marginBottom: 16 }}>
        <div className="adm-seg" role="group" aria-label="Period">
          {PERIODS.map((p) => (
            <button key={p.key} aria-pressed={period === p.key}
              onClick={() => set({ period: p.key === '30d' ? undefined : p.key, from: undefined, to: undefined })}>{p.label}</button>
          ))}
        </div>
        {period === 'dates' ? (
          <>
            <label className="adm-check">From
              <input className="adm-input" type="date" value={fromDay} max={toDay || todayInWindhoek()} aria-invalid={!!range.error && !!fromDay}
                onChange={(e) => set({ from: e.target.value || undefined })} />
            </label>
            <label className="adm-check">To
              <input className="adm-input" type="date" value={toDay} min={fromDay || undefined} aria-invalid={!!range.error && !!toDay}
                onChange={(e) => set({ to: e.target.value || undefined })} />
            </label>
            <span className={range.error && fromDay && toDay ? 'adm-problem' : 'adm-field-hint'} role={range.error && fromDay && toDay ? 'alert' : undefined}>
              {range.error ?? `Whole days, Windhoek time, up to ${MAX_DAYS} days.`}
            </span>
          </>
        ) : null}
      </div>

      <Tabs label="Report" value={view} onChange={(k) => set({ view: k === 'demand' ? undefined : k })}
        tabs={VIEWS.map((x) => ({ key: x.key, label: x.label }))} />
      <p className="adm-cardsub" style={{ margin: '4px 0 16px' }}>{VIEWS.find((x) => x.key === view)!.label}: {VIEWS.find((x) => x.key === view)!.what}.</p>

      {range.error ? (
        <div className="adm-card"><EmptyState icon="analytics" title="Choose a period">{range.error}</EmptyState></div>
      ) : q.error ? (
        <div className="adm-card"><ErrorState message={q.error} onRetry={q.retry} /></div>
      ) : !current ? (
        <Loading />
      ) : view === 'demand' ? <Demand d={current as DemandReport} long={long} />
        : view === 'service' ? <Service d={current as ServiceReport} long={long} />
        : view === 'pricing' ? <Pricing d={current as PricingReport} long={long} />
        : <People d={current as PeopleReport} long={long} />}
    </>
  );
}

function Loading() {
  return (
    <div aria-busy="true" aria-label="Loading">
      <div className="adm-kpis">{[0, 1, 2, 3].map((i) => <div key={i} className="adm-kpi"><Skeleton height={14} width={90} /><Skeleton height={30} width={70} /></div>)}</div>
      <div className="adm-card"><Skeleton height={180} /></div>
    </div>
  );
}

function Card({ title, sub, children, style }: { title: string; sub?: ReactNode; children: ReactNode; style?: React.CSSProperties }) {
  return (
    <div className="adm-card" style={{ marginBottom: 24, ...style }}>
      <div className="adm-cardhead"><h3>{title}</h3></div>
      {sub ? <p className="adm-cardsub">{sub}</p> : null}
      {children}
    </div>
  );
}

function NoTrips({ long }: { long: string }) {
  return (
    <div className="adm-card">
      <EmptyState icon="analytics" title="No trips in this period">
        Nobody requested a ride {long}. The charts fill in as soon as real trips happen. Try a longer period.
      </EmptyState>
    </div>
  );
}

function Locked({ children }: { children: ReactNode }) {
  return <p className="adm-locked"><Icon name="lock" size={16} />{children}</p>;
}

/** A ranked list of places with a bar for each. "Other" rows are grey and explained. */
function PlaceBars({ rows, label }: { rows: PlaceRow[]; label: string }) {
  if (!rows.length) return <p className="adm-cardsub">No trips.</p>;
  const max = Math.max(...rows.map((r) => r.requests));
  return (
    <table className="adm-dtable adm-bars">
      <thead><tr><th scope="col">{label}</th><th scope="col" style={{ width: '40%' }}><span style={{ position: 'absolute', left: -9999 }}>Share</span></th>
        <th scope="col" className="adm-num">Requests</th><th scope="col" className="adm-num">Completed</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.name} className={r.other ? 'adm-bar-other' : undefined} style={{ cursor: 'default' }}>
            <td>{r.other ? <span title="Places or routes with fewer than 3 trips, and anything past the top 10">Other (small groups)</span> : r.name}</td>
            <td><div className="adm-bar-track"><div className="adm-bar-fill" style={{ width: `${(r.requests / max) * 100}%` }} /></div></td>
            <td className="adm-num">{num(r.requests)}</td>
            <td className="adm-num">{num(r.completed)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ---------- Demand ----------
function Demand({ d, long }: { d: DemandReport; long: string }) {
  const x = d.totals;
  if (!x.requests) return <NoTrips long={long} />;
  return (
    <>
      <div className="adm-kpis">
        <StatCard label="Ride requests" value={num(x.requests)} sub={long} hint="Every ride requested in the period, whatever happened to it" />
        <StatCard label="Completed" value={num(x.completed)} sub={`${pct(x.completed, x.requests)} of requests`} />
        <StatCard label="Cancelled" value={num(x.cancelled)} sub={`${pct(x.cancelled, x.requests)} of requests`} />
        <StatCard label="Booked ahead" value={num(x.scheduled)} sub={`${pct(x.scheduled, x.requests)} of requests`} hint="Requests with a pickup time set for later" />
      </div>
      <Card title="When women ride" sub="Ride requests by weekday and hour.">
        <Heatmap cells={d.grid} title={`Ride requests by weekday and hour ${long}`} />
      </Card>
      <div className="adm-two">
        <Card title="Busiest pickup areas" style={{ marginBottom: 0 }}><PlaceBars rows={d.pickup_areas} label="Pickup area" /></Card>
        <Card title="Busiest drop-off areas" style={{ marginBottom: 0 }}><PlaceBars rows={d.dropoff_areas} label="Drop-off area" /></Card>
      </div>
      <Card title="Busiest routes" sub="Pickup area to drop-off area. Routes with fewer than 3 requests are added to Other.">
        <PlaceBars rows={d.routes} label="Route" />
      </Card>
    </>
  );
}

// ---------- Service ----------
const WHO: Record<string, string> = { rider: 'Rider', driver: 'Driver', admin: 'Our team', system: 'Automatically' };
const STAGE: Record<string, string> = { before_driver: 'Before a driver was chosen', before_pickup: 'After choosing a driver, before pickup', during_trip: 'During the trip' };

function Service({ d, long }: { d: ServiceReport; long: string }) {
  const f = d.funnel;
  if (!f.requested) return <NoTrips long={long} />;
  const steps = [
    { label: 'Requested a ride', n: f.requested },
    { label: 'Got at least one offer', n: f.got_offer },
    { label: 'Chose a driver', n: f.driver_chosen },
    { label: 'Trip completed', n: f.completed },
  ];
  const waits: { label: string; hint: string; m: Minutes }[] = [
    { label: 'Request to first offer', hint: 'How long until the first driver made an offer', m: d.waits.to_first_offer },
    { label: 'Request to driver chosen', hint: 'How long until she chose a driver', m: d.waits.to_driver_chosen },
    { label: 'Driver chosen to trip start', hint: 'The driver getting to her and the trip starting', m: d.waits.pickup },
    { label: 'Trip length', hint: 'From the start to the end of the trip', m: d.waits.trip },
  ];
  const cancelled = d.cancellations.reduce((a, c) => a + c.trips, 0);
  const trend = d.trend.map((b) => ({
    label: d.unit === 'day' ? dayLabel(b.at) : `w/c ${dayLabel(b.at)}`,
    long: d.unit === 'day' ? fullDate(b.at) : `Week starting ${fullDate(b.at)}`,
    values: { completed: b.completed, other: b.requests - b.completed },
  }));
  return (
    <>
      <Card title="From request to trip" sub={f.still_open ? `${num(f.still_open)} of these requests are still waiting or under way.` : undefined}>
        <table className="adm-dtable adm-bars">
          <thead><tr><th scope="col">Step</th><th scope="col" style={{ width: '45%' }}><span style={{ position: 'absolute', left: -9999 }}>Share</span></th>
            <th scope="col" className="adm-num">Requests</th><th scope="col" className="adm-num">Of all requests</th></tr></thead>
          <tbody>
            {steps.map((s) => (
              <tr key={s.label} style={{ cursor: 'default' }}>
                <td>{s.label}</td>
                <td><div className="adm-bar-track"><div className="adm-bar-fill" style={{ width: `${(s.n / f.requested) * 100}%` }} /></div></td>
                <td className="adm-num">{num(s.n)}</td>
                <td className="adm-num">{pct(s.n, f.requested)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Card title={d.unit === 'day' ? 'Requests per day' : 'Requests per week'}>
        <BarChart title={`Ride requests per ${d.unit} ${long}`} data={trend}
          series={[{ key: 'completed', label: 'Completed', color: t.chartCompleted }, { key: 'other', label: 'Not completed', color: t.chartOpen }]} />
      </Card>
      <div className="adm-two">
        <Card title="Waiting times" style={{ marginBottom: 0 }}
          sub="Typical = half of trips were quicker. Slow = 1 in 10 trips took longer. Booked-ahead trips are left out of the waits.">
          <table className="adm-dtable">
            <thead><tr><th scope="col">Wait</th><th scope="col" className="adm-num">Typical</th><th scope="col" className="adm-num">Slow</th><th scope="col" className="adm-num">Trips</th></tr></thead>
            <tbody>
              {waits.map((w) => (
                <tr key={w.label} style={{ cursor: 'default' }}>
                  <td title={w.hint}>{w.label}</td>
                  <td className="adm-num">{mins(w.m.median)}</td>
                  <td className="adm-num">{mins(w.m.p90)}</td>
                  <td className="adm-num">{num(w.m.trips)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card title="Cancellations" style={{ marginBottom: 0 }} sub={cancelled ? `${num(cancelled)} cancelled, ${pct(cancelled, f.requested)} of requests.` : undefined}>
          {!cancelled ? <p className="adm-cardsub">No cancelled requests {long}.</p> : (
            <table className="adm-dtable">
              <thead><tr><th scope="col">Cancelled by</th><th scope="col">When</th><th scope="col" className="adm-num">Requests</th></tr></thead>
              <tbody>
                {d.cancellations.map((c) => (
                  <tr key={`${c.by}-${c.stage}`} style={{ cursor: 'default' }}>
                    <td>{WHO[c.by] ?? c.by}</td><td>{STAGE[c.stage] ?? c.stage}</td><td className="adm-num">{num(c.trips)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
    </>
  );
}

// ---------- Pricing ----------
function Pricing({ d, long }: { d: PricingReport; long: string }) {
  const v = d.vs_recommended;
  const o = d.offers;
  if (!o.requests) return <NoTrips long={long} />;
  const split = [
    { key: 'below', label: 'Below recommended', n: v.below, color: t.chartBlue },
    { key: 'at', label: 'At recommended (within 2%)', n: v.at, color: t.chartOpen },
    { key: 'above', label: 'Above recommended', n: v.above, color: t.chartCancelled },
  ];
  const diff = v.median_diff_pct;
  const perRequest = (['0', '1', '2', '3', '4+'] as const).map((k) => ({
    label: k, long: `${k === '1' ? '1 offer' : `${k} offers`}`, values: { n: o.per_request[k] },
  }));
  return (
    <>
      <div className="adm-kpis">
        <StatCard label="Typical agreed fare" value={money(v.median_fare)} sub={v.trips ? `on ${num(v.trips)} trips with a price` : 'no agreed fares yet'}
          hint="The middle agreed fare: half of trips cost less, half more" />
        <StatCard label="Typical recommended fare" value={money(v.median_recommended)} sub="what the app suggested" />
        <StatCard label="Agreed vs recommended" value={diff == null ? '–' : `${diff > 0 ? '+' : ''}${num(diff)}%`} sub="typical difference"
          hint="The middle of (agreed fare ÷ recommended fare − 1)" />
        <StatCard label="Requests with a counter-offer" value={pct(o.with_counter, o.requests)} sub={`${num(o.counters)} counter-offers in total`}
          hint="Requests where at least one driver offered a different price" />
      </div>
      <div className="adm-two">
        <Card title="Agreed fare against the recommended fare" style={{ marginBottom: 0 }}>
          {!v.trips ? <p className="adm-cardsub">No trip had an agreed fare {long}.</p> : (
            <>
              <div className="adm-split" role="img" aria-label={split.map((s) => `${s.label}: ${s.n}`).join(', ')}>
                {split.filter((s) => s.n > 0).map((s) => <span key={s.key} style={{ flex: s.n, background: s.color }} />)}
              </div>
              <table className="adm-dtable">
                <tbody>
                  {split.map((s) => (
                    <tr key={s.key} style={{ cursor: 'default' }}>
                      <td><i className="adm-swatch" style={{ background: s.color, marginRight: 8 }} />{s.label}</td>
                      <td className="adm-num">{num(s.n)}</td><td className="adm-num">{pct(s.n, v.trips)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </Card>
        <Card title="Driver offers per request" style={{ marginBottom: 0 }}
          sub={`${num(o.offers)} offers on ${num(o.requests)} requests. ${num(o.rider_raised)} riders raised their offer.`}>
          <BarChart title={`Requests by number of driver offers ${long}`} data={perRequest} height={180}
            series={[{ key: 'n', label: 'Requests', color: t.chartCompleted }]} />
        </Card>
      </div>
      <Card title="Trip value and commission owed by pickup area"
        sub="Riders pay drivers directly, so this is the value of completed trips and the commission drivers owe. The platform has not collected it.">
        {!d.money_allowed || !d.money ? (
          <Locked>Shown to Owner and Finance only. The database does not send these figures to your role.</Locked>
        ) : !d.money.trips ? <p className="adm-cardsub">No completed trips {long}.</p> : (
          <table className="adm-dtable">
            <thead><tr><th scope="col">Pickup area</th><th scope="col" className="adm-num">Trips</th><th scope="col" className="adm-num">Trip value</th><th scope="col" className="adm-num">Commission owed</th></tr></thead>
            <tbody>
              {d.money.by_area.map((a) => (
                <tr key={a.name} style={{ cursor: 'default' }}>
                  <td>{a.other ? 'Other (small groups)' : a.name}</td><td className="adm-num">{num(a.trips)}</td>
                  <td className="adm-num">{money(a.trip_value)}</td><td className="adm-num">{money(a.commission_owed)}</td>
                </tr>
              ))}
              <tr style={{ cursor: 'default', fontWeight: 600 }}>
                <td>Total</td><td className="adm-num">{num(d.money.trips)}</td>
                <td className="adm-num">{money(d.money.trip_value)}</td><td className="adm-num">{money(d.money.commission_owed)}</td>
              </tr>
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}

// ---------- People ----------
function People({ d, long }: { d: PeopleReport; long: string }) {
  const r = d.riders;
  const dr = d.drivers;
  const signups = d.weekly.map((w) => ({ label: dayLabel(w.week), long: `Week starting ${fullDate(w.week)}`, values: { riders: w.riders, drivers: w.drivers } }));
  const anySignups = d.weekly.some((w) => w.riders || w.drivers || w.approved);
  const stars = (x: { count: number; average: number | null; low: number }) =>
    x.count ? `${num(x.average)} ★ from ${num(x.count)} ratings, ${num(x.low)} of 1 or 2 stars` : `No ratings ${long}`;
  return (
    <>
      <div className="adm-kpis">
        <StatCard label="Active drivers" value={num(dr.active)} sub={`${num(dr.approved_now)} approved drivers today`}
          hint="Drivers who completed at least one trip requested in the period" />
        <StatCard label="Trips per active driver" value={dr.trips_per_active == null ? '–' : num(dr.trips_per_active)} sub={dr.median_trips == null ? 'no trips' : `typical driver: ${num(dr.median_trips)}`} />
        <StatCard label="Riders who rode" value={num(r.rode)} sub={`${num(r.requested)} asked for a ride`} hint="Riders with at least one completed trip" />
        <StatCard label="Came back" value={num(r.repeat)} sub={r.rode ? `${pct(r.repeat, r.rode)} of riders rode twice or more` : 'no riders yet'}
          hint="Riders with two or more completed trips in the period" />
      </div>
      <Card title="New sign-ups per week" sub="Weeks start on Monday.">
        {!anySignups ? <p className="adm-cardsub">Nobody signed up {long}.</p> : (
          <>
            <BarChart title={`New riders and driver applications per week ${long}`} data={signups}
              series={[{ key: 'riders', label: 'New riders', color: t.chartCompleted }, { key: 'drivers', label: 'Driver applications', color: t.chartBlue }]} />
            <p className="adm-cardsub" style={{ marginTop: 8 }}>
              Drivers approved in this period: {num(d.weekly.reduce((a, w) => a + w.approved, 0))}.
            </p>
          </>
        )}
      </Card>
      <div className="adm-two">
        <Card title="Ratings" style={{ marginBottom: 0 }} sub="Ratings given in the period.">
          <table className="adm-dtable">
            <tbody>
              <tr style={{ cursor: 'default' }}><td>Drivers, rated by riders</td><td>{stars(d.ratings.drivers)}</td></tr>
              <tr style={{ cursor: 'default' }}><td>Riders, rated by drivers</td><td>{stars(d.ratings.riders)}</td></tr>
            </tbody>
          </table>
        </Card>
        <Card title="Safety" style={{ marginBottom: 0 }} sub="SOS alerts and reports made in the period.">
          {!d.safety_allowed || !d.safety ? (
            <Locked>Shown to roles with Safety access only. The database does not send these figures to your role.</Locked>
          ) : (
            <table className="adm-dtable">
              <tbody>
                <tr style={{ cursor: 'default' }}><td>SOS alerts</td><td className="adm-num">{num(d.safety.sos)}</td></tr>
                <tr style={{ cursor: 'default' }}><td>Reports</td><td className="adm-num">{num(d.safety.reports)}</td></tr>
                <tr style={{ cursor: 'default' }}><td>Per 1,000 completed trips</td>
                  <td className="adm-num">{d.safety.per_1000_trips == null ? 'no completed trips' : num(d.safety.per_1000_trips)}</td></tr>
              </tbody>
            </table>
          )}
        </Card>
      </div>
    </>
  );
}

// ---------- CSV ----------
type Cell = string | number | null | undefined;

/** One spreadsheet per section: a "Table" column, then the label and its numbers. */
function csvRows(view: AnalyticsReport, data: AnalyticsData[AnalyticsReport]): Cell[][] {
  const rows: Cell[][] = [];
  const add = (table: string, label: Cell, ...v: Cell[]) => rows.push([table, label, ...v]);
  if (view === 'demand') {
    const d = data as DemandReport;
    rows.push(['Table', 'Item', 'Requests', 'Completed']);
    add('Totals', 'Requests', d.totals.requests); add('Totals', 'Completed', d.totals.completed);
    add('Totals', 'Cancelled', d.totals.cancelled); add('Totals', 'Booked ahead', d.totals.scheduled);
    const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    d.grid.forEach((c) => add('Weekday and hour', `${days[c.day - 1]} ${String(c.hour).padStart(2, '0')}:00`, c.requests, c.completed));
    const place = (table: string, list: PlaceRow[]) => list.forEach((p) => add(table, p.other ? 'Other (small groups)' : p.name, p.requests, p.completed));
    place('Pickup areas', d.pickup_areas); place('Drop-off areas', d.dropoff_areas); place('Routes', d.routes);
  } else if (view === 'service') {
    const d = data as ServiceReport;
    rows.push(['Table', 'Item', 'Value', 'Value 2', 'Value 3']);
    add('Funnel', 'Requested', d.funnel.requested); add('Funnel', 'Got an offer', d.funnel.got_offer);
    add('Funnel', 'Chose a driver', d.funnel.driver_chosen); add('Funnel', 'Completed', d.funnel.completed);
    add('Funnel', 'Still waiting or under way', d.funnel.still_open);
    const w = d.waits;
    ([['Request to first offer', w.to_first_offer], ['Request to driver chosen', w.to_driver_chosen], ['Driver chosen to trip start', w.pickup], ['Trip length', w.trip]] as const)
      .forEach(([l, m]) => add('Wait in minutes (typical, slow, trips)', l, m.median, m.p90, m.trips));
    d.cancellations.forEach((c) => add('Cancellations', `${WHO[c.by] ?? c.by}: ${STAGE[c.stage] ?? c.stage}`, c.trips));
    d.trend.forEach((b) => add(d.unit === 'day' ? 'Per day (requests, completed)' : 'Per week (requests, completed)',
      new Date(b.at).toLocaleDateString('en-CA', { timeZone: TZ }), b.requests, b.completed));
  } else if (view === 'pricing') {
    const d = data as PricingReport;
    rows.push(['Table', 'Item', 'Value', 'Value 2', 'Value 3']);
    const v = d.vs_recommended;
    add('Agreed vs recommended', 'Trips with an agreed fare', v.trips); add('Agreed vs recommended', 'Below', v.below);
    add('Agreed vs recommended', 'At (within 2%)', v.at); add('Agreed vs recommended', 'Above', v.above);
    add('Agreed vs recommended', 'Typical agreed fare (N$)', v.median_fare); add('Agreed vs recommended', 'Typical recommended fare (N$)', v.median_recommended);
    add('Agreed vs recommended', 'Typical difference (%)', v.median_diff_pct);
    add('Offers', 'Requests', d.offers.requests); add('Offers', 'Driver offers', d.offers.offers);
    (['0', '1', '2', '3', '4+'] as const).forEach((k) => add('Offers', `Requests with ${k} offers`, d.offers.per_request[k]));
    add('Offers', 'Requests with a counter-offer', d.offers.with_counter); add('Offers', 'Counter-offers', d.offers.counters);
    add('Offers', 'Riders who raised their offer', d.offers.rider_raised);
    if (d.money) {
      d.money.by_area.forEach((a) => add('Trip value by pickup area (trips, trip value N$, commission owed N$)', a.other ? 'Other (small groups)' : a.name, a.trips, a.trip_value, a.commission_owed));
      add('Trip value by pickup area (trips, trip value N$, commission owed N$)', 'Total', d.money.trips, d.money.trip_value, d.money.commission_owed);
    }
  } else {
    const d = data as PeopleReport;
    rows.push(['Table', 'Item', 'Value', 'Value 2', 'Value 3']);
    d.weekly.forEach((w) => add('Sign-ups per week (riders, driver applications, drivers approved)', new Date(w.week).toLocaleDateString('en-CA', { timeZone: TZ }), w.riders, w.drivers, w.approved));
    add('Drivers', 'Active drivers', d.drivers.active); add('Drivers', 'Approved drivers today', d.drivers.approved_now);
    add('Drivers', 'Trips per active driver', d.drivers.trips_per_active); add('Drivers', 'Typical trips per driver', d.drivers.median_trips);
    add('Riders', 'Asked for a ride', d.riders.requested); add('Riders', 'Rode', d.riders.rode); add('Riders', 'Rode twice or more', d.riders.repeat);
    add('Ratings (count, average, 1-2 stars)', 'Drivers', d.ratings.drivers.count, d.ratings.drivers.average, d.ratings.drivers.low);
    add('Ratings (count, average, 1-2 stars)', 'Riders', d.ratings.riders.count, d.ratings.riders.average, d.ratings.riders.low);
    if (d.safety) {
      add('Safety', 'SOS alerts', d.safety.sos); add('Safety', 'Reports', d.safety.reports);
      add('Safety', 'Completed trips', d.safety.completed_trips); add('Safety', 'Per 1,000 completed trips', d.safety.per_1000_trips);
    }
  }
  return rows;
}

/** Builds the spreadsheet in the browser. Text that starts with = + - @ gets a leading ' so spreadsheet apps never run it as a formula. */
function saveCsv(filename: string, rows: Cell[][]) {
  const cell = (v: Cell) => {
    let s = v == null ? '' : String(v);
    if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const blob = new Blob(['\ufeff' + rows.map((l) => l.map(cell).join(',')).join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
