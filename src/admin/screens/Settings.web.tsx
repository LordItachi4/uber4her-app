// System Settings (Task A9): prices, commission and negotiation rules, from 019_admin_settings.sql.
// The page checks values as you type so mistakes show early, but the database checks everything again
// (role per field, reason, version, every value) in admin_update_pricing. Nothing here writes to the table directly.
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { DEMO, supabase } from '../../lib/supabase';
import { adjustments, calculateFare, driverEarnings, tripDurationMin, type PeakWindow, type PricingConfig } from '../../pricing/engine';
import { useAdmin } from '../AdminLayout.web';
import { pricingHistory, restorePricing, settings, updatePricing, type FieldChange, type PricingVersion, type SettingsData } from '../api';
import { dateTime, money, timeAgo } from '../format';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { ConfirmDialog } from '../ui/ConfirmDialog.web';
import { Pagination, Tabs } from '../ui/ListControls.web';
import { Badge } from '../ui/StatusBadge.web';
import { EmptyState, ErrorState, PageHeader, Skeleton } from '../ui/States.web';

type Perm = 'pricing' | 'commission';
type NumField = { key: keyof PricingConfig; label: string; unit?: string; hint?: string; lo: number; hi: number; whole?: boolean; perm?: Perm };
// Limits mirror pricing_problems() in 019_admin_settings.sql (the database has the final say).
const GROUPS: { title: string; note: string; fields: NumField[]; times?: boolean }[] = [
  { title: 'Fare formula', note: 'Price = base fare + distance × price per km + time × price per minute, then the time-of-day and demand adjustments, rounded up.',
    fields: [
      { key: 'base_fare', label: 'Base fare', unit: 'N$', lo: 0, hi: 500 },
      { key: 'per_km', label: 'Price per km', unit: 'N$', lo: 0, hi: 100 },
      { key: 'per_min', label: 'Price per minute', unit: 'N$', lo: 0, hi: 50 },
      { key: 'round_to', label: 'Round fares up to', unit: 'N$', hint: '5 means N$43 becomes N$45', lo: 1, hi: 50 },
    ] },
  { title: 'Minimum fare', note: 'No fare goes below the higher of the short-trip minimum and the cost floor. Riders cannot offer less.',
    fields: [
      { key: 'min_fare', label: 'Short-trip minimum', unit: 'N$', hint: 'At least N$15', lo: 15, hi: 500 },
      { key: 'min_base', label: 'Cost floor: fixed part', unit: 'N$', lo: 0, hi: 500 },
      { key: 'min_per_km', label: 'Cost floor per km', unit: 'N$', lo: 0, hi: 100 },
      { key: 'min_per_min', label: 'Cost floor per minute', unit: 'N$', lo: 0, hi: 50 },
    ] },
  { title: 'Time of day', note: 'Windhoek time. Peak hours apply on weekdays; night and weekend apply outside them.', times: true,
    fields: [
      { key: 'peak_multiplier', label: 'Peak hours multiplier', unit: '×', hint: '1.2 = 20% more', lo: 1, hi: 3 },
      { key: 'night_multiplier', label: 'Night multiplier', unit: '×', lo: 1, hi: 3 },
      { key: 'weekend_multiplier', label: 'Weekend multiplier', unit: '×', lo: 1, hi: 3 },
    ] },
  { title: 'Demand and drivers', note: 'Prices rise a little when there are more requests than online drivers, and fall a little when it is quiet.',
    fields: [
      { key: 'demand_step', label: 'Extra per request above 1 per driver', unit: '×', hint: '0.1 = 10% more for each extra request per driver', lo: 0, hi: 1 },
      { key: 'demand_cap', label: 'Highest demand multiplier', unit: '×', lo: 1, hi: 3 },
      { key: 'low_demand_ratio', label: 'Quiet below (requests per driver)', lo: 0, hi: 10 },
      { key: 'low_demand_multiplier', label: 'Quiet multiplier', unit: '×', hint: '0.95 = 5% less', lo: 0.5, hi: 1 },
      { key: 'low_supply_drivers', label: 'Few drivers: fewer than', hint: 'Number of online drivers', lo: 0, hi: 100, whole: true },
      { key: 'low_supply_multiplier', label: 'Few drivers multiplier', unit: '×', lo: 1, hi: 3 },
    ] },
  { title: 'Traffic', note: 'Traffic makes the estimated trip time longer. Choose the level at the top of the page.',
    fields: [
      { key: 'traffic_moderate', label: 'Moderate traffic: time ×', unit: '×', lo: 1, hi: 3 },
      { key: 'traffic_heavy', label: 'Heavy traffic: time ×', unit: '×', lo: 1, hi: 3 },
    ] },
  { title: 'Caps on adjustments', note: 'All adjustments together never go below the lowest or above the highest multiplier.',
    fields: [
      { key: 'min_multiplier', label: 'Lowest total multiplier', unit: '×', lo: 0.5, hi: 1 },
      { key: 'max_multiplier', label: 'Highest total multiplier', unit: '×', lo: 1, hi: 3 },
    ] },
  { title: 'Commission and negotiation', note: 'The commission applies to rides agreed after you save. Rides already agreed keep theirs.',
    fields: [
      { key: 'commission_pct', label: 'Platform commission', unit: '%', hint: 'Finance and Owner only', lo: 0, hi: 50, perm: 'commission' },
      { key: 'max_offer_multiplier', label: 'Highest rider offer', unit: '× recommended', lo: 1, hi: 5 },
      { key: 'max_counter_multiplier', label: 'Highest driver counter-offer', unit: '× recommended', lo: 1, hi: 5 },
      { key: 'max_counters_per_driver', label: 'Counter-offers per driver per ride', lo: 1, hi: 20, whole: true },
      { key: 'max_offer_changes', label: 'Offer changes per ride (rider)', lo: 0, hi: 20, whole: true },
      { key: 'quote_valid_minutes', label: 'Price valid for', unit: 'minutes', lo: 1, hi: 120, whole: true },
    ] },
  { title: 'Trip estimates', note: 'Used to estimate road distance and driving time from the map.',
    fields: [
      { key: 'road_factor', label: 'Road distance ÷ straight line', hint: '1.3 means roads are 30% longer', lo: 1, hi: 3 },
      { key: 'avg_speed_kmh', label: 'Average city speed', unit: 'km/h', lo: 5, hi: 120 },
    ] },
];
const FIELDS = GROUPS.flatMap((g) => g.fields);
const LABEL: Record<string, string> = {
  ...Object.fromEntries(FIELDS.map((f) => [f.key, f.label])),
  peak_windows: 'Peak hours', night_start: 'Night starts', night_end: 'Night ends', traffic_level: 'Traffic now',
};
const TRAFFIC: { key: PricingConfig['traffic_level']; label: string }[] = [
  { key: 'none', label: 'Normal' }, { key: 'moderate', label: 'Moderate' }, { key: 'heavy', label: 'Heavy' },
];
const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const SAMPLE_KM = [2, 5, 10, 20];

type Draft = Record<string, string>;
const windowsText = (ws: PeakWindow[]) => ws.map((w) => `${w.start}-${w.end}`).join(', ');
const daysText = (days: number[]) => (days.join() === '1,2,3,4,5' ? 'Mon–Fri' : days.map((d) => DAY[d] ?? d).join(', '));
function toDraft(c: PricingConfig): Draft {
  const d: Draft = {};
  for (const f of FIELDS) d[f.key] = String(c[f.key]);
  return { ...d, night_start: c.night_start, night_end: c.night_end, peak: windowsText(c.peak_windows), traffic_level: c.traffic_level };
}
function parseWindows(text: string, days: number[]): PeakWindow[] | null {
  const parts = text.split(',').map((x) => x.trim()).filter(Boolean);
  const out: PeakWindow[] = [];
  for (const p of parts) {
    const [start, end, extra] = p.split('-').map((y) => y.trim());
    if (extra !== undefined || !HHMM.test(start ?? '') || !HHMM.test(end ?? '') || start >= end) return null;
    out.push({ days, start, end });
  }
  return out.length <= 10 ? out : null;
}

/** The draft as settings, plus a problem per field (same rules as the database). */
function readDraft(live: PricingConfig, d: Draft) {
  const cfg: PricingConfig = { ...live };
  const errors: Record<string, string> = {};
  for (const f of FIELDS) {
    const raw = d[f.key].trim().replace(',', '.');
    const v = Number(raw);
    if (raw === '' || !Number.isFinite(v)) errors[f.key] = 'Enter a number';
    else if (v < f.lo || v > f.hi) errors[f.key] = `Between ${f.lo} and ${f.hi}`;
    else if (f.whole && !Number.isInteger(v)) errors[f.key] = 'A whole number';
    (cfg as Record<string, unknown>)[f.key] = v;
  }
  if (!errors.min_multiplier && !errors.max_multiplier && cfg.min_multiplier > cfg.max_multiplier) errors.min_multiplier = 'Cannot be above the highest';
  for (const k of ['night_start', 'night_end'] as const) {
    if (!HHMM.test(d[k])) errors[k] = 'A time like 22:00';
    cfg[k] = d[k];
  }
  if (!errors.night_start && !errors.night_end && d.night_start === d.night_end) errors.night_end = 'Cannot be the same as the start';
  const ws = parseWindows(d.peak, live.peak_windows[0]?.days ?? [1, 2, 3, 4, 5]);
  if (!ws) errors.peak = 'Windows like 06:30-08:30, 16:30-18:30 (start before end)';
  else cfg.peak_windows = ws;
  cfg.traffic_level = d.traffic_level as PricingConfig['traffic_level'];
  return { cfg, errors };
}
function diff(live: PricingConfig, cfg: PricingConfig) {
  const out: Partial<PricingConfig> = {};
  for (const k of [...FIELDS.map((f) => f.key), 'night_start', 'night_end', 'peak_windows', 'traffic_level'] as (keyof PricingConfig)[]) {
    if (JSON.stringify(cfg[k]) !== JSON.stringify(live[k])) (out as Record<string, unknown>)[k] = cfg[k];
  }
  return out;
}
function show(k: string, v: unknown): string {
  if (v == null) return '–';
  if (k === 'peak_windows' && Array.isArray(v)) return (v as PeakWindow[]).length ? `${daysText((v as PeakWindow[])[0].days)} ${windowsText(v as PeakWindow[])}` : 'none';
  if (k === 'traffic_level') return TRAFFIC.find((x) => x.key === v)?.label ?? String(v);
  const f = FIELDS.find((x) => x.key === k);
  if (f?.unit === 'N$') return money(Number(v));
  if (f?.unit === '%') return `${v}%`;
  return f?.unit ? `${v} ${f.unit}` : String(v);
}
function ChangeList({ changes, empty = 'No changes' }: { changes: Record<string, FieldChange>; empty?: string }) {
  const keys = Object.keys(changes);
  if (!keys.length) return <span className="adm-field-hint">{empty}</span>;
  return (
    <ul className="adm-changes">
      {keys.map((k) => (
        <li key={k}><b>{LABEL[k] ?? k}</b><span className="adm-old">{show(k, changes[k].from)}</span><span aria-label="to">→</span><span>{show(k, changes[k].to)}</span></li>
      ))}
    </ul>
  );
}

export default function Settings() {
  const { can } = useAdmin();
  const allowed = can('settings.pricing') || can('settings.commission');
  const params = useLocalSearchParams<{ view?: string; page?: string }>();
  const view = params.view === 'history' ? 'history' : 'prices';
  const page = Math.max(1, Number(params.page) || 1);

  const q = useAdminQuery(settings, [], allowed);
  const [saved, setSaved] = useState<string | null>(null);
  const hist = useAdminQuery(() => pricingHistory(page), [page, q.data?.config.version], allowed && view === 'history');

  // Prices are public to signed-in users, so the page hears about any saved change (another admin) at once.
  useEffect(() => {
    if (!allowed || DEMO) return;
    const ch = supabase.channel('admin-settings')
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'pricing_config' }, () => q.retry())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [allowed]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!allowed) {
    return <div className="adm-card"><EmptyState icon="lock" title="Not available for your role">Ask an owner if you need access to System Settings.</EmptyState></div>;
  }
  const d = q.data;
  return (
    <>
      <PageHeader title="System Settings"
        subtitle={d ? `Prices, commission and negotiation rules. Version ${d.config.version}, saved ${timeAgo(d.config.updated_at)}${d.updated_by_name ? ` by ${d.updated_by_name}` : ''}. ${DEMO ? 'Sample data (not live).' : 'Changes apply to the next price check.'}` : 'Prices, commission and negotiation rules.'} />
      <Tabs label="Settings view" value={view} onChange={(k) => router.setParams({ view: k === 'prices' ? undefined : k, page: undefined } as never)}
        tabs={[{ key: 'prices', label: 'Prices and rules' }, { key: 'history', label: 'History', count: hist.data?.total }]} />
      {q.error && !d ? (
        <div className="adm-card"><ErrorState message={q.error} onRetry={q.retry} /></div>
      ) : !d ? (
        <div className="adm-card" aria-busy="true" aria-label="Loading settings">{[0, 1, 2, 3].map((i) => <div key={i} style={{ padding: '12px 0' }}><Skeleton height={22} /></div>)}</div>
      ) : view === 'history' ? (
        <History data={d} q={hist} onRestored={q.retry} />
      ) : (
        <Editor data={d} onSaved={(msg) => { setSaved(msg); q.retry(); }} saved={saved} clearSaved={() => setSaved(null)} />
      )}
    </>
  );
}

function Editor({ data, onSaved, saved, clearSaved }: { data: SettingsData; onSaved: (msg: string) => void; saved: string | null; clearSaved: () => void }) {
  // The draft starts from one version (base). If someone else saves meanwhile, the database refuses this save,
  // so the page says so instead of quietly mixing the two.
  const [base, setBase] = useState<PricingConfig & { updated_at: string }>(data.config);
  const live = base;
  const [draft, setDraft] = useState<Draft>(() => toDraft(data.config));
  const [confirm, setConfirm] = useState(false);
  const { cfg, errors } = useMemo(() => readDraft(live, draft), [live, draft]);
  const changes = useMemo(() => diff(live, cfg), [live, cfg]);
  const changed = Object.keys(changes);
  const bad = Object.keys(errors).length > 0;
  const stale = data.config.version !== base.version;
  useEffect(() => {
    if (stale && !changed.length) { setBase(data.config); setDraft(toDraft(data.config)); }
  }, [data.config.version]); // eslint-disable-line react-hooks/exhaustive-deps
  const may = (perm: Perm = 'pricing') => data.can_edit[perm];
  const set = (k: string, v: string) => { setDraft({ ...draft, [k]: v }); clearSaved(); };
  const discard = () => { setBase(data.config); setDraft(toDraft(data.config)); };
  const done = saved;

  const now = { at: new Date(), openRequests: data.market.open_requests, onlineDrivers: data.market.online_drivers };
  const market = adjustments(live, now);
  const normal = { at: new Date('2026-01-14T10:00:00Z'), openRequests: 2, onlineDrivers: 5 }; // weekday midday, steady
  const peak = { at: new Date('2026-01-14T05:30:00Z'), openRequests: 8, onlineDrivers: 4 }; // weekday 07:30, busy
  const fare = (c: PricingConfig, km: number, m: typeof normal) => calculateFare(c, km, tripDurationMin(c, km), m);
  const readOnly = !may('pricing') && !may('commission');

  return (
    <>
      {done ? <div className="adm-alert adm-alert-info" role="status">{done}</div> : null}
      {stale && changed.length ? (
        <div className="adm-alert adm-alert-warning" role="alert" style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <span style={{ flex: 1 }}>Someone saved version {data.config.version} while you were editing. Your save would be refused. Discard your changes to see theirs, then make yours again.</span>
          <button className="adm-btn adm-btn-secondary" onClick={discard}>Discard and reload</button>
        </div>
      ) : null}
      {!may('pricing') || !may('commission') ? (
        <div className="adm-alert adm-alert-info" role="note">
          {readOnly ? 'You can see these settings but not change them.'
            : !may('pricing') ? 'Your role can change the commission only. Prices and rules are changed by Operations or an Owner.'
            : 'Your role can change prices and rules, not the commission. The commission is changed by Finance or an Owner.'}
        </div>
      ) : null}

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 16, marginBottom: 24 }}>
        <div className="adm-card">
          <div className="adm-cardhead"><h3>Right now</h3></div>
          <dl className="adm-dl">
            <dt>Price adjustment</dt>
            <dd>×{market.multiplier.toFixed(2)} {market.list.length ? `(${market.list.map((a) => a.reason).join(', ')})` : '(normal)'}</dd>
            <dt>Open requests</dt><dd>{data.market.open_requests} in the last 15 minutes</dd>
            <dt>Online drivers</dt><dd>{data.market.online_drivers}</dd>
            <dt>Traffic now</dt>
            <dd>
              <div className="adm-seg" role="group" aria-label="Traffic now">
                {TRAFFIC.map((x) => (
                  <button key={x.key} aria-pressed={draft.traffic_level === x.key} disabled={!may()} onClick={() => set('traffic_level', x.key)}>{x.label}</button>
                ))}
              </div>
            </dd>
          </dl>
          <p className="adm-field-hint" style={{ marginTop: 12 }}>There is no live traffic feed, so set the level here when traffic is bad. It needs a save like any other change.</p>
        </div>
        <div className="adm-card">
          <div className="adm-cardhead"><h3>Sample fares</h3></div>
          <p className="adm-cardsub">{changed.length && !bad ? 'Live prices, and with your changes.' : 'With the live prices.'} Normal: weekday midday. Peak: weekday 07:30, busy.</p>
          <div style={{ overflowX: 'auto' }}>
          <table className="adm-dtable adm-preview">
            <thead><tr><th scope="col">Trip</th><th scope="col" className="adm-num">Normal</th><th scope="col" className="adm-num">Lowest offer</th><th scope="col" className="adm-num">Peak</th><th scope="col" className="adm-num">Driver gets</th></tr></thead>
            <tbody>
              {SAMPLE_KM.map((km) => {
                const a = fare(live, km, normal);
                const ap = fare(live, km, peak);
                const b = changed.length && !bad ? fare(cfg, km, normal) : null;
                const bp = b ? fare(cfg, km, peak) : null;
                const cell = (x: number, y: number | null) => (y == null || y === x ? money(x) : <><span className="adm-old">{money(x)}</span> <span className="adm-new">{money(y)}</span></>);
                const tone = (x: number, y: number | null) => (y == null || y === x ? 'adm-num' : `adm-num ${y > x ? 'adm-up' : 'adm-down'}`);
                const ea = driverEarnings(live, a.recommended);
                const eb = b ? driverEarnings(cfg, b.recommended) : null;
                return (
                  <tr key={km} style={{ cursor: 'default' }}>
                    <td>{km} km</td>
                    <td className={tone(a.recommended, b?.recommended ?? null)}>{cell(a.recommended, b?.recommended ?? null)}</td>
                    <td className={tone(a.minimum, b?.minimum ?? null)}>{cell(a.minimum, b?.minimum ?? null)}</td>
                    <td className={tone(ap.recommended, bp?.recommended ?? null)}>{cell(ap.recommended, bp?.recommended ?? null)}</td>
                    <td className="adm-num">{cell(ea, eb)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        </div>
      </div>

      {GROUPS.map((g) => (
        <div key={g.title} className="adm-card" style={{ marginBottom: 16 }}>
          <div className="adm-cardhead"><h3>{g.title}</h3></div>
          <p className="adm-cardsub">{g.note}</p>
          <div className="adm-setgrid">
            {g.fields.map((f) => (
              <SetField key={f.key} id={`set-${f.key}`} label={f.label + (f.unit ? ` (${f.unit})` : '')} hint={f.hint} error={errors[f.key]}
                value={draft[f.key]} disabled={!may(f.perm)} changed={f.key in changes} onChange={(v) => set(f.key, v)} inputMode="decimal" />
            ))}
            {g.times ? (
              <>
                <SetField id="set-peak" label={`Peak hours (${daysText(live.peak_windows[0]?.days ?? [1, 2, 3, 4, 5])})`} hint="For example 06:30-08:30, 16:30-18:30"
                  error={errors.peak} value={draft.peak} disabled={!may()} changed={'peak_windows' in changes} onChange={(v) => set('peak', v)} />
                <SetField id="set-night_start" label="Night starts" hint="24-hour time, e.g. 22:00" error={errors.night_start} value={draft.night_start}
                  disabled={!may()} changed={'night_start' in changes} onChange={(v) => set('night_start', v)} />
                <SetField id="set-night_end" label="Night ends" hint="e.g. 05:00" error={errors.night_end} value={draft.night_end}
                  disabled={!may()} changed={'night_end' in changes} onChange={(v) => set('night_end', v)} />
              </>
            ) : null}
          </div>
        </div>
      ))}

      {changed.length ? (
        <div className="adm-savebar" role="region" aria-label="Unsaved changes">
          <span>
            {changed.length === 1 ? '1 unsaved change' : `${changed.length} unsaved changes`}
            {bad ? <> · <span className="adm-problem">fix the marked fields first</span></> : null}
          </span>
          <button className="adm-btn adm-btn-ghost" onClick={discard}>Discard</button>
          <button className="adm-btn adm-btn-primary" disabled={bad} onClick={() => setConfirm(true)}>Review and save</button>
        </div>
      ) : null}

      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} title="Save these settings?" confirmLabel="Save settings"
        message="New price checks use them straight away. Rides already booked keep their price, and agreed rides keep their commission."
        details={<ChangeList changes={Object.fromEntries(changed.map((k) => [k, { from: (live as Record<string, unknown>)[k], to: (changes as Record<string, unknown>)[k] }]))} />}
        reason={{ label: 'Why are you changing them?', minLength: 10, multiline: true, hint: 'For example "Fuel price went up". 10 to 300 characters, kept in the history and the audit log.' }}
        onConfirm={async (why) => {
          if (why.length > 300) throw new Error('Keep the reason under 300 characters.');
          const r = await updatePricing(changes, why, base.version);
          // Start the next edit from what was just saved.
          const next = { ...base, ...changes, version: r.version };
          setBase(next);
          setDraft(toDraft(next));
          onSaved(`Saved as version ${r.version}. New price checks use it now.`);
        }} />
    </>
  );
}

function SetField({ id, label, hint, error, value, disabled, changed, onChange, inputMode }: {
  id: string; label: string; hint?: string; error?: string; value: string; disabled: boolean; changed: boolean;
  onChange: (v: string) => void; inputMode?: 'decimal';
}) {
  return (
    <div className="adm-field">
      <label htmlFor={id}>{label}{changed ? <> <Badge tone="info">Changed</Badge></> : null}</label>
      <input id={id} className="adm-input" value={value} disabled={disabled} inputMode={inputMode} aria-invalid={!!error}
        aria-describedby={`${id}-help`} onChange={(e) => onChange(e.target.value)} />
      <span id={`${id}-help`} className={error ? 'adm-field-error' : 'adm-field-hint'}>{error ?? hint ?? (disabled ? 'Your role cannot change this' : '')}</span>
    </div>
  );
}

function History({ data, q, onRestored }: {
  data: SettingsData; q: ReturnType<typeof useAdminQuery<Awaited<ReturnType<typeof pricingHistory>>>>; onRestored: () => void;
}) {
  const [restoring, setRestoring] = useState<PricingVersion | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const h = q.data;
  const blocked = (v: PricingVersion) => {
    const keys = Object.keys(v.differs_from_live);
    if (v.is_live || !keys.length) return 'This is what is live now';
    if (keys.includes('commission_pct') && !data.can_edit.commission) return 'It has a different commission, which your role cannot change';
    if (keys.some((k) => k !== 'commission_pct') && !data.can_edit.pricing) return 'It has different prices, which your role cannot change';
    return null;
  };
  return (
    <div className="adm-card" style={{ padding: 16 }}>
      {done ? <div className="adm-alert adm-alert-info" role="status">{done}</div> : null}
      {q.error && !h ? (
        <ErrorState message={q.error} onRetry={q.retry} />
      ) : !h ? (
        <div aria-busy="true" aria-label="Loading history">{[0, 1, 2].map((i) => <div key={i} style={{ padding: '14px 0' }}><Skeleton height={20} /></div>)}</div>
      ) : h.rows.length === 0 ? (
        <EmptyState icon="settings" title="No history yet">Every saved change will be listed here.</EmptyState>
      ) : (
        <>
          <div style={{ overflowX: 'auto' }}>
            <table className="adm-dtable">
              <thead><tr><th scope="col">Version</th><th scope="col">Who and why</th><th scope="col">What changed</th><th scope="col" /></tr></thead>
              <tbody>
                {h.rows.map((v) => {
                  const why = blocked(v);
                  return (
                    <tr key={v.version} style={{ cursor: 'default', verticalAlign: 'top' }}>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <b>{v.version}</b> {v.is_live ? <Badge tone="success">Live</Badge> : null}
                        <div className="adm-field-hint" title={dateTime(v.changed_at)}>{dateTime(v.changed_at)}</div>
                      </td>
                      <td style={{ minWidth: 180 }}>
                        <div>{v.changed_by_name ?? (v.version === 1 ? 'Starting prices' : 'Set in the database')}</div>
                        <div className="adm-field-hint">{v.reason ?? (v.version === 1 ? '' : 'No reason recorded (changed before reasons were required)')}</div>
                        {v.restored_from ? <div className="adm-field-hint">Restored version {v.restored_from}</div> : null}
                      </td>
                      <td style={{ minWidth: 260 }}><ChangeList changes={v.changes} empty={v.version === 1 ? 'First recorded version' : 'No changes'} /></td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {v.is_live ? null : (
                          <button className="adm-btn adm-btn-secondary" disabled={!!why} title={why ?? undefined}
                            onClick={() => { setDone(null); setRestoring(v); }}>Restore this version</button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination page={h.page} perPage={h.per_page} total={h.total} noun="versions"
            onPage={(p) => router.setParams({ page: p > 1 ? String(p) : undefined } as never)} />
        </>
      )}
      <ConfirmDialog open={!!restoring} onClose={() => setRestoring(null)} title={restoring ? `Restore version ${restoring.version}?` : ''}
        confirmLabel="Restore" message="This saves a new version with these values. The history keeps every version."
        details={restoring ? <ChangeList changes={restoring.differs_from_live} /> : null}
        reason={{ label: 'Why are you restoring it?', minLength: 10, multiline: true, hint: '10 to 300 characters, kept in the history and the audit log.' }}
        onConfirm={async (why) => {
          if (!restoring) return;
          const r = await restorePricing(restoring.version, why, data.config.version);
          setDone(`Version ${restoring.version} restored as version ${r.version}.`);
          onRestored();
        }} />
    </div>
  );
}
