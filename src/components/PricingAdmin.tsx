// Admin pricing dashboard: edit every price and rule, see sample fares before saving,
// see the live market adjustment, and the change history. Changes apply immediately to new
// quotes (no app update needed) because the server reads pricing_config on every quote.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { showDialog } from '../lib/dialog';
import { money } from '../lib/fares';
import { errorText, supabase } from '../lib/supabase';
import {
  adjustments,
  calculateFare,
  DEFAULT_PRICING,
  driverEarnings,
  tripDurationMin,
  validatePricingConfig,
  type PeakWindow,
  type PricingConfig,
} from '../pricing/engine';
import { normalize, usePricingConfig } from '../pricing/useQuote';
import { Button, Card, Choice, colors, Field, Note, Row, s } from './ui';

type NumKey = { [K in keyof PricingConfig]: PricingConfig[K] extends number ? K : never }[keyof PricingConfig];
type FieldDef = { key: NumKey; label: string; hint?: string };

const GROUPS: { title: string; note?: string; fields: FieldDef[] }[] = [
  {
    title: 'Fare formula',
    note: 'Fare = base + km × per km + minutes × per minute, then adjustments.',
    fields: [
      { key: 'base_fare', label: 'Base fare (N$)' },
      { key: 'per_km', label: 'Price per km (N$)' },
      { key: 'per_min', label: 'Price per minute (N$)' },
      { key: 'round_to', label: 'Round fares up to (N$)' },
    ],
  },
  {
    title: 'Minimum fare',
    note: 'The lowest price allowed: the short-trip minimum or the cost floor, whichever is higher. Riders never see the cost floor.',
    fields: [
      { key: 'min_fare', label: 'Short-trip minimum (N$)' },
      { key: 'min_base', label: 'Cost floor: fixed part (N$)' },
      { key: 'min_per_km', label: 'Cost floor per km (N$)' },
      { key: 'min_per_min', label: 'Cost floor per minute (N$)' },
    ],
  },
  {
    title: 'Time of day',
    note: 'Only the highest of peak, night and weekend applies.',
    fields: [
      { key: 'peak_multiplier', label: 'Peak hours multiplier', hint: '1.2 = +20%' },
      { key: 'night_multiplier', label: 'Night multiplier' },
      { key: 'weekend_multiplier', label: 'Weekend multiplier' },
    ],
  },
  {
    title: 'Demand and drivers',
    fields: [
      { key: 'demand_step', label: 'Extra per request above 1 per driver', hint: '0.1 = +10% for each extra request per online driver' },
      { key: 'demand_cap', label: 'Highest demand multiplier' },
      { key: 'low_demand_ratio', label: 'Low demand below (requests per driver)' },
      { key: 'low_demand_multiplier', label: 'Low demand multiplier', hint: '0.95 = −5%' },
      { key: 'low_supply_drivers', label: 'Few drivers: fewer than' },
      { key: 'low_supply_multiplier', label: 'Few drivers multiplier' },
    ],
  },
  {
    title: 'Traffic',
    note: 'Traffic makes trips longer, so the per-minute part grows. Set the level above when roads are busy.',
    fields: [
      { key: 'traffic_moderate', label: 'Moderate traffic: time ×' },
      { key: 'traffic_heavy', label: 'Heavy traffic: time ×' },
    ],
  },
  {
    title: 'Caps on adjustments',
    fields: [
      { key: 'min_multiplier', label: 'Lowest total multiplier', hint: 'e.g. 0.9' },
      { key: 'max_multiplier', label: 'Highest total multiplier', hint: 'e.g. 1.5' },
    ],
  },
  {
    title: 'Commission and negotiation',
    fields: [
      { key: 'commission_pct', label: 'Platform commission (%)' },
      { key: 'max_offer_multiplier', label: 'Highest rider offer (× recommended)' },
      { key: 'max_counter_multiplier', label: 'Highest driver counter (× recommended)' },
      { key: 'max_counters_per_driver', label: 'Counter-offers per driver per ride' },
      { key: 'max_offer_changes', label: 'Offer changes per ride (rider)' },
      { key: 'quote_valid_minutes', label: 'Price valid for (minutes)' },
    ],
  },
  {
    title: 'Trip estimates',
    fields: [
      { key: 'road_factor', label: 'Road distance ÷ straight line', hint: '1.3 means roads are 30% longer' },
      { key: 'avg_speed_kmh', label: 'Average city speed (km/h)' },
    ],
  },
];

const SAMPLE_KM = [2, 5, 10, 20];
const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function windowsText(ws: PeakWindow[]) {
  return ws.map((w) => `${w.start}-${w.end}`).join(', ');
}
function parseWindows(text: string, days: number[]): PeakWindow[] {
  return text
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => {
      const [start, end] = x.split('-').map((y) => y.trim());
      return { days, start: start ?? '', end: end ?? '' };
    });
}

type Draft = Record<string, string>;
function toDraft(c: PricingConfig): Draft {
  const d: Draft = {};
  for (const g of GROUPS) for (const f of g.fields) d[f.key] = String(c[f.key]);
  d.night_start = c.night_start;
  d.night_end = c.night_end;
  d.peak = windowsText(c.peak_windows);
  d.traffic_level = c.traffic_level;
  return d;
}
function fromDraft(base: PricingConfig, d: Draft): PricingConfig {
  const out: PricingConfig = { ...base };
  for (const g of GROUPS) for (const f of g.fields) (out as Record<string, unknown>)[f.key] = d[f.key] === '' ? NaN : Number(d[f.key]);
  out.night_start = d.night_start;
  out.night_end = d.night_end;
  out.peak_windows = parseWindows(d.peak, base.peak_windows[0]?.days ?? [1, 2, 3, 4, 5]);
  out.traffic_level = d.traffic_level as PricingConfig['traffic_level'];
  return out;
}

type HistoryRow = { id: number; version: number; settings: Record<string, unknown>; changed_by: string | null; changed_at: string };

export function PricingAdmin({ openRequests, onlineDrivers }: { openRequests: number; onlineDrivers: number }) {
  const live = usePricingConfig();
  const [draft, setDraft] = useState<Draft>(() => toDraft(live));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<HistoryRow[]>([]);

  // Follow live changes (e.g. another admin) unless she is in the middle of editing.
  useEffect(() => {
    if (!dirty) setDraft(toDraft(live));
  }, [live, dirty]);

  const loadHistory = useCallback(async () => {
    const { data } = await supabase.from('pricing_config_history').select('*').order('version', { ascending: false }).limit(10);
    setHistory((data as HistoryRow[]) ?? []);
  }, []);
  useEffect(() => {
    loadHistory();
  }, [loadHistory, live.version]);

  const cfg = useMemo(() => fromDraft(live, draft), [live, draft]);
  const problems = validatePricingConfig(cfg);
  const now = { at: new Date(), openRequests, onlineDrivers };
  const marketNow = problems.length ? null : adjustments(cfg, now);
  const normal = { at: new Date('2026-01-14T10:00:00Z'), openRequests: 2, onlineDrivers: 5 }; // weekday midday, steady market
  const peak = { at: new Date('2026-01-14T05:30:00Z'), openRequests: 8, onlineDrivers: 4 }; // weekday 07:30, busy

  const set = (k: string, v: string) => {
    setDraft({ ...draft, [k]: v });
    setDirty(true);
  };

  async function save() {
    if (problems.length) return showDialog('Check the settings', problems.join('\n'));
    const patch: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(cfg)) if (JSON.stringify(v) !== JSON.stringify((live as Record<string, unknown>)[k])) patch[k] = v;
    delete patch.version;
    if (!Object.keys(patch).length) return setDirty(false);
    setBusy(true);
    const { error } = await supabase.from('pricing_config').update(patch).eq('id', 1);
    setBusy(false);
    if (error) return showDialog('Could not save prices', errorText(error));
    setDirty(false);
    showDialog('Prices saved', 'New prices apply to the next price check. Rides already booked keep their price.');
  }

  return (
    <>
      <Card title={`Live prices · version ${live.version}`}>
        <Text style={s.hint}>
          Changes apply to new price checks straight away. Booked rides keep the price they were booked with.
        </Text>
        {marketNow && (
          <Row
            label="Right now"
            value={`×${marketNow.multiplier.toFixed(2)}${marketNow.list.length ? ` (${marketNow.list.map((a) => a.reason).join(', ')})` : ' (normal)'}`}
          />
        )}
        <Row label="Open requests / online drivers" value={`${openRequests} / ${onlineDrivers}`} />
        <Text style={s.label}>Traffic now</Text>
        <Choice
          options={[
            { value: 'none', label: 'Normal' },
            { value: 'moderate', label: 'Moderate' },
            { value: 'heavy', label: 'Heavy' },
          ]}
          value={draft.traffic_level}
          onChange={(v) => set('traffic_level', v)}
        />
      </Card>

      <Card title="Sample fares with these settings">
        <View style={{ flexDirection: 'row', borderBottomWidth: 1, borderColor: colors.line, paddingBottom: 4 }}>
          {['Trip', 'Price', 'Lowest', 'Peak', 'Driver gets'].map((h) => (
            <Text key={h} style={[s.hint, { flex: 1, marginTop: 0 }]}>{h}</Text>
          ))}
        </View>
        {problems.length === 0 &&
          SAMPLE_KM.map((km) => {
            const mins = tripDurationMin(cfg, km);
            const q = calculateFare(cfg, km, mins, normal);
            const p = calculateFare(cfg, km, mins, peak);
            return (
              <View key={km} style={{ flexDirection: 'row', paddingVertical: 4 }}>
                <Text style={{ flex: 1, color: colors.ink }}>{km} km</Text>
                <Text style={{ flex: 1, color: colors.ink, fontWeight: '600' }}>{money(q.recommended)}</Text>
                <Text style={{ flex: 1, color: colors.ink }}>{money(q.minimum)}</Text>
                <Text style={{ flex: 1, color: colors.ink }}>{money(p.recommended)}</Text>
                <Text style={{ flex: 1, color: colors.ink }}>{money(driverEarnings(cfg, q.recommended))}</Text>
              </View>
            );
          })}
        <Text style={s.hint}>Price: recommended fare on a weekday at midday. Peak: weekday 07:30 with 2 requests per driver. Driver gets: price after commission.</Text>
      </Card>

      {GROUPS.map((g) => (
        <Card key={g.title} title={g.title}>
          {g.note ? <Text style={[s.hint, { marginTop: 0, marginBottom: 8 }]}>{g.note}</Text> : null}
          {g.fields.map((f) => (
            <Field key={f.key} label={f.label} hint={f.hint} value={draft[f.key]} onChangeText={(v) => set(f.key, v.replace(',', '.'))} keyboardType="decimal-pad" />
          ))}
          {g.title === 'Time of day' && (
            <>
              <Field
                label={`Peak hours (${(cfg.peak_windows[0]?.days ?? []).map((d) => DAY[d]).join(', ')})`}
                hint="Windhoek time, e.g. 06:30-08:30, 16:30-18:30"
                value={draft.peak}
                onChangeText={(v) => set('peak', v)}
              />
              <Field label="Night starts" value={draft.night_start} onChangeText={(v) => set('night_start', v)} />
              <Field label="Night ends" value={draft.night_end} onChangeText={(v) => set('night_end', v)} />
            </>
          )}
        </Card>
      ))}

      {problems.length > 0 && <Note tone="error">{problems.join('. ')}</Note>}
      <Button title="Save prices" busy={busy} disabled={!dirty} onPress={save} />
      {dirty && <Button title="Discard changes" kind="secondary" onPress={() => { setDraft(toDraft(live)); setDirty(false); }} />}
      <Button
        title="Fill in the default prices"
        kind="secondary"
        onPress={() => {
          setDraft(toDraft({ ...DEFAULT_PRICING, version: live.version }));
          setDirty(true);
        }}
      />

      <Card title="Change history" style={{ marginTop: 16 }}>
        {history.length === 0 && <Text style={s.hint}>No changes yet.</Text>}
        {history.map((h, i) => {
          const prev = history[i + 1]?.settings;
          const cur = normalize(h.settings);
          const before = prev ? normalize(prev) : null;
          const changed = before
            ? (Object.keys(cur) as (keyof PricingConfig)[]).filter(
                (k) => !['version'].includes(k) && JSON.stringify(cur[k]) !== JSON.stringify(before[k]),
              )
            : [];
          return (
            <View key={h.id} style={{ paddingVertical: 6, borderTopWidth: i ? 1 : 0, borderColor: colors.line }}>
              <Text style={{ color: colors.ink, fontWeight: '600' }}>
                Version {h.version} · {new Date(h.changed_at).toLocaleString()}
              </Text>
              <Text style={s.hint}>
                {before
                  ? changed.length
                    ? changed.map((k) => `${k}: ${fmt(before[k])} → ${fmt(cur[k])}`).join('; ')
                    : 'No price changes'
                  : 'Starting prices'}
              </Text>
            </View>
          );
        })}
      </Card>
    </>
  );
}

const fmt = (v: unknown) => (Array.isArray(v) ? windowsText(v as PeakWindow[]) : String(v));
