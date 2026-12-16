// Pricing engine: recommended fare, minimum fare and dynamic adjustments.
// Pure functions with no app or network imports, so the same code runs in the app, the web demo
// and the unit tests. The database has the same formula (supabase/migrations/004_pricing_engine.sql)
// and is the final authority; tests/pricing.test.mjs checks both agree.
//
// All numbers come from a PricingConfig that admins edit in the app (table public.pricing_config).
// Nothing here is a hardcoded price except DEFAULT_PRICING, used only until the server config loads.

// Hard platform floor: no trip price may ever be below N$15, whatever the admin settings,
// adjustments, discounts or promotions. The database enforces the same value
// (supabase/migrations/009_fare_floor.sql). Admins can raise min_fare above it, never below.
export const PLATFORM_MIN_FARE = 15;

// Apply the platform floor to any final price. Use this after every discount or adjustment.
export const applyFareFloor = (n: number) => Math.max(PLATFORM_MIN_FARE, n);

export type PeakWindow = { days: number[]; start: string; end: string }; // days: 0=Sun..6=Sat, times "HH:MM" Windhoek time

export type PricingConfig = {
  version: number;
  currency: string;
  base_fare: number; // N$ added to every trip
  per_km: number; // N$ per road km
  per_min: number; // N$ per minute of estimated driving
  min_fare: number; // N$ flat minimum for short trips
  min_base: number; // cost floor: fixed part
  min_per_km: number; // cost floor: per km
  min_per_min: number; // cost floor: per minute
  round_to: number; // round fares up to this step (N$5)
  road_factor: number; // road distance / straight-line distance
  avg_speed_kmh: number; // city average speed, no traffic
  peak_windows: PeakWindow[];
  peak_multiplier: number; // e.g. 1.2 = +20% during peak windows
  night_start: string; // "22:00"
  night_end: string; // "05:00"
  night_multiplier: number;
  weekend_multiplier: number; // Sat/Sun outside peak/night
  demand_step: number; // + this per extra request per online driver above 1
  demand_cap: number; // max demand multiplier (e.g. 1.3)
  low_demand_ratio: number; // below this requests/driver ratio, apply discount
  low_demand_multiplier: number; // e.g. 0.95
  low_supply_drivers: number; // fewer online drivers than this = low availability
  low_supply_multiplier: number; // e.g. 1.1
  traffic_level: 'none' | 'moderate' | 'heavy'; // set by admin (no free live traffic feed)
  traffic_moderate: number; // duration multiplier
  traffic_heavy: number;
  min_multiplier: number; // overall cap, lowest (e.g. 0.9)
  max_multiplier: number; // overall cap, highest (e.g. 1.5)
  commission_pct: number; // platform commission on agreed fare
  max_offer_multiplier: number; // rider may offer up to recommended × this
  max_counter_multiplier: number; // driver may counter up to recommended × this
  max_counters_per_driver: number;
  max_offer_changes: number;
  quote_valid_minutes: number;
};

export const DEFAULT_PRICING: PricingConfig = {
  version: 0,
  currency: 'N$',
  base_fare: 20,
  per_km: 8,
  per_min: 1.5,
  min_fare: 40,
  min_base: 12,
  min_per_km: 5.5,
  min_per_min: 0.9,
  round_to: 5,
  road_factor: 1.3,
  avg_speed_kmh: 32,
  peak_windows: [
    { days: [1, 2, 3, 4, 5], start: '06:30', end: '08:30' },
    { days: [1, 2, 3, 4, 5], start: '16:30', end: '18:30' },
  ],
  peak_multiplier: 1.2,
  night_start: '22:00',
  night_end: '05:00',
  night_multiplier: 1.15,
  weekend_multiplier: 1.05,
  demand_step: 0.1,
  demand_cap: 1.3,
  low_demand_ratio: 0.3,
  low_demand_multiplier: 0.95,
  low_supply_drivers: 3,
  low_supply_multiplier: 1.1,
  traffic_level: 'none',
  traffic_moderate: 1.25,
  traffic_heavy: 1.5,
  min_multiplier: 0.9,
  max_multiplier: 1.5,
  commission_pct: 10,
  max_offer_multiplier: 3,
  max_counter_multiplier: 2,
  max_counters_per_driver: 3,
  max_offer_changes: 5,
  quote_valid_minutes: 15,
};

export type Market = {
  at: Date; // when the trip is requested
  openRequests: number; // ride requests waiting for a driver right now
  onlineDrivers: number; // approved drivers online right now
};

export type Adjustment = { reason: string; multiplier: number };

export type Quote = {
  distance_km: number;
  duration_min: number;
  base_price: number; // before adjustments, unrounded
  multiplier: number; // after caps
  adjustments: Adjustment[];
  recommended: number;
  minimum: number;
  max_offer: number;
  max_counter: number;
};

const round2 = (n: number) => Math.round(n * 100) / 100;
export const roundUp = (n: number, step: number) => Math.ceil(n / step - 1e-9) * step;

// ---------- distance and time ----------

export function straightKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.pow(Math.sin(dLat / 2), 2) + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.pow(Math.sin(dLng / 2), 2);
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function tripDistanceKm(cfg: PricingConfig, a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  return round2(straightKm(a, b) * cfg.road_factor);
}

export function trafficFactor(cfg: PricingConfig) {
  return cfg.traffic_level === 'heavy' ? cfg.traffic_heavy : cfg.traffic_level === 'moderate' ? cfg.traffic_moderate : 1;
}

// Estimated minutes, including the admin's traffic setting.
export function tripDurationMin(cfg: PricingConfig, km: number) {
  return round2((km / cfg.avg_speed_kmh) * 60 * trafficFactor(cfg));
}

// ---------- time of day (Windhoek, UTC+2 all year) ----------

export function windhoekClock(at: Date) {
  const local = new Date(at.getTime() + 2 * 3600 * 1000);
  return { day: local.getUTCDay(), minutes: local.getUTCHours() * 60 + local.getUTCMinutes() };
}
const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
function inWindow(minutes: number, start: string, end: string) {
  const s = toMin(start);
  const e = toMin(end);
  return s <= e ? minutes >= s && minutes < e : minutes >= s || minutes < e; // handles windows across midnight
}

// ---------- adjustments ----------

export function adjustments(cfg: PricingConfig, m: Market): { multiplier: number; list: Adjustment[] } {
  const list: Adjustment[] = [];
  const { day, minutes } = windhoekClock(m.at);

  // Time of day: the single highest applicable time factor (they do not stack).
  const timeOptions: Adjustment[] = [];
  if (cfg.peak_windows.some((w) => w.days.includes(day) && inWindow(minutes, w.start, w.end)))
    timeOptions.push({ reason: 'Peak hours', multiplier: cfg.peak_multiplier });
  if (inWindow(minutes, cfg.night_start, cfg.night_end)) timeOptions.push({ reason: 'Night', multiplier: cfg.night_multiplier });
  if (day === 0 || day === 6) timeOptions.push({ reason: 'Weekend', multiplier: cfg.weekend_multiplier });
  if (timeOptions.length) list.push(timeOptions.reduce((a, b) => (b.multiplier > a.multiplier ? b : a)));

  // Demand: requests per online driver.
  const drivers = Math.max(m.onlineDrivers, 0);
  const ratio = m.openRequests / Math.max(drivers, 1);
  if (ratio > 1) {
    list.push({ reason: 'High demand', multiplier: Math.min(cfg.demand_cap, 1 + cfg.demand_step * (ratio - 1)) });
  } else if (ratio < cfg.low_demand_ratio && drivers >= cfg.low_supply_drivers) {
    list.push({ reason: 'Low demand', multiplier: cfg.low_demand_multiplier });
  }

  // Few drivers online.
  if (drivers < cfg.low_supply_drivers) list.push({ reason: 'Few drivers available', multiplier: cfg.low_supply_multiplier });

  const raw = list.reduce((t, a) => t * a.multiplier, 1);
  const multiplier = round2(Math.min(cfg.max_multiplier, Math.max(cfg.min_multiplier, raw)));
  return { multiplier, list };
}

// ---------- fares ----------

// Minimum acceptable fare: flat short-trip minimum or the cost floor, whichever is higher.
// Not affected by demand discounts, and never below the N$15 platform floor.
export function minimumFare(cfg: PricingConfig, km: number, min: number) {
  const floor = cfg.min_base + km * cfg.min_per_km + min * cfg.min_per_min;
  return roundUp(applyFareFloor(Math.max(cfg.min_fare, floor)), cfg.round_to);
}

// Fare = Base + Distance × per km + Duration × per minute, × capped adjustments, never below the minimum.
export function calculateFare(cfg: PricingConfig, km: number, min: number, market: Market): Quote {
  const base_price = cfg.base_fare + km * cfg.per_km + min * cfg.per_min;
  const { multiplier, list } = adjustments(cfg, market);
  const minimum = minimumFare(cfg, km, min);
  const recommended = Math.max(minimum, roundUp(base_price * multiplier, cfg.round_to));
  return {
    distance_km: round2(km),
    duration_min: round2(min),
    base_price: round2(base_price),
    multiplier,
    adjustments: list,
    recommended,
    minimum,
    max_offer: roundUp(recommended * cfg.max_offer_multiplier, cfg.round_to),
    max_counter: roundUp(recommended * cfg.max_counter_multiplier, cfg.round_to),
  };
}

// Convenience: quote from two points.
export function quoteTrip(cfg: PricingConfig, from: { lat: number; lng: number }, to: { lat: number; lng: number }, market: Market) {
  const km = tripDistanceKm(cfg, from, to);
  return calculateFare(cfg, km, tripDurationMin(cfg, km), market);
}

export function driverEarnings(cfg: Pick<PricingConfig, 'commission_pct'>, fare: number) {
  return round2(fare * (1 - cfg.commission_pct / 100));
}

// ---------- admin settings checks (same limits as the database constraints) ----------

type Limit = { min?: number; max?: number; int?: boolean };
export const CONFIG_LIMITS: Partial<Record<keyof PricingConfig, Limit>> = {
  base_fare: { min: 0 },
  per_km: { min: 0 },
  per_min: { min: 0 },
  min_fare: { min: PLATFORM_MIN_FARE },
  min_base: { min: 0 },
  min_per_km: { min: 0 },
  min_per_min: { min: 0 },
  round_to: { min: 1 },
  road_factor: { min: 1 },
  avg_speed_kmh: { min: 1 },
  peak_multiplier: { min: 1 },
  night_multiplier: { min: 1 },
  weekend_multiplier: { min: 1 },
  demand_step: { min: 0 },
  demand_cap: { min: 1 },
  low_demand_ratio: { min: 0 },
  low_demand_multiplier: { min: 0.5, max: 1 },
  low_supply_drivers: { min: 0, int: true },
  low_supply_multiplier: { min: 1 },
  traffic_moderate: { min: 1 },
  traffic_heavy: { min: 1 },
  min_multiplier: { min: 0.5, max: 1 },
  max_multiplier: { min: 1, max: 3 },
  commission_pct: { min: 0, max: 50 },
  max_offer_multiplier: { min: 1 },
  max_counter_multiplier: { min: 1 },
  max_counters_per_driver: { min: 1, int: true },
  max_offer_changes: { min: 0, int: true },
  quote_valid_minutes: { min: 1, max: 120, int: true },
};

// Returns a list of problems; empty means the settings are valid.
export function validatePricingConfig(cfg: Partial<PricingConfig>): string[] {
  const out: string[] = [];
  for (const [k, lim] of Object.entries(CONFIG_LIMITS) as [keyof PricingConfig, Limit][]) {
    if (!(k in cfg)) continue;
    const v = cfg[k] as unknown as number;
    if (typeof v !== 'number' || !Number.isFinite(v)) out.push(`${k} must be a number`);
    else if (lim.min != null && v < lim.min) out.push(`${k} must be at least ${lim.min}`);
    else if (lim.max != null && v > lim.max) out.push(`${k} must be at most ${lim.max}`);
    else if (lim.int && !Number.isInteger(v)) out.push(`${k} must be a whole number`);
  }
  const hhmm = /^([01]\d|2[0-3]):[0-5]\d$/;
  for (const k of ['night_start', 'night_end'] as const) if (k in cfg && !hhmm.test(String(cfg[k]))) out.push(`${k} must be a time like 22:00`);
  for (const w of cfg.peak_windows ?? [])
    if (!hhmm.test(w.start) || !hhmm.test(w.end) || !w.days?.length) out.push('Each peak window needs days and times like 06:30');
  if (cfg.traffic_level && !['none', 'moderate', 'heavy'].includes(cfg.traffic_level)) out.push('traffic_level must be none, moderate or heavy');
  return out;
}
