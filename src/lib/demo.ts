// Demo backend: an in-memory stand-in for Supabase, used by the web preview
// (EXPO_PUBLIC_DEMO=1). It mirrors the main rules in supabase/schema.sql so the
// preview behaves like the real app, but nothing is saved and nothing leaves the browser.
// Prices use the same pricing engine and negotiation rules as the server (src/pricing).
import { MAP_CENTER } from './config';
import { DEFAULT_PRICING, quoteTrip, roundUp, validatePricingConfig, driverEarnings, type PricingConfig } from '../pricing/engine';
import { canDriverAccept, driverFloor, validateCounter, validatePassengerOffer } from '../pricing/negotiation';
import { ageOn, approvalProblems, clearanceTooOld, idBirthDate, normalPlate } from './driverChecks';
import type { Driver, FareChangeRequest, NegotiationEvent, Passenger, Profile, Rating, Ride, RideOffer } from './types';

type Row = Record<string, any>;
type Tables = {
  profiles: Profile[]; drivers: Driver[]; rides: Ride[]; ride_offers: RideOffer[]; ratings: Rating[]; incidents: Row[]; push_tokens: Row[];
  pricing_config: Row[]; pricing_config_history: Row[]; fare_quotes: Row[]; negotiation_events: NegotiationEvent[]; fare_change_requests: FareChangeRequest[];
  emergency_contacts: Row[]; trip_shares: Row[];
};
type Listener = { table: string; event: string; col?: string; val?: string; cb: (p: { eventType: string; new: Row }) => void };

const IDS = { anna: 'u-anna', maria: 'u-maria', hilma: 'u-hilma', selma: 'u-selma', admin: 'u-admin', ndapewa: 'u-ndapewa', ndeshi: 'u-ndeshi', eva: 'u-eva' };
export const DEMO_ACCOUNTS = [
  { label: 'Rider (Anna)', email: 'anna@demo' },
  { label: 'Driver (Maria)', email: 'maria@demo' },
  { label: 'Admin (you)', email: 'admin@demo' },
];

// Sample "selfies" for the preview: drawn avatars, not photos of real people.
function avatar(skin: string, hair: string, top: string) {
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 120 120'><rect width='120' height='120' fill='#e5f0e7'/><path d='M22 120c4-26 20-38 38-38s34 12 38 38z' fill='${top}'/><ellipse cx='60' cy='56' rx='30' ry='34' fill='${hair}'/><circle cx='60' cy='58' r='22' fill='${skin}'/><path d='M38 52c4-16 40-20 44 0-8-8-34-8-44 0z' fill='${hair}'/><circle cx='52' cy='58' r='2.4' fill='#2b3035'/><circle cx='68' cy='58' r='2.4' fill='#2b3035'/><path d='M53 68q7 5 14 0' stroke='#7a3b2e' stroke-width='2.2' fill='none' stroke-linecap='round'/></svg>`;
  return `data:image/svg+xml;base64,${btoa(svg)}`;
}
const files: Record<string, string> = {
  'u-maria/selfie-sample.svg': avatar('#8d5a3b', '#1d1512', '#1f6b3a'),
  'u-hilma/selfie-sample.svg': avatar('#6b4128', '#2b1d16', '#36454f'),
  'u-ndeshi/selfie-sample.svg': avatar('#7a4a2c', '#120d0b', '#8a3b5c'),
};

const today = new Date();
const inYears = (y: number) => `${today.getFullYear() + y}-06-30`;
const uid = () => Math.random().toString(36).slice(2, 10);
const code = () => Math.random().toString(36).slice(2, 8).toUpperCase();
const ago = (min: number) => new Date(Date.now() - min * 60000).toISOString();

const emails: Record<string, string> = {
  'anna@demo': IDS.anna,
  'maria@demo': IDS.maria,
  'selma@demo': IDS.selma,
  'admin@demo': IDS.admin,
};

// Seed trips are priced by the engine, like real ones.
const nowCfg = (): PricingConfig => ({ ...DEFAULT_PRICING, version: 1 });
function seedPrices(a: { lat: number; lng: number }, b: { lat: number; lng: number }, at: Date) {
  const q = quoteTrip(nowCfg(), a, b, { at, openRequests: 1, onlineDrivers: 2 });
  return {
    quote_id: null, recommended_fare: q.recommended, fare_estimate: q.recommended, minimum_fare: q.minimum, max_offer: q.max_offer,
    max_counter: q.max_counter, distance_km: q.distance_km, duration_min: q.duration_min, price_multiplier: q.multiplier, offer_changes: 0,
  };
}
const pastPrices = seedPrices({ lat: -22.59, lng: 17.09 }, { lat: -22.565, lng: 17.1 }, new Date(Date.now() - 26 * 3600e3));
const openPrices = seedPrices({ lat: -22.615, lng: 17.085 }, { lat: -22.595, lng: 17.095 }, new Date());
const openOffer = Math.max(openPrices.minimum_fare, openPrices.recommended_fare - 5);
const tripPrices = seedPrices({ lat: -22.53, lng: 17.06 }, { lat: -22.568, lng: 17.083 }, new Date());

const db: Tables = {
  profiles: [
    { id: IDS.anna, full_name: 'Anna Shikongo', phone: '+264 81 000 0001', role: 'rider', blocked: false, rating_avg: 4.8, rating_count: 9 },
    { id: IDS.ndapewa, full_name: 'Ndapewa Haufiku', phone: '+264 81 000 0005', role: 'rider', blocked: false, rating_avg: 5, rating_count: 3 },
    { id: IDS.maria, full_name: 'Maria Nghipandulwa', phone: '+264 81 000 0002', role: 'driver', blocked: false, rating_avg: 4.9, rating_count: 37 },
    { id: IDS.hilma, full_name: 'Hilma Nambahu', phone: '+264 81 000 0006', role: 'driver', blocked: false, rating_avg: 4.6, rating_count: 12 },
    { id: IDS.selma, full_name: 'Selma Iipumbu', phone: '+264 81 000 0003', role: 'driver', blocked: false },
    { id: IDS.ndeshi, full_name: 'Ndeshi Amutenya', phone: '+264 81 000 0007', role: 'driver', blocked: false },
    { id: IDS.admin, full_name: 'Admin', phone: '+264 81 000 0004', role: 'admin', blocked: false },
    // Sample passenger with a low rating for the admin Passengers page (Task A6). She cannot sign in to the preview.
    { id: IDS.eva, full_name: 'Eva Shilongo', phone: '+264 85 000 0008', role: 'rider', blocked: false, rating_avg: 2.8, rating_count: 4 },
  ],
  drivers: [
    {
      id: IDS.maria, car_make: 'Toyota Corolla', car_colour: 'White', plate: 'N 2481 W', permit_number: 'PPT-55821',
      permit_expiry: inYears(1), prdp_expiry: inYears(2), roadworthy_expiry: inYears(1), insurance_expiry: inYears(1),
      police_clearance_date: `${today.getFullYear()}-02-14`, status: 'approved', admin_note: null, is_online: true,
      lat: MAP_CENTER.lat + 0.012, lng: MAP_CENTER.lng - 0.015, location_at: ago(1), selfie_path: 'u-maria/selfie-sample.svg', selfie_at: ago(60 * 24 * 40), id_number: '88042300512', licence_expiry: inYears(3),
    },
    {
      id: IDS.hilma, car_make: 'Honda Fit', car_colour: 'Blue', plate: 'N 5102 W', permit_number: 'PPT-57340',
      permit_expiry: inYears(1), prdp_expiry: inYears(1), roadworthy_expiry: inYears(1), insurance_expiry: inYears(1),
      police_clearance_date: `${today.getFullYear()}-05-20`, status: 'approved', admin_note: null, is_online: true,
      lat: -22.548, lng: 17.07, location_at: ago(2), selfie_path: 'u-hilma/selfie-sample.svg', selfie_at: ago(60 * 24 * 20), id_number: '93111500231', licence_expiry: inYears(2),
    },
    {
      id: IDS.selma, car_make: 'VW Polo Vivo', car_colour: 'Silver', plate: 'N 7730 W', permit_number: 'PPT-60114',
      permit_expiry: inYears(1), prdp_expiry: inYears(1), roadworthy_expiry: inYears(1), insurance_expiry: inYears(1),
      police_clearance_date: ago(60 * 24 * 90).slice(0, 10), status: 'pending', admin_note: null, is_online: false,
      lat: null, lng: null, location_at: null, id_number: '96070800419', licence_expiry: inYears(4),
    },
    {
      // Sample applicant whose papers all pass, so the admin preview can show an approval.
      id: IDS.ndeshi, car_make: 'Suzuki Swift', car_colour: 'Grey', plate: 'N 3391 W', permit_number: 'PPT-61208',
      permit_expiry: inYears(1), prdp_expiry: inYears(1), roadworthy_expiry: inYears(1), insurance_expiry: inYears(1),
      police_clearance_date: ago(60 * 24 * 20).slice(0, 10), status: 'pending', admin_note: null, is_online: false,
      lat: null, lng: null, location_at: null, selfie_path: 'u-ndeshi/selfie-sample.svg', selfie_at: ago(60 * 24 * 4),
      id_number: '94022800156', licence_expiry: inYears(3),
    },
  ],
  rides: [
    {
      id: 'r-past', code: 'K7Q2ZD', rider_id: IDS.anna, driver_id: IDS.maria, pickup_area: 'Maerua Mall', pickup_text: 'Maerua Mall',
      pickup_lat: -22.59, pickup_lng: 17.09, dropoff_area: 'Klein Windhoek', dropoff_text: 'Klein Windhoek', dropoff_lat: -22.565, dropoff_lng: 17.1,
      ...pastPrices, offered_fare: pastPrices.recommended_fare, paid: true, scheduled_at: null, payment_method: 'cash',
      passengers: [{ name: 'Anna Shikongo', type: 'woman' }], trusted_contact_name: null, trusted_contact_phone: null,
      notes: null, status: 'completed', cancelled_by: null, cancel_reason: null, fare: pastPrices.recommended_fare,
      commission_pct: 10, driver_earnings: driverEarnings({ commission_pct: 10 }, pastPrices.recommended_fare), created_at: ago(60 * 26),
      completed_at: ago(60 * 26 - 18),
    },
    {
      id: 'r-open', code: 'B4M9XT', rider_id: IDS.ndapewa, driver_id: null, pickup_area: 'Grove Mall / Kleine Kuppe',
      pickup_text: 'Grove Mall / Kleine Kuppe', pickup_street: 'Grove Mall of Namibia', pickup_lat: -22.615, pickup_lng: 17.085, dropoff_area: 'Olympia',
      dropoff_text: 'Schanzen Rd, Olympia', dropoff_lat: -22.595, dropoff_lng: 17.095, ...openPrices, offered_fare: openOffer,
      scheduled_at: null, payment_method: 'ewallet',
      passengers: [{ name: 'Ndapewa Haufiku', type: 'woman' }, { name: 'Tangi Haufiku', type: 'boy' }],
      trusted_contact_name: null, trusted_contact_phone: null, notes: 'Two shopping bags', status: 'requested',
      cancelled_by: null, cancel_reason: null, fare: null, created_at: ago(7),
    },
    {
      // Sample trip under way for the admin Live Operations page (Task A7): Eva with Hilma. Neither can sign in to the preview.
      id: 'r-trip', code: 'H2P6WN', rider_id: IDS.eva, driver_id: IDS.hilma, pickup_area: 'Katutura', pickup_text: 'Katutura',
      pickup_street: 'Independence Ave', pickup_lat: -22.53, pickup_lng: 17.06, dropoff_area: 'Windhoek CBD', dropoff_text: 'Post Street Mall',
      dropoff_lat: -22.568, dropoff_lng: 17.083, ...tripPrices, offered_fare: tripPrices.recommended_fare, fare: tripPrices.recommended_fare,
      scheduled_at: null, payment_method: 'cash', passengers: [{ name: 'Eva Shilongo', type: 'woman' }], trusted_contact_name: null,
      trusted_contact_phone: null, notes: null, status: 'in_progress', cancelled_by: null, cancel_reason: null, paid: false,
      created_at: ago(18), accepted_at: ago(14), started_at: ago(8),
    },
  ],
  ride_offers: [{ id: 'o-past', ride_id: 'r-past', driver_id: IDS.maria, amount: pastPrices.recommended_fare, status: 'chosen', counter_count: 0, created_at: ago(60 * 26 - 1) }],
  ratings: [
    { id: 'rt-1', ride_id: 'r-past', rater_id: IDS.maria, ratee_id: IDS.anna, stars: 5, comment: null, created_at: ago(60 * 25) },
    { id: 'rt-2', ride_id: 'r-past', rater_id: IDS.anna, ratee_id: IDS.maria, stars: 5, comment: 'On time and friendly', created_at: ago(60 * 25) },
  ],
  // Sample incidents for the admin Safety page (Task A4): one SOS nobody has taken on, one report being handled, one closed.
  incidents: [
    { id: 'i-sos', ride_id: 'r-open', reporter_id: IDS.ndapewa, kind: 'sos', description: 'SOS during ride B4M9XT',
      lat: -22.6138, lng: 17.0868, resolved: false, status: 'open', assigned_to: null, outcome: null, closed_at: null,
      created_at: ago(4), updated_at: ago(4) },
    { id: 'i-rep1', ride_id: 'r-past', reporter_id: IDS.anna, kind: 'report', description: 'Problem reported after ride K7Q2ZD',
      lat: null, lng: null, resolved: false, status: 'in_progress', assigned_to: IDS.admin, outcome: null, closed_at: null,
      created_at: ago(60 * 20), updated_at: ago(60 * 19) },
    { id: 'i-rep2', ride_id: 'r-past', reporter_id: IDS.maria, kind: 'report', description: 'Problem reported after ride K7Q2ZD',
      lat: null, lng: null, resolved: true, status: 'closed', assigned_to: IDS.admin, outcome: 'safe', closed_at: ago(60 * 22),
      created_at: ago(60 * 25), updated_at: ago(60 * 22) },
  ],
  push_tokens: [],
  // Task D2: Maria has one sample emergency contact (made-up name and number); share links start empty.
  emergency_contacts: [{ id: 'ec-1', owner_id: IDS.maria, name: 'Ester', phone: '+264 81 000 0099', relationship: 'sister', created_at: ago(60 * 24 * 30) }],
  trip_shares: [],
  pricing_config: [{ id: 1, ...nowCfg(), updated_at: ago(60 * 24 * 3), updated_by: null }],
  pricing_config_history: [{ id: 1, version: 1, settings: { ...nowCfg() }, changed_by: null, changed_at: ago(60 * 24 * 3) }],
  fare_quotes: [],
  negotiation_events: [],
  fare_change_requests: [],
};

// When each sample account joined (for the admin Passengers page and the Overview's new passengers).
const JOINED: Record<string, number> = { [IDS.anna]: 60 * 24 * 5, [IDS.ndapewa]: 60 * 24 * 20, [IDS.eva]: 60 * 24 * 40,
  [IDS.maria]: 60 * 24 * 60, [IDS.hilma]: 60 * 24 * 30, [IDS.selma]: 60 * 24 * 2, [IDS.ndeshi]: 60 * 24 * 4, [IDS.admin]: 60 * 24 * 90 };
for (const p of db.profiles) (p as Row).created_at = ago(JOINED[p.id] ?? 60 * 24);
// Eva's block history, so the Passengers page shows how blocking looks. Sample data only.
const demoAccountActions: { user_id: string; action: 'block' | 'unblock'; reason: string; by: string; at: string }[] = [
  { user_id: IDS.eva, action: 'block', reason: 'Two drivers reported she refused to pay the agreed fare', by: 'Admin', at: ago(60 * 24 * 12) },
  { user_id: IDS.eva, action: 'unblock', reason: 'Spoke to her by phone, she paid both drivers', by: 'Admin', at: ago(60 * 24 * 10) },
];

// Older sample trips (Ndapewa with Hilma) so the admin Overview has a week of history to chart.
// Sample data only: shown under the "Sample data" badge. Neither account can sign in to the preview.
const HISTORY: [number, 'completed' | 'cancelled', string, string][] = [
  [6 * 24 + 9, 'completed', 'Katutura', 'Windhoek CBD'], [6 * 24 + 4, 'completed', 'Olympia', 'Maerua Mall'],
  [5 * 24 + 7, 'cancelled', 'Eros', 'Klein Windhoek'], [5 * 24 + 2, 'completed', 'Windhoek CBD', 'Pioneers Park'],
  [4 * 24 + 8, 'completed', 'Khomasdal', 'Windhoek CBD'], [4 * 24 + 5, 'completed', 'Ludwigsdorf', 'Grove Mall'],
  [4 * 24 + 1, 'completed', 'Wanaheda', 'Katutura'], [3 * 24 + 6, 'cancelled', 'Academia', 'UNAM'],
  [2 * 24 + 10, 'completed', 'Hochland Park', 'Maerua Mall'], [2 * 24 + 3, 'completed', 'Windhoek West', 'Eros'],
  [3 * 24 + 2, 'completed', 'Kleine Kuppe', 'Olympia'], [8, 'completed', 'Pionierspark', 'Windhoek CBD'],
];
// More sample trips over the last four weeks, so Analytics has repeating routes and rush hours to show.
const ROUTES: [string, string][] = [['Katutura', 'Windhoek CBD'], ['Klein Windhoek', 'Maerua Mall'], ['Khomasdal', 'Windhoek CBD'], ['Eros', 'Klein Windhoek']];
for (let k = 0; k < 30; k++) {
  const day = 7 + Math.floor(k * 0.7); // 7 to 27 days ago
  const hour = [7, 8, 17, 18, 12, 7, 17, 20][k % 8];
  const now = new Date(Date.now() + 2 * 3600e3); // Windhoek clock
  const hoursAgo = day * 24 + (now.getUTCHours() - hour) + (k % 3) * 0.25;
  HISTORY.push([hoursAgo, k % 7 === 3 ? 'cancelled' : 'completed', ...(k % 9 === 8 ? ['Olympia', 'UNAM'] as [string, string] : ROUTES[k % 4])]);
}
const FARE_SHIFT = [0, 0, -0.1, 0.08, 0, -0.05];
HISTORY.forEach(([hoursAgo, status, from, to], i) => {
  const a = { lat: -22.57 - (i % 4) * 0.01, lng: 17.06 + (i % 3) * 0.015 };
  const b = { lat: -22.56 - (i % 3) * 0.012, lng: 17.09 - (i % 2) * 0.01 };
  const p = seedPrices(a, b, new Date(Date.now() - hoursAgo * 3600e3));
  const done = status === 'completed';
  const fare = Math.round(p.recommended_fare * (1 + FARE_SHIFT[i % FARE_SHIFT.length]));
  db.rides.push({
    id: `r-hist-${i}`, code: `H${String(i + 1).padStart(2, '0')}SMP`, rider_id: IDS.ndapewa, driver_id: done ? IDS.hilma : null,
    pickup_area: from, pickup_text: from, pickup_lat: a.lat, pickup_lng: a.lng, dropoff_area: to, dropoff_text: to, dropoff_lat: b.lat, dropoff_lng: b.lng,
    ...p, offered_fare: p.recommended_fare, paid: done && i % 3 !== 0, scheduled_at: null, payment_method: i % 4 === 1 ? 'eft' : i % 4 === 2 ? 'ewallet' : 'cash',
    passengers: [{ name: 'Ndapewa Haufiku', type: 'woman' }], trusted_contact_name: null, trusted_contact_phone: null, notes: null,
    status, cancelled_by: done ? null : 'rider', cancel_reason: done ? null : 'Plans changed', fare: done ? fare : null,
    commission_pct: done ? 10 : null, driver_earnings: done ? driverEarnings({ commission_pct: 10 }, fare) : null,
    created_at: ago(hoursAgo * 60), accepted_at: done ? ago(hoursAgo * 60 - 3 - (i % 4)) : null,
    started_at: done ? ago(hoursAgo * 60 - 10 - (i % 5) * 2) : null,
    completed_at: done ? ago(hoursAgo * 60 - Math.round(p.duration_min + 16)) : null,
  } as Ride);
  if (done) {
    db.ride_offers.push({ id: `o-hist-${i}`, ride_id: `r-hist-${i}`, driver_id: IDS.hilma, amount: fare, status: 'chosen',
      counter_count: fare !== p.recommended_fare ? 1 : 0, created_at: ago(hoursAgo * 60 - 1 - (i % 3)) });
  }
});

// History for the seed trips.
let eventSeq = 0;
function logEvent(ride: string, role: NegotiationEvent['actor_role'], action: NegotiationEvent['action'], amount: number | null, details: Row = {}, actor: string | null = me, at?: string) {
  const e: NegotiationEvent = { id: ++eventSeq, ride_id: ride, actor_id: actor, actor_role: role, action, amount, details, created_at: at ?? new Date().toISOString() };
  db.negotiation_events.push(e);
}
const pastFare = pastPrices.recommended_fare;
logEvent('r-past', 'rider', 'requested', pastFare, { recommended: pastFare, minimum: pastPrices.minimum_fare }, IDS.anna, ago(60 * 26));
logEvent('r-past', 'driver', 'driver_accepted', pastFare, {}, IDS.maria, ago(60 * 26 - 1));
logEvent('r-past', 'rider', 'rider_accepted', pastFare, { driver_id: IDS.maria }, IDS.anna, ago(60 * 26 - 2));
logEvent('r-past', 'system', 'fare_agreed', pastFare, { commission_pct: 10 }, null, ago(60 * 26 - 2));
logEvent('r-open', 'rider', 'requested', openOffer, { recommended: openPrices.recommended_fare, minimum: openPrices.minimum_fare }, IDS.ndapewa, ago(3));
for (const r of db.rides.filter((x) => x.id.startsWith('r-hist-') && x.status === 'cancelled'))
  logEvent(r.id, 'rider', 'cancelled', null, { reason: r.cancel_reason }, IDS.ndapewa, new Date(new Date(r.created_at).getTime() + 4 * 60000).toISOString());

const cfg = () => db.pricing_config[0] as PricingConfig;
function market() {
  const since = Date.now() - 15 * 60000;
  return {
    at: new Date(),
    openRequests: db.rides.filter((r) => r.status === 'requested' && new Date(r.created_at).getTime() > since).length,
    onlineDrivers: db.drivers.filter((d) => d.is_online && eligible(d.id)).length,
  };
}

let me: string | null = null;
const authListeners = new Set<(event: string, session: any) => void>();
let listeners: Listener[] = [];

function session() {
  return me ? { user: { id: me, email: Object.keys(emails).find((e) => emails[e] === me) } } : null;
}
function profileOf(id: string | null) {
  return db.profiles.find((p) => p.id === id);
}
function err(message: string) {
  return { data: null, error: { message } };
}
// Change signals for the admin pages (017_admin_live.sql): "this table changed", never the row.
const SIGNAL_TOPICS = ['rides', 'ride_offers', 'drivers', 'profiles', 'incidents'];
function emit(table: keyof Tables, eventType: 'INSERT' | 'UPDATE', row: Row) {
  if (me && profileOf(me)?.role === 'admin' && SIGNAL_TOPICS.includes(table))
    for (const l of listeners)
      if (l.table === 'admin_signals') setTimeout(() => l.cb({ eventType: 'UPDATE', new: { topic: table, changed_at: new Date().toISOString() } }), 0);
  if (!me || !visible(table).some((r) => r.id === row.id)) return;
  for (const l of listeners)
    if (l.table === table && (l.event === '*' || l.event === eventType) && (!l.col || String(row[l.col]) === l.val))
      setTimeout(() => l.cb({ eventType, new: { ...row } }), 0);
}

const today10 = () => new Date().toISOString().slice(0, 10);
function eligible(id: string | null) {
  const d = db.drivers.find((x) => x.id === id);
  const t = today10();
  return !!d && d.status === 'approved' && d.permit_expiry >= t && d.prdp_expiry >= t && d.roadworthy_expiry >= t && d.insurance_expiry >= t && (d.licence_expiry ?? '') >= t;
}
function passengersOk(p: Passenger[]) {
  return Array.isArray(p) && p.length >= 1 && p.length <= 4 && p.some((x) => x.type === 'woman') && p.every((x) => x.name?.trim());
}

// What the signed-in person may see (mirrors the row level security policies).
function visible(table: keyof Tables): Row[] {
  const role = profileOf(me)?.role;
  // Since 017 admins read rides, profiles, drivers and offers only through the admin functions, like anyone else here.
  if (role === 'admin' && !['rides', 'profiles', 'drivers', 'ride_offers', 'emergency_contacts', 'trip_shares'].includes(table)) return db[table] as Row[];
  // 023_safety.sql: contacts are private to their owner; share links are read only through functions.
  if (table === 'emergency_contacts') return db.emergency_contacts.filter((c) => c.owner_id === me);
  if (table === 'trip_shares') return [];
  if (table === 'rides')
    return db.rides.filter((r) => r.rider_id === me || r.driver_id === me); // same as 010_privacy.sql
  const offeredToMe = (driverId: string) =>
    db.ride_offers.some((o) => o.driver_id === driverId && db.rides.some((r) => r.id === o.ride_id && r.rider_id === me && r.status === 'requested'));
  const party = (rideId: string) => db.rides.some((r) => r.id === rideId && (r.rider_id === me || r.driver_id === me));
  const ACTIVE_TRIP = ['accepted', 'arrived', 'in_progress'];
  if (table === 'pricing_config') return db.pricing_config;
  if (table === 'pricing_config_history') return [];
  if (table === 'fare_quotes') return db.fare_quotes.filter((q) => q.rider_id === me);
  if (table === 'negotiation_events') return db.negotiation_events.filter((e) => e.actor_id === me || party(e.ride_id));
  if (table === 'fare_change_requests') return db.fare_change_requests.filter((f) => party(f.ride_id));
  if (table === 'ratings') return db.ratings.filter((x) => x.rater_id === me || x.ratee_id === me);
  if (table === 'ride_offers')
    return db.ride_offers.filter((o) => o.driver_id === me || db.rides.some((r) => r.id === o.ride_id && r.rider_id === me));
  // Riders never read the drivers table; profiles are shared only during an active trip (010_privacy.sql).
  if (table === 'drivers') return db.drivers.filter((d) => d.id === me);
  if (table === 'profiles')
    return db.profiles.filter(
      (p) => p.id === me || db.rides.some((r) => ACTIVE_TRIP.includes(r.status) && ((r.rider_id === p.id && r.driver_id === me) || (r.driver_id === p.id && r.rider_id === me))),
    );
  void offeredToMe;
  return db.incidents.filter((i) => i.reporter_id === me);
}

class Query implements PromiseLike<any> {
  private filters: ((r: Row) => boolean)[] = [];
  private sort?: { col: string; asc: boolean };
  private max?: number;
  private mode: 'select' | 'insert' | 'update' | 'delete' = 'select';
  private payload: Row | Row[] = {};
  private one: 'single' | 'maybe' | null = null;
  constructor(private table: keyof Tables) {}

  private countOnly = false;
  select(_cols?: string, o?: { count?: string; head?: boolean }) { this.countOnly = Boolean(o?.head); return this; }
  eq(col: string, v: unknown) { this.filters.push((r) => r[col] === v); return this; }
  in(col: string, vs: unknown[]) { this.filters.push((r) => vs.includes(r[col])); return this; }
  order(col: string, o?: { ascending?: boolean }) { this.sort = { col, asc: o?.ascending ?? true }; return this; }
  limit(n: number) { this.max = n; return this; }
  single() { this.one = 'single'; return this; }
  maybeSingle() { this.one = 'maybe'; return this; }
  insert(p: Row | Row[]) { this.mode = 'insert'; this.payload = p; return this; }
  update(p: Row) { this.mode = 'update'; this.payload = p; return this; }
  delete() { this.mode = 'delete'; return this; }

  then<A, B>(ok?: ((v: any) => A | PromiseLike<A>) | null, bad?: ((e: any) => B | PromiseLike<B>) | null) {
    return Promise.resolve(this.run()).then(ok, bad);
  }

  private shape(rows: Row[]) {
    if (this.one === 'single') return rows.length === 1 ? { data: { ...rows[0] }, error: null } : err('Row not found');
    if (this.one === 'maybe') return { data: rows[0] ? { ...rows[0] } : null, error: null };
    if (this.countOnly) return { data: null, count: rows.length, error: null };
    return { data: rows.map((r) => ({ ...r })), error: null };
  }

  private run() {
    if (!me) return err('Not signed in');
    const t = this.table;
    if (this.mode === 'insert') {
      const rows = (Array.isArray(this.payload) ? this.payload : [this.payload]).map((r) => ({ ...r }));
      for (const r of rows) {
        if (t === 'rides') {
          const p = profileOf(me);
          if (r.rider_id !== me || p?.role !== 'rider') return err('new row violates row-level security policy for table "rides"');
          if (!passengersOk(r.passengers)) return err('Passengers must include at least one woman, all named, at most 4.');
          // Like the server: prices come from a fresh quote, never from the app.
          const q = db.fare_quotes.find((x) => x.id === r.quote_id && x.rider_id === me);
          if (!q) return err('Get a price for this trip first');
          if (new Date(q.expires_at).getTime() < Date.now()) return err('This price has expired. Please check the price again.');
          const moved = (a: number, b: number) => Math.abs(a - b) > 1e-6;
          if (moved(q.pickup_lat, r.pickup_lat) || moved(q.pickup_lng, r.pickup_lng) || moved(q.dropoff_lat, r.dropoff_lat) || moved(q.dropoff_lng, r.dropoff_lng))
            return err('Pickup or drop-off changed. Please check the price again.');
          Object.assign(r, {
            recommended_fare: q.recommended, fare_estimate: q.recommended, minimum_fare: q.minimum, max_offer: q.max_offer, max_counter: q.max_counter,
            distance_km: q.distance_km, duration_min: q.duration_min, price_multiplier: q.multiplier, offer_changes: 0,
          });
          const check = validatePassengerOffer(q as any, Number(r.offered_fare));
          if (!check.ok) return err(check.message);
          Object.assign(r, { id: uid(), code: code(), status: 'requested', driver_id: null, fare: null, cancelled_by: null, cancel_reason: null, created_at: new Date().toISOString() });
          logEvent(r.id, 'rider', 'requested', r.offered_fare, { recommended: q.recommended, minimum: q.minimum, quote_id: q.id });
          setTimeout(() => demoOffers(r.id), 3000);
        } else if (t === 'drivers') {
          if (r.id !== me) return err('Not allowed');
          if (r.selfie_path != null && !String(r.selfie_path).startsWith(`${me}/`)) return err('Upload your selfie from the app');
          if (r.id_number != null && !/^\d{11}$/.test(r.id_number)) return err('new row for relation "drivers" violates check constraint "drivers_id_number_check"');
          if (db.drivers.some((x) => x.id_number && x.id_number === r.id_number)) return err('An account with this ID number already exists.');
          if (db.drivers.some((x) => normalPlate(x.plate) === normalPlate(r.plate))) return err('This number plate is already registered.');
          Object.assign(r, { status: 'pending', is_online: false, admin_note: null, lat: null, lng: null, location_at: null, selfie_at: r.selfie_path ? new Date().toISOString() : null });
        } else if (['ride_offers', 'ratings', 'pricing_config', 'pricing_config_history', 'fare_quotes', 'negotiation_events', 'fare_change_requests'].includes(t)) {
          return err('new row violates row-level security policy for table "ride_offers"');
        } else if (t === 'push_tokens') {
          r.user_id = me;
        } else if (t === 'emergency_contacts') {
          const bad = contactProblem(r);
          if (bad) return err(bad);
          if (db.emergency_contacts.filter((c) => c.owner_id === me).length >= 3) return err('You can save up to 3 emergency contacts');
          Object.assign(r, { id: uid(), owner_id: me, created_at: new Date().toISOString() });
        } else if (t === 'trip_shares') {
          return err('new row violates row-level security policy for table "trip_shares"');
        } else if (t === 'incidents') {
          const now = new Date().toISOString();
          Object.assign(r, { id: uid(), resolved: false, status: 'open', assigned_to: null, outcome: null, closed_at: null,
            created_at: now, updated_at: now, reporter_id: me });
        }
        (db[t] as Row[]).push(r);
        emit(t, 'INSERT', r);
      }
      return this.shape(rows);
    }

    let rows = visible(t).filter((r) => this.filters.every((f) => f(r)));
    if (this.mode === 'delete') {
      // Only emergency contacts can be deleted from the app (023_safety.sql); everything else has no delete rule.
      if (t !== 'emergency_contacts') return { data: [], error: null };
      db.emergency_contacts = db.emergency_contacts.filter((c) => !rows.includes(c));
      return { data: null, error: null };
    }
    if (this.mode === 'update') {
      const isAdmin = profileOf(me)?.role === 'admin';
      for (const r of rows) {
        const patch = { ...(this.payload as Row) };
        if (t === 'drivers') {
          if (!isAdmin && r.id !== me) continue;
          if (!isAdmin && 'status' in patch) return err('Only an admin can change driver approval');
          const docKeys = ['permit_number', 'permit_expiry', 'prdp_expiry', 'roadworthy_expiry', 'insurance_expiry', 'police_clearance_date', 'plate', 'id_number', 'licence_expiry'];
          if (!isAdmin && 'id_number' in patch && db.drivers.some((x) => x.id !== r.id && x.id_number === patch.id_number)) return err('An account with this ID number already exists.');
          if (!isAdmin && 'plate' in patch && db.drivers.some((x) => x.id !== r.id && normalPlate(x.plate) === normalPlate(patch.plate))) return err('This number plate is already registered.');
          if (!isAdmin && docKeys.some((k) => k in patch && patch[k] !== r[k])) Object.assign(patch, { status: 'pending', is_online: false });
          if (!isAdmin && 'selfie_path' in patch && patch.selfie_path !== r.selfie_path) {
            if (!patch.selfie_path || !String(patch.selfie_path).startsWith(`${me}/`)) return err('Upload your selfie from the app');
            Object.assign(patch, { status: 'pending', is_online: false, selfie_at: new Date().toISOString() });
          }
          if (!isAdmin && patch.is_online && !eligible(r.id)) return err('You can go online only once approved and with valid documents');
          // 024: the phone cannot set itself online or write its own position; going offline directly still works.
          const goingOffline = r.is_online && patch.is_online === false;
          if (!isAdmin && patch.is_online && !r.is_online) return err('Please update the app to go online');
          if (!isAdmin && !goingOffline && ['lat', 'lng', 'location_at', 'location_accuracy', 'went_online_at'].some((k) => k in patch && patch[k] !== r[k]))
            return err('Please update the app to share your location');
          if (r.is_online && patch.is_online === false) {
            endSession(r.id, isAdmin ? 'team' : 'driver');
            if (!onRide(r.id)) Object.assign(patch, { lat: null, lng: null, location_at: null, location_accuracy: null });
            patch.went_online_at = null;
          }
          if (isAdmin && patch.status === 'approved' && r.status !== 'approved') {
            const problems = approvalProblems({ ...r, ...patch });
            if (problems.length) return err(`Cannot approve: ${problems[0].toLowerCase()}`);
            patch.approved_by = me;
          }
          if (isAdmin && patch.status === 'approved') {
            const t0 = today10();
            if ([r.permit_expiry, r.prdp_expiry, r.roadworthy_expiry, r.insurance_expiry].some((d) => d < t0))
              return err('Cannot approve: a document has expired');
          }
          if (patch.status && patch.status !== 'approved') patch.is_online = false;
          if ('min_fare' in patch && patch.min_fare != null && !(patch.min_fare > 0 && patch.min_fare <= 2000))
            return err('Your minimum fare must be between N$1 and N$2000');
        } else if (t === 'pricing_config') {
          // 019: nobody edits the table directly; admins use admin_update_pricing.
          return err('Prices change only through System Settings');
        } else if (t === 'rides') {
          return err('Rides change only through ride actions');
        } else if (t === 'emergency_contacts') {
          if (r.owner_id !== me) continue;
          const bad = contactProblem({ ...r, ...patch });
          if (bad) return err(bad);
          delete patch.owner_id;
        } else if (t !== 'incidents' && t !== 'push_tokens') {
          return err('Not allowed');
        }
        if (t === 'incidents' && !isAdmin) continue;
        Object.assign(r, patch);
        emit(t, 'UPDATE', r);
      }
      return this.shape(rows);
    }

    if (this.sort) {
      const { col, asc } = this.sort;
      rows = [...rows].sort((a, b) => (a[col] > b[col] ? 1 : a[col] < b[col] ? -1 : 0) * (asc ? 1 : -1));
    }
    if (this.max != null) rows = rows.slice(0, this.max);
    return this.shape(rows);
  }
}

function rideUpdate(r: Ride, patch: Partial<Ride>) {
  Object.assign(r, patch);
  emit('rides', 'UPDATE', r);
  return { data: { ...r }, error: null };
}

const busy = (driverId: string | null) => db.rides.some((x) => x.driver_id === driverId && ['accepted', 'arrived', 'in_progress'].includes(x.status));

function offerUpsert(rideId: string, driverId: string, amount: number, status: RideOffer['status'] = 'pending') {
  let o = db.ride_offers.find((x) => x.ride_id === rideId && x.driver_id === driverId);
  const r = db.rides.find((x) => x.id === rideId)!;
  const counter = status === 'pending' && amount !== r.offered_fare ? 1 : 0;
  if (o) {
    Object.assign(o, { amount, status, counter_count: (o.counter_count ?? 0) + counter });
    emit('ride_offers', 'UPDATE', o);
  } else {
    o = { id: uid(), ride_id: rideId, driver_id: driverId, amount, status, counter_count: counter, created_at: new Date().toISOString() };
    db.ride_offers.push(o);
    emit('ride_offers', 'INSERT', o);
  }
  return o;
}

function choose(o: RideOffer) {
  const r = db.rides.find((x) => x.id === o.ride_id)!;
  for (const x of db.ride_offers.filter((x) => x.ride_id === r.id && x.status === 'pending')) {
    x.status = x.id === o.id ? 'chosen' : 'declined';
    emit('ride_offers', 'UPDATE', x);
  }
  for (const x of db.ride_offers.filter((x) => x.driver_id === o.driver_id && x.status === 'pending')) {
    x.status = 'withdrawn';
    emit('ride_offers', 'UPDATE', x);
  }
  const c = cfg();
  const res = rideUpdate(r, { driver_id: o.driver_id, fare: o.amount, status: 'accepted', commission_pct: c.commission_pct, driver_earnings: driverEarnings(c, o.amount) });
  logEvent(r.id, 'rider', 'rider_accepted', o.amount, { offer_id: o.id, driver_id: o.driver_id }, r.rider_id);
  logEvent(r.id, 'system', 'fare_agreed', o.amount, { commission_pct: c.commission_pct, driver_earnings: r.driver_earnings }, null);
  return res;
}

// Driver's side of an offer, checked with the shared negotiation rules (same as make_offer in SQL).
function driverOffer(r: Ride, driverId: string, amount: number) {
  const d = db.drivers.find((x) => x.id === driverId);
  const q = prices(r);
  const existing = db.ride_offers.find((x) => x.ride_id === r.id && x.driver_id === driverId);
  if (amount === r.offered_fare) {
    const c = canDriverAccept(q, r.offered_fare, d?.min_fare);
    if (!c.ok) return err(c.message);
  } else {
    const c = validateCounter(q, r.offered_fare, amount, d?.min_fare, existing?.counter_count ?? 0, cfg().max_counters_per_driver);
    if (!c.ok) return err(c.message);
  }
  const o = offerUpsert(r.id, driverId, amount);
  logEvent(r.id, 'driver', amount === r.offered_fare ? 'driver_accepted' : 'driver_countered', amount, { offer_id: o.id, rider_offer: r.offered_fare }, driverId);
  return { data: { ...o }, error: null };
}
const prices = (r: Ride) => ({
  recommended: Number(r.recommended_fare ?? r.offered_fare),
  minimum: Number(r.minimum_fare ?? 1),
  max_offer: Number(r.max_offer ?? 5000),
  max_counter: Number(r.max_counter ?? 5000),
});

// Safe views from 010_privacy.sql, mirrored for the preview.
const firstName = (n?: string | null) => (n ?? '').trim().split(' ')[0] || null;
function approxKm(a: { lat: number | null; lng: number | null }, b: { lat: number | null; lng: number | null }) {
  if (a.lat == null || a.lng == null || b.lat == null || b.lng == null) return null;
  const R = 6371, rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return Math.max(0.5, Math.round(2 * R * Math.asin(Math.sqrt(h)) * 1.3 * 2) / 2);
}
const recent = (d: Driver) => d.location_at != null && Date.now() - new Date(d.location_at).getTime() < 10 * 60000;
function privacyRpc(name: string, args: Row): { data: unknown; error: null } | null {
  const tripActive = (r: Ride) => ['accepted', 'arrived', 'in_progress'].includes(r.status);
  if (name === 'ride_offers_for_rider') {
    const r = db.rides.find((x) => x.id === args.ride && x.rider_id === me && x.status === 'requested');
    const list = !r ? [] : db.ride_offers
      .filter((o) => o.ride_id === r.id && o.status === 'pending')
      .map((o) => {
        const d = db.drivers.find((x) => x.id === o.driver_id)!;
        const p = profileOf(o.driver_id);
        return { ...o, first_name: firstName(p?.full_name), car_make: d.car_make, car_colour: d.car_colour, plate: d.plate,
          selfie_path: d.selfie_path ?? null, rating_avg: p?.rating_avg ?? null, rating_count: p?.rating_count ?? 0,
          km_away: recent(d) ? approxKm(d, { lat: r.pickup_lat, lng: r.pickup_lng }) : null };
      })
      .sort((a, b) => a.amount - b.amount);
    return { data: list, error: null };
  }
  if (name === 'ride_driver') {
    const r = db.rides.find((x) => x.id === args.ride && x.rider_id === me && x.driver_id);
    const d = r && db.drivers.find((x) => x.id === r.driver_id);
    if (!r || !d) return { data: [], error: null };
    const p = profileOf(d.id), on = tripActive(r);
    return { data: [{ driver_id: d.id, name: on ? p?.full_name ?? '' : firstName(p?.full_name) ?? '', phone: on ? p?.phone ?? null : null,
      car_make: d.car_make, car_colour: d.car_colour, plate: d.plate, selfie_path: on ? d.selfie_path ?? null : null,
      rating_avg: p?.rating_avg ?? null, rating_count: p?.rating_count ?? 0,
      lat: on ? d.lat : null, lng: on ? d.lng : null, location_at: on ? d.location_at : null }], error: null };
  }
  if (name === 'open_ride_requests') {
    if (!eligible(me)) return { data: [], error: null };
    const self = db.drivers.find((x) => x.id === me)!;
    const count = (r: Ride, t: string) => r.passengers.filter((x) => x.type === t).length;
    return { data: db.rides.filter((r) => r.status === 'requested').map((r) => {
      const p = profileOf(r.rider_id);
      return { id: r.id, code: r.code, pickup_area: r.pickup_area, pickup_street: r.pickup_street ?? null, dropoff_area: r.dropoff_area,
        distance_km: r.distance_km ?? null, duration_min: r.duration_min ?? null, offered_fare: r.offered_fare, recommended_fare: r.recommended_fare ?? null,
        minimum_fare: r.minimum_fare ?? null, max_offer: r.max_offer ?? null, max_counter: r.max_counter ?? null, payment_method: r.payment_method,
        passenger_count: r.passengers.length, women: count(r, 'woman'), girls: count(r, 'girl'), men: count(r, 'man'), boys: count(r, 'boy'),
        rider_first_name: firstName(p?.full_name), rider_rating_avg: p?.rating_avg ?? null, rider_rating_count: p?.rating_count ?? 0,
        km_from_me: recent(self) ? approxKm(self, { lat: r.pickup_lat, lng: r.pickup_lng }) : null, created_at: r.created_at };
    }), error: null };
  }
  if (name === 'ride_partners') {
    const ids: string[] = args.ids ?? [];
    return { data: db.profiles
      .filter((p) => ids.includes(p.id) && db.rides.some((r) => (r.rider_id === p.id && r.driver_id === me) || (r.driver_id === p.id && r.rider_id === me)))
      .map((p) => ({ id: p.id, first_name: firstName(p.full_name), rating_avg: p.rating_avg ?? null, rating_count: p.rating_count ?? 0 })), error: null };
  }
  return null;
}

// ---------- Admin Drivers (013_admin_drivers.sql), mirrored for the preview. Sample data only. ----------
const demoReviews: { driver_id: string; status: string; note: string | null; by: string; at: string }[] = [
  { driver_id: IDS.maria, status: 'pending', note: null, by: 'The driver', at: ago(60 * 24 * 60) },
  { driver_id: IDS.maria, status: 'approved', note: 'Met in person, ID and permit match the selfie', by: 'Admin', at: ago(60 * 24 * 58) },
  { driver_id: IDS.hilma, status: 'pending', note: null, by: 'The driver', at: ago(60 * 24 * 30) },
  { driver_id: IDS.hilma, status: 'approved', note: 'Checked all papers at the office', by: 'Admin', at: ago(60 * 24 * 28) },
  { driver_id: IDS.ndeshi, status: 'pending', note: null, by: 'The driver', at: ago(60 * 24 * 4) },
  { driver_id: IDS.selma, status: 'pending', note: null, by: 'The driver', at: ago(60 * 24 * 2) },
];
const appliedAt = (id: string) => demoReviews.find((r) => r.driver_id === id)?.at ?? ago(60 * 24);
const maskId = (v?: string | null) => (v ? v.slice(0, 6) + '*'.repeat(Math.max(v.length - 6, 0)) : null);
const maskPhone = (v?: string | null) =>
  !v ? null : v.length <= 9 ? v.replace(/\d/g, '*') : v.slice(0, 7) + v.slice(7, v.length - 2).replace(/\d/g, '*') + v.slice(-2);
const onlineNow = (d: Driver) => d.status === 'approved' && d.is_online && d.location_at != null && Date.now() - new Date(d.location_at).getTime() < 5 * 60000;
function adminDrivers(name: string, args: Row) {
  const perms: string[] = OWNER_PERMISSIONS; // the demo admin is an owner
  const need = (p: string) => perms.includes(p);
  if (name === 'admin_drivers_list') {
    const tab = String(args.p_tab ?? 'pending');
    if (!['pending', 'approved', 'suspended', 'online', 'low'].includes(tab)) return err('Unknown tab');
    const q = String(args.p_search ?? '').trim().toLowerCase();
    const page = Math.max(1, Number(args.p_page) || 1);
    const match = db.drivers.filter((d) => (tab === 'online' ? onlineNow(d) : tab === 'low' ? lowRated(d) : d.status === tab)).filter((d) => {
      if (!q) return true;
      const p = profileOf(d.id);
      return (p?.full_name ?? '').toLowerCase().includes(q) || normalPlate(d.plate).includes(normalPlate(q)) || d.permit_number.toLowerCase().includes(q);
    }).sort((a, b) => (tab === 'pending' ? 1 : -1) * (new Date(appliedAt(a.id)).getTime() - new Date(appliedAt(b.id)).getTime()));
    const rows = match.slice((page - 1) * 25, page * 25).map((d) => {
      const p = profileOf(d.id)!;
      return { id: d.id, full_name: p.full_name, car_make: d.car_make, car_colour: d.car_colour, plate: d.plate, status: d.status,
        is_online: onlineNow(d), blocked: !!p.blocked, selfie_path: d.selfie_path ?? null, rating_avg: p.rating_avg ?? null,
        rating_count: p.rating_count ?? 0, problems: approvalProblems(d), applied_at: appliedAt(d.id) };
    });
    return { data: { rows, total: match.length, page, per_page: 25, counts: {
      pending: db.drivers.filter((d) => d.status === 'pending').length, approved: db.drivers.filter((d) => d.status === 'approved').length,
      suspended: db.drivers.filter((d) => d.status === 'suspended').length, online: db.drivers.filter(onlineNow).length, low: db.drivers.filter(lowRated).length } }, error: null };
  }
  const d = db.drivers.find((x) => x.id === args.p_driver);
  if (!d) return err('Driver not found');
  const p = profileOf(d.id)!;
  if (name === 'admin_driver_detail') {
    const born = idBirthDate(d.id_number);
    const t = new Date().toISOString().slice(0, 10);
    const doc = (key: string, label: string, date: string | null | undefined, kind: 'expiry' | 'issued') =>
      ({ key, label, date: date ?? null, kind, ok: kind === 'issued' ? !clearanceTooOld(date) : !!date && date >= t });
    return { data: {
      id: d.id, full_name: p.full_name, status: d.status, blocked: !!p.blocked, is_online: onlineNow(d), car_make: d.car_make, car_colour: d.car_colour,
      plate: d.plate, permit_number: d.permit_number, selfie_path: d.selfie_path ?? null, selfie_at: d.selfie_at ?? null,
      id_number_masked: maskId(d.id_number), phone_masked: maskPhone(p.phone), age: born ? ageOn(born) : null,
      documents: [doc('licence', "Driver's licence", d.licence_expiry, 'expiry'), doc('permit', 'Operating permit', d.permit_expiry, 'expiry'),
        doc('prdp', 'PrDP', d.prdp_expiry, 'expiry'), doc('roadworthy', 'Roadworthy', d.roadworthy_expiry, 'expiry'),
        doc('insurance', 'Insurance', d.insurance_expiry, 'expiry'), doc('clearance', 'Police clearance', d.police_clearance_date, 'issued')],
      problems: approvalProblems(d), trips_completed: db.rides.filter((r) => r.driver_id === d.id && r.status === 'completed').length,
      rating_avg: p.rating_avg ?? null, rating_count: p.rating_count ?? 0, applied_at: appliedAt(d.id),
      approved_at: d.status === 'approved' ? demoReviews.filter((r) => r.driver_id === d.id && r.status === 'approved').at(-1)?.at ?? null : null,
      reviews: demoReviews.filter((r) => r.driver_id === d.id).slice().reverse().map(({ at, status, note, by }) => ({ at, status, note, by })),
    }, error: null };
  }
  const why = String(args.p_reason ?? '').trim();
  if (name === 'admin_set_driver_status') {
    const to = String(args.p_status);
    if (!['approved', 'pending', 'suspended'].includes(to)) return err('Unknown status');
    if (!need(to === 'suspended' ? 'drivers.suspend' : 'drivers.review')) return err('Your role cannot do this');
    if (why.length < 10) return err('Write a reason of at least 10 characters');
    if (d.status === to) return err(`This driver is already ${to === 'pending' ? 'waiting for review' : to}`);
    if (to === 'approved') {
      const problems = approvalProblems(d);
      if (problems.length) return err(`Cannot approve: ${problems[0]}`);
    }
    Object.assign(d, { status: to, admin_note: why, ...(to !== 'approved' ? { is_online: false } : {}) });
    demoReviews.push({ driver_id: d.id, status: to, note: why, by: firstName(profileOf(me)?.full_name) ?? 'Admin', at: new Date().toISOString() });
    emit('drivers', 'UPDATE', d);
    return { data: { id: d.id, status: to }, error: null };
  }
  const field = String(args.p_field);
  if (!['id_number', 'phone'].includes(field)) return err('Unknown field');
  if (!need(field === 'id_number' ? 'reveal.driver_docs' : 'reveal.contact')) return err('Your role cannot see this');
  if (why.length < 10) return err('Write a reason of at least 10 characters');
  return { data: field === 'id_number' ? d.id_number ?? null : p.phone ?? null, error: null };
}

// ---------- Admin Safety & Incidents (014_admin_safety.sql), mirrored for the preview. Sample data only. ----------
const demoNotes: { incident_id: string; kind: 'note' | 'status' | 'assign' | 'reporter'; body: string; by: string; at: string }[] = [
  { incident_id: 'i-rep1', kind: 'assign', body: 'Admin took this on', by: 'Admin', at: ago(60 * 19) },
  { incident_id: 'i-rep1', kind: 'note', body: 'Anna says the driver took a longer route than the app showed. Asked Maria for her side.', by: 'Admin', at: ago(60 * 18) },
  { incident_id: 'i-rep2', kind: 'assign', body: 'Admin took this on', by: 'Admin', at: ago(60 * 24) },
  { incident_id: 'i-rep2', kind: 'status', body: 'Closed: Rider or driver safe: Maria reported a rude passenger at drop-off. Spoke to both, no further action.', by: 'Admin', at: ago(60 * 22) },
];
const OUTCOMES: Record<string, string> = { safe: 'Rider or driver safe', police: 'Police involved', driver_suspended: 'Driver suspended', false_alarm: 'False alarm', other: 'Other' };
function adminSafety(name: string, args: Row) {
  const perms: string[] = OWNER_PERMISSIONS; // the demo admin is an owner
  const need = (p: string) => perms.includes(p);
  if (!need('safety.view')) return err('Admins only');
  const nameOf = (id?: string | null) => (id ? profileOf(id)?.full_name ?? null : null);
  if (name === 'admin_incidents_list') {
    const tab = String(args.p_tab ?? 'open');
    if (!['open', 'mine', 'closed', 'all'].includes(tab)) return err('Unknown tab');
    const kind = args.p_kind ?? null;
    const q = String(args.p_search ?? '').trim().toLowerCase();
    const page = Math.max(1, Number(args.p_page) || 1);
    const inTab = (i: Row, k: string) => (k === 'open' ? i.status !== 'closed' : k === 'mine' ? i.status !== 'closed' && i.assigned_to === me
      : k === 'closed' ? i.status === 'closed' : true);
    const ofKind = db.incidents.filter((i) => !kind || i.kind === kind);
    const match = ofKind.filter((i) => inTab(i, tab)).filter((i) => {
      if (!q) return true;
      const code = db.rides.find((r) => r.id === i.ride_id)?.code ?? '';
      return (nameOf(i.reporter_id) ?? '').toLowerCase().includes(q) || code.toLowerCase().includes(q);
    }).sort((a, b) => (tab === 'open' ? Number(b.kind === 'sos') - Number(a.kind === 'sos') || Number(b.status === 'open') - Number(a.status === 'open') : 0)
      || new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    const rows = match.slice((page - 1) * 25, page * 25).map((i) => ({
      id: i.id, kind: i.kind, status: i.status, created_at: i.created_at, updated_at: i.updated_at,
      reporter_name: nameOf(i.reporter_id), reporter_role: profileOf(i.reporter_id)?.role ?? 'rider',
      ride_code: db.rides.find((r) => r.id === i.ride_id)?.code ?? null, assigned_to: i.assigned_to, assigned_name: nameOf(i.assigned_to),
      outcome: i.outcome, has_location: i.lat != null && i.lng != null, description: i.description }));
    const alerts = db.incidents.filter((i) => i.kind === 'sos' && i.status === 'open')
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    return { data: { rows, total: match.length, page, per_page: 25,
      counts: { open: ofKind.filter((i) => inTab(i, 'open')).length, mine: ofKind.filter((i) => inTab(i, 'mine')).length,
        closed: ofKind.filter((i) => inTab(i, 'closed')).length, all: ofKind.length },
      sos_alerts: alerts.slice(0, 5).map((i) => ({ id: i.id, reporter_name: firstName(nameOf(i.reporter_id)), created_at: i.created_at })),
      sos_alert_count: alerts.length }, error: null };
  }
  const i = db.incidents.find((x) => x.id === args.p_incident);
  if (!i) return err('Incident not found');
  const r = db.rides.find((x) => x.id === i.ride_id);
  const person = (id?: string | null) => (id ? { id, name: nameOf(id), phone_masked: maskPhone(profileOf(id)?.phone) } : null);
  if (name === 'admin_incident_detail') {
    const car = r?.driver_id ? db.drivers.find((d) => d.id === r.driver_id) : null;
    return { data: {
      id: i.id, kind: i.kind, status: i.status, description: i.description, lat: i.lat, lng: i.lng, created_at: i.created_at,
      updated_at: i.updated_at, outcome: i.outcome, closed_at: i.closed_at, assigned_to: i.assigned_to, assigned_name: nameOf(i.assigned_to),
      reporter: { ...person(i.reporter_id), role: profileOf(i.reporter_id)?.role ?? 'rider' },
      ride: !r ? null : {
        id: r.id, code: r.code, status: r.status, pickup_text: r.pickup_text, pickup_lat: r.pickup_lat, pickup_lng: r.pickup_lng,
        dropoff_text: r.dropoff_text, dropoff_lat: r.dropoff_lat, dropoff_lng: r.dropoff_lng, created_at: r.created_at,
        accepted_at: (r as Row).accepted_at ?? null, started_at: (r as Row).started_at ?? null, completed_at: r.completed_at ?? null,
        passenger_count: r.passengers.length, rider: person(r.rider_id),
        driver: car ? { ...person(car.id), car: `${car.car_colour} ${car.car_make}`, plate: car.plate } : null,
        trusted_contact_name: r.trusted_contact_name ?? null, trusted_contact_phone_masked: maskPhone(r.trusted_contact_phone) },
      timeline: demoNotes.filter((n) => n.incident_id === i.id).slice().reverse().map(({ at, kind, body, by }) => ({ at, kind, body, by })),
      handlers: need('safety.manage') ? [{ id: IDS.admin, name: nameOf(IDS.admin) }] : [],
    }, error: null };
  }
  const note = String(args.p_note ?? args.p_reason ?? '').trim();
  const by = firstName(profileOf(me)?.full_name) ?? 'Admin';
  const save = (kind: 'note' | 'status' | 'assign', body: string) => demoNotes.push({ incident_id: i.id, kind, body, by, at: new Date().toISOString() });
  if (name === 'admin_incident_add_note') {
    if (!need('safety.manage')) return err('Your role cannot do this');
    if (note.length < 3) return err('Write a note of at least 3 characters');
    save('note', note);
    return { data: { id: demoNotes.length }, error: null };
  }
  if (name === 'admin_incident_update') {
    if (!need('safety.manage')) return err('Your role cannot do this');
    const action = String(args.p_action);
    const now = new Date().toISOString();
    if (action === 'take' || action === 'assign') {
      if (i.status === 'closed') return err('This incident is closed. Reopen it first');
      const who = action === 'take' ? me : args.p_assignee;
      if (who !== IDS.admin) return err('That person cannot handle incidents');
      if (i.assigned_to === who) return err(`${firstName(nameOf(who))} is already handling this`);
      Object.assign(i, { assigned_to: who, status: 'in_progress', updated_at: now });
      const line = action === 'take' ? `${firstName(nameOf(who))} took this on` : `Assigned to ${firstName(nameOf(who))}`;
      save('assign', note ? `${line}: ${note}` : line);
    } else if (action === 'close') {
      if (i.status === 'closed') return err('This incident is already closed');
      if (!OUTCOMES[args.p_outcome]) return err('Choose an outcome');
      if (note.length < 10) return err('Write a note of at least 10 characters');
      Object.assign(i, { status: 'closed', resolved: true, outcome: args.p_outcome, closed_at: now, updated_at: now });
      save('status', `Closed: ${OUTCOMES[args.p_outcome]}: ${note}`);
    } else if (action === 'reopen') {
      if (i.status !== 'closed') return err('This incident is not closed');
      if (note.length < 10) return err('Write a reason of at least 10 characters');
      Object.assign(i, { status: i.assigned_to ? 'in_progress' : 'open', resolved: false, outcome: null, closed_at: null, updated_at: now });
      save('status', `Reopened: ${note}`);
    } else return err('Unknown action');
    emit('incidents', 'UPDATE', i);
    return { data: { id: i.id, status: i.status, assigned_to: i.assigned_to, outcome: i.outcome }, error: null };
  }
  // admin_reveal_incident_contact
  const who = String(args.p_who);
  if (!['reporter', 'rider', 'driver', 'trusted_contact'].includes(who)) return err('Unknown contact');
  if (!need('reveal.contact')) return err('Your role cannot see this');
  if (note.length < 10) return err('Write a reason of at least 10 characters');
  const phone = who === 'reporter' ? profileOf(i.reporter_id)?.phone : who === 'rider' ? profileOf(r?.rider_id ?? null)?.phone
    : who === 'driver' ? profileOf(r?.driver_id ?? null)?.phone : r?.trusted_contact_phone;
  return { data: phone ?? null, error: null };
}

// ---------- Admin Rides (015_admin_rides.sql), mirrored for the preview. Sample data only. ----------
const rideTab = (r: Ride) => (r.status === 'completed' ? 'completed' : r.status === 'cancelled' ? 'cancelled'
  : r.status === 'requested' && r.scheduled_at && new Date(r.scheduled_at).getTime() > Date.now() + 30 * 60000 ? 'scheduled' : 'active');
function adminRides(name: string, args: Row) {
  const perms: string[] = OWNER_PERMISSIONS; // the demo admin is an owner
  const need = (p: string) => perms.includes(p);
  if (!need('rides.view')) return err('Admins only');
  const nameOf = (id?: string | null) => (id ? profileOf(id)?.full_name ?? null : null);
  if (name === 'admin_rides_list') {
    const tab = String(args.p_tab ?? 'active');
    if (!['active', 'scheduled', 'completed', 'cancelled', 'all'].includes(tab)) return err('Unknown tab');
    const pay = args.p_payment ?? null;
    if (pay && !['cash', 'eft', 'ewallet'].includes(pay)) return err('Unknown payment method');
    const from = args.p_from ? new Date(args.p_from).getTime() : null;
    const to = args.p_to ? new Date(args.p_to).getTime() : null;
    if (from != null && to != null && to <= from) return err('Choose a valid period');
    const q = String(args.p_search ?? '').trim().toLowerCase();
    if (q.length > 80) return err('Search is too long');
    const page = Math.max(1, Number(args.p_page) || 1);
    const incidents = (r: Ride) => db.incidents.filter((i) => i.ride_id === r.id).length;
    const f = db.rides.filter((r) => {
      const at = new Date(r.created_at).getTime();
      return (from == null || at >= from) && (to == null || at < to) && (!pay || r.payment_method === pay)
        && (!args.p_has_incident || incidents(r) > 0)
        && (!q || r.code.toLowerCase().includes(q) || (nameOf(r.rider_id) ?? '').toLowerCase().includes(q) || (nameOf(r.driver_id) ?? '').toLowerCase().includes(q));
    });
    const match = f.filter((r) => tab === 'all' || rideTab(r) === tab)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    const rows = match.slice((page - 1) * 25, page * 25).map((r) => ({
      id: r.id, code: r.code, status: r.status, tab: rideTab(r), created_at: r.created_at, scheduled_at: r.scheduled_at ?? null,
      completed_at: r.completed_at ?? null, rider_name: firstName(nameOf(r.rider_id)), driver_name: firstName(nameOf(r.driver_id)),
      pickup_area: r.pickup_area ?? 'Pickup', dropoff_area: r.dropoff_area ?? 'Drop-off', fare: r.fare ?? null, offered_fare: r.offered_fare,
      payment_method: r.payment_method, paid: !!r.paid, incident_count: need('safety.view') ? incidents(r) : null }));
    const count = (k: string) => f.filter((r) => rideTab(r) === k).length;
    return { data: { rows, total: match.length, page, per_page: 25,
      counts: { active: count('active'), scheduled: count('scheduled'), completed: count('completed'), cancelled: count('cancelled'), all: f.length } }, error: null };
  }
  const r = db.rides.find((x) => x.id === args.p_ride);
  if (!r) return err('Ride not found');
  const rr = r as Row;
  if (name === 'admin_ride_detail') {
    const car = r.driver_id ? db.drivers.find((d) => d.id === r.driver_id) : null;
    const person = (id: string) => { const p = profileOf(id); return { id, name: p?.full_name ?? null, phone_masked: maskPhone(p?.phone), rating_avg: p?.rating_avg ?? null, rating_count: p?.rating_count ?? 0 }; };
    const types: Record<string, number> = {};
    for (const x of r.passengers) types[x.type] = (types[x.type] ?? 0) + 1;
    const money = need('finance.view');
    return { data: {
      id: r.id, code: r.code, status: r.status, tab: rideTab(r), created_at: r.created_at, scheduled_at: r.scheduled_at ?? null,
      accepted_at: rr.accepted_at ?? null, started_at: rr.started_at ?? null, completed_at: r.completed_at ?? null,
      pickup_area: r.pickup_area ?? null, pickup_text: r.pickup_text, pickup_lat: r.pickup_lat, pickup_lng: r.pickup_lng,
      dropoff_area: r.dropoff_area ?? null, dropoff_text: r.dropoff_text, dropoff_lat: r.dropoff_lat, dropoff_lng: r.dropoff_lng,
      passengers: types, notes: r.notes ?? null, payment_method: r.payment_method, paid: !!r.paid, paid_at: rr.paid_at ?? null,
      cancelled_by: r.cancelled_by ?? null, cancel_reason: r.cancel_reason ?? null,
      fares: { recommended: rr.recommended_fare ?? null, minimum: rr.minimum_fare ?? null, offered: r.offered_fare, agreed: r.fare ?? null,
        distance_km: rr.distance_km ?? null, duration_min: rr.duration_min ?? null, multiplier: rr.price_multiplier ?? null,
        commission_pct: money ? rr.commission_pct ?? null : null, driver_earnings: money ? rr.driver_earnings ?? null : null,
        commission: money && r.fare != null && rr.driver_earnings != null ? Math.round((r.fare - rr.driver_earnings) * 100) / 100 : null },
      rider: person(r.rider_id),
      driver: car ? { ...person(car.id), car: `${car.car_colour} ${car.car_make}`, plate: car.plate } : null,
      trusted_contact_name: r.trusted_contact_name ?? null, trusted_contact_phone_masked: maskPhone(r.trusted_contact_phone),
      offers: db.ride_offers.filter((o) => o.ride_id === r.id).map((o) => ({ driver_name: firstName(nameOf(o.driver_id)), amount: o.amount, status: o.status, at: o.created_at })),
      fare_changes: db.fare_change_requests.filter((c) => c.ride_id === r.id).map((c) => ({ amount: c.amount, reason: c.reason ?? null, status: c.status,
        at: c.created_at, responded_at: c.responded_at ?? null, by: c.proposed_by === r.rider_id ? 'rider' : c.proposed_by === r.driver_id ? 'driver' : 'admin' })),
      timeline: db.negotiation_events.filter((e) => e.ride_id === r.id).map((e) => ({ at: e.created_at, actor_role: e.actor_role, action: e.action, amount: e.amount,
        who: e.actor_role === 'rider' || e.actor_role === 'driver' ? firstName(nameOf(e.actor_id)) : e.actor_role === 'admin' ? firstName(nameOf(e.actor_id)) ?? 'Admin' : null,
        reason: (e.details as Row)?.reason ?? null })),
      ratings: db.ratings.filter((g) => g.ride_id === r.id).map((g) => ({ from: g.rater_id === r.rider_id ? 'rider' : 'driver', stars: g.stars, comment: g.comment ?? null, at: g.created_at })),
      incidents: need('safety.view') ? db.incidents.filter((i) => i.ride_id === r.id).map((i) => ({ id: i.id, kind: i.kind, status: i.status, created_at: i.created_at })) : null,
    }, error: null };
  }
  const why = String(args.p_reason ?? '').trim();
  if (name === 'admin_cancel_ride') {
    if (!need('rides.cancel')) return err('Your role cannot do this');
    if (why.length < 10) return err('Write a reason of at least 10 characters');
    if (why.length > 300) return err('Keep the reason under 300 characters');
    if (['completed', 'cancelled'].includes(r.status)) return err('Ride already finished');
    const res = rideUpdate(r, { status: 'cancelled', cancelled_by: 'admin', cancel_reason: why });
    logEvent(r.id, 'admin', 'cancelled', null, { reason: why });
    return { data: { id: r.id, status: res.data.status }, error: null };
  }
  // admin_reveal_ride_contact
  const who = String(args.p_who);
  if (!['rider', 'driver', 'trusted_contact'].includes(who)) return err('Unknown contact');
  if (!need('reveal.contact')) return err('Your role cannot see this');
  if (why.length < 10) return err('Write a reason of at least 10 characters');
  return { data: (who === 'rider' ? profileOf(r.rider_id)?.phone : who === 'driver' ? profileOf(r.driver_id)?.phone : r.trusted_contact_phone) ?? null, error: null };
}

// ---------- Admin Passengers (016_admin_passengers.sql), mirrored for the preview. Sample data only. ----------
function adminPassengers(name: string, args: Row) {
  const perms: string[] = OWNER_PERMISSIONS; // the demo admin is an owner
  const need = (p: string) => perms.includes(p);
  if (!need('people.view')) return err('Admins only');
  const riders = db.profiles.filter((p) => p.role === 'rider');
  const isNew = (p: Profile) => Date.now() - new Date((p as Row).created_at).getTime() < 7 * 86400e3;
  const isLow = (p: Profile) => (p.rating_count ?? 0) >= 3 && Number(p.rating_avg) < 3.5;
  const completed = (id: string) => db.rides.filter((r) => r.rider_id === id && r.status === 'completed').length;
  if (name === 'admin_passengers_list') {
    const tab = String(args.p_tab ?? 'all');
    if (!['all', 'new', 'low', 'blocked'].includes(tab)) return err('Unknown tab');
    const q = String(args.p_search ?? '').trim();
    if (q.length > 80) return err('Search is too long');
    const digits = /^[0-9 +()-]+$/.test(q) ? q.replace(/\D/g, '').replace(/^0+/, '') : null;
    if (digits != null && digits.length < 8) return err('Type at least 8 digits of the phone number');
    const page = Math.max(1, Number(args.p_page) || 1);
    const f = riders.filter((p) => !q || (digits == null ? p.full_name.toLowerCase().includes(q.toLowerCase()) : p.phone.replace(/\D/g, '').endsWith(digits)));
    const match = f.filter((p) => tab === 'all' || (tab === 'new' && isNew(p)) || (tab === 'low' && isLow(p)) || (tab === 'blocked' && p.blocked))
      .sort((a, b) => new Date((b as Row).created_at).getTime() - new Date((a as Row).created_at).getTime());
    const rows = match.slice((page - 1) * 25, page * 25).map((p) => ({ id: p.id, full_name: p.full_name, phone_masked: maskPhone(p.phone),
      created_at: (p as Row).created_at, blocked: p.blocked, rating_avg: p.rating_avg ?? null, rating_count: p.rating_count ?? 0, trips_completed: completed(p.id) }));
    return { data: { rows, total: match.length, page, per_page: 25,
      counts: { all: f.length, new: f.filter(isNew).length, low: f.filter(isLow).length, blocked: f.filter((p) => p.blocked).length } }, error: null };
  }
  const p = riders.find((x) => x.id === args.p_user);
  if (!p) return err('Passenger not found');
  if (name === 'admin_passenger_detail') {
    const mine = db.rides.filter((r) => r.rider_id === p.id).sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    const cur = mine.find((r) => ['requested', 'accepted', 'arrived', 'in_progress'].includes(r.status));
    return { data: {
      id: p.id, full_name: p.full_name, phone_masked: maskPhone(p.phone), created_at: (p as Row).created_at, blocked: p.blocked,
      rating_avg: p.rating_avg ?? null, rating_count: p.rating_count ?? 0, trips_completed: completed(p.id),
      trips_cancelled_by_her: mine.filter((r) => r.status === 'cancelled' && r.cancelled_by === 'rider').length,
      current_ride: cur ? { id: cur.id, code: cur.code, status: cur.status } : null,
      rides: mine.slice(0, 20).map((r) => ({ id: r.id, code: r.code, status: r.status, created_at: r.created_at, pickup_area: r.pickup_area ?? 'Pickup',
        dropoff_area: r.dropoff_area ?? 'Drop-off', fare: r.fare ?? r.offered_fare, agreed: r.fare != null,
        driver_name: firstName(profileOf(r.driver_id)?.full_name), cancelled_by: r.cancelled_by ?? null })),
      ratings: db.ratings.filter((g) => g.ratee_id === p.id).map((g) => ({ stars: g.stars, comment: g.comment ?? null, at: g.created_at,
        driver_name: firstName(profileOf(g.rater_id)?.full_name), ride_id: g.ride_id, ride_code: db.rides.find((r) => r.id === g.ride_id)?.code ?? '' })),
      incidents: need('safety.view') ? db.incidents.filter((i) => i.reporter_id === p.id || db.rides.some((r) => r.id === i.ride_id && r.rider_id === p.id))
        .map((i) => ({ id: i.id, kind: i.kind, status: i.status, created_at: i.created_at, by_her: i.reporter_id === p.id,
          ride_code: db.rides.find((r) => r.id === i.ride_id)?.code ?? null })) : null,
      history: demoAccountActions.filter((a) => a.user_id === p.id).slice().reverse().map(({ action, reason, by, at }) => ({ action, reason, by, at })),
    }, error: null };
  }
  const why = String(args.p_reason ?? '').trim();
  if (name === 'admin_set_blocked') {
    if (!need('users.block')) return err('Your role cannot do this');
    if (why.length < 10) return err('Write a reason of at least 10 characters');
    if (why.length > 300) return err('Keep the reason under 300 characters');
    const to = !!args.p_blocked;
    if (p.blocked === to) return err(`${firstName(p.full_name)} is already ${to ? 'blocked' : 'active'}`);
    if (to && db.rides.some((r) => r.rider_id === p.id && ['accepted', 'arrived', 'in_progress'].includes(r.status)))
      return err('She has a ride under way. Wait until it ends, or cancel it on the ride page first');
    let n = 0;
    if (to) for (const r of db.rides.filter((x) => x.rider_id === p.id && x.status === 'requested')) {
      rideUpdate(r, { status: 'cancelled', cancelled_by: 'admin', cancel_reason: why });
      logEvent(r.id, 'admin', 'cancelled', null, { reason: why });
      n++;
    }
    p.blocked = to;
    demoAccountActions.push({ user_id: p.id, action: to ? 'block' : 'unblock', reason: why, by: firstName(profileOf(me)?.full_name) ?? 'Admin', at: new Date().toISOString() });
    emit('profiles', 'UPDATE', p as Row);
    return { data: { id: p.id, blocked: to, cancelled_requests: n }, error: null };
  }
  // admin_reveal_passenger_phone
  if (!need('reveal.contact')) return err('Your role cannot see this');
  if (why.length < 10) return err('Write a reason of at least 10 characters');
  return { data: p.phone ?? null, error: null };
}

// ---------- System Settings (019_admin_settings.sql), mirrored for the preview. Sample data only. ----------
const lowRated = (d: Driver) => {
  const p = profileOf(d.id);
  return d.status === 'approved' && (p?.rating_count ?? 0) >= 3 && Number(p?.rating_avg) < 3.5;
};
const PRICE_SKIP = ['id', 'version', 'currency', 'updated_at', 'updated_by'];
function priceDiff(a: Row, b: Row) {
  const out: Row = {};
  for (const k of Object.keys(b)) if (!PRICE_SKIP.includes(k) && JSON.stringify(a?.[k]) !== JSON.stringify(b[k])) out[k] = { from: a?.[k] ?? null, to: b[k] };
  return out;
}
function adminSettings(name: string, args: Row) {
  const perms = OWNER_PERMISSIONS; // the demo admin is an owner
  const c = db.pricing_config[0];
  if (name === 'admin_settings') {
    return { data: { config: { ...c, updated_by: undefined }, updated_by_name: firstName(profileOf(c.updated_by)?.full_name),
      market: { open_requests: db.rides.filter((r) => r.status === 'requested').length,
        online_drivers: db.drivers.filter((x) => x.status === 'approved' && x.is_online).length },
      can_edit: { pricing: perms.includes('settings.pricing'), commission: perms.includes('settings.commission') } }, error: null };
  }
  if (name === 'admin_pricing_history') {
    const page = Math.max(1, Number(args.p_page) || 1);
    const hist = [...db.pricing_config_history].sort((a, b) => b.version - a.version);
    return { data: { rows: hist.slice((page - 1) * 20, page * 20).map((h) => {
      const prev = db.pricing_config_history.filter((x) => x.version < h.version).sort((a, b) => b.version - a.version)[0];
      return { version: h.version, changed_at: h.changed_at, reason: h.reason ?? null, restored_from: h.restored_from ?? null,
        changed_by_name: firstName(profileOf(h.changed_by)?.full_name), is_live: h.version === c.version,
        changes: prev ? priceDiff(prev.settings, h.settings) : {}, differs_from_live: priceDiff(c, { ...c, ...h.settings }) };
    }), total: hist.length, page, per_page: 20 }, error: null };
  }
  // admin_update_pricing / admin_restore_pricing
  let changes: Row = args.changes ?? {};
  if (name === 'admin_restore_pricing') {
    const h = db.pricing_config_history.find((x) => x.version === Number(args.p_version));
    if (!h) return err('Version not found');
    changes = {};
    for (const k of Object.keys(h.settings)) if (!PRICE_SKIP.includes(k) && JSON.stringify(h.settings[k]) !== JSON.stringify(c[k])) changes[k] = h.settings[k];
    if (!Object.keys(changes).length) return err(`The live settings already match version ${args.p_version}`);
  }
  if (!Object.keys(changes).length) return err('Nothing to change');
  for (const k of Object.keys(changes)) if (PRICE_SKIP.includes(k) || !(k in DEFAULT_PRICING)) return err(`Unknown setting: ${k}`);
  const why = String(args.reason ?? '').trim();
  if (why.length < 10) return err('Write a reason of at least 10 characters');
  if (why.length > 300) return err('Keep the reason under 300 characters');
  if (Number(args.expected_version) !== c.version) return err('Someone else changed the settings a moment ago. Reload to see their change, then try again.');
  const merged = { ...c, ...changes };
  const problems = validatePricingConfig(merged as PricingConfig);
  if (Number(merged.min_fare) < 15) problems.push('Short-trip minimum must be at least N$15');
  if (problems.length) return err(problems.join('. '));
  const d = priceDiff(c, merged);
  if (!Object.keys(d).length) return err('Nothing changed');
  Object.assign(c, changes, { version: c.version + 1, updated_at: new Date().toISOString(), updated_by: me });
  db.pricing_config_history.push({ id: db.pricing_config_history.length + 1, version: c.version, settings: { ...c }, changed_by: me,
    changed_at: c.updated_at, reason: why, restored_from: name === 'admin_restore_pricing' ? Number(args.p_version) : null });
  emit('pricing_config', 'UPDATE', c);
  return { data: { version: c.version, changes: d }, error: null };
}

// ---------- Payments & Finance (018_admin_finance.sql), mirrored for the preview. Sample data only. ----------
function adminFinance(name: string, args: Row) {
  const t = (x: string | null | undefined) => (x ? new Date(x).getTime() : NaN);
  const from = args.p_from ? t(args.p_from) : null;
  const to = args.p_to ? t(args.p_to) : null;
  if (name === 'admin_finance_export' && (from == null || to == null)) return err('Choose a period to download');
  if (from != null && to != null && (!(to > from) || to - from > 400 * 86400e3)) return err('Choose a valid period');
  const earn = (r: Ride) => r.driver_earnings ?? r.fare ?? 0;
  const round = (n: number) => Math.round(n * 100) / 100;
  const done = db.rides.filter((r) => r.status === 'completed' && r.fare != null).filter((r) => {
    const at = t(doneAt(r));
    return (from == null || at >= from) && (to == null || at < to);
  }).sort((a, b) => t(doneAt(b)) - t(doneAt(a)));
  const nameOf = (id?: string | null) => (id ? profileOf(id)?.full_name ?? null : null);
  const q = String(args.p_search ?? '').trim().toLowerCase();
  const page = Math.max(1, Number(args.p_page) || 1);
  if (name === 'admin_finance_summary') {
    const by: Row = {};
    for (const r of done) {
      const m = (by[r.payment_method] ??= { trips: 0, trip_value: 0 });
      m.trips += 1;
      m.trip_value = round(m.trip_value + (r.fare ?? 0));
    }
    return { data: {
      trips: done.length, trip_value: round(done.reduce((n, r) => n + (r.fare ?? 0), 0)), commission_owed: round(done.reduce((n, r) => n + commission(r), 0)),
      driver_earnings: round(done.reduce((n, r) => n + earn(r), 0)), paid_trips: done.filter((r) => r.paid).length,
      unpaid_trips: done.filter((r) => !r.paid).length, unpaid_value: round(done.filter((r) => !r.paid).reduce((n, r) => n + (r.fare ?? 0), 0)),
      by_method: by, as_of: new Date().toISOString(),
    }, error: null };
  }
  const match = (r: Ride) => !q || r.code.toLowerCase().includes(q) || [nameOf(r.rider_id), nameOf(r.driver_id)].some((x) => x?.toLowerCase().includes(q));
  if (name === 'admin_finance_trips') {
    if (!['unpaid', 'paid', 'all'].includes(args.p_tab)) return err('Unknown tab');
    const base = done.filter((r) => (!args.p_payment || r.payment_method === args.p_payment) && match(r));
    const rows = base.filter((r) => args.p_tab === 'all' || (args.p_tab === 'paid') === !!r.paid);
    return { data: {
      rows: rows.slice((page - 1) * 25, page * 25).map((r) => ({ id: r.id, code: r.code, completed_at: doneAt(r), rider_name: firstName(nameOf(r.rider_id)),
        driver_id: r.driver_id, driver_name: firstName(nameOf(r.driver_id)), payment_method: r.payment_method, fare: r.fare,
        commission_pct: r.commission_pct ?? null, commission: round(commission(r)), driver_earnings: earn(r), paid: !!r.paid, paid_at: (r as Row).paid_at ?? null })),
      total: rows.length, page, per_page: 25,
      counts: { unpaid: base.filter((r) => !r.paid).length, paid: base.filter((r) => r.paid).length, all: base.length },
    }, error: null };
  }
  if (name === 'admin_driver_statements') {
    const per = new Map<string, Row>();
    for (const r of done) {
      if (!r.driver_id) continue;
      const full = nameOf(r.driver_id) ?? 'Driver';
      if (q && !full.toLowerCase().includes(q)) continue;
      const x = per.get(r.driver_id) ?? { driver_id: r.driver_id, driver_name: full, trips: 0, trip_value: 0, commission_owed: 0, driver_earnings: 0, unpaid_trips: 0, last_trip: doneAt(r) };
      x.trips += 1;
      x.trip_value = round(x.trip_value + (r.fare ?? 0));
      x.commission_owed = round(x.commission_owed + commission(r));
      x.driver_earnings = round(x.driver_earnings + earn(r));
      if (!r.paid) x.unpaid_trips += 1;
      if (t(doneAt(r)) > t(x.last_trip)) x.last_trip = doneAt(r);
      per.set(r.driver_id, x);
    }
    const rows = [...per.values()].sort((a, b) => b.commission_owed - a.commission_owed);
    return { data: { rows: rows.slice((page - 1) * 25, page * 25), total: rows.length, page, per_page: 25 }, error: null };
  }
  // admin_finance_export: oldest first, like the database
  return { data: done.slice(0, 5000).reverse().map((r) => ({ code: r.code, completed_at: doneAt(r), rider: firstName(nameOf(r.rider_id)),
    driver: firstName(nameOf(r.driver_id)), payment_method: r.payment_method, fare: r.fare, commission_pct: r.commission_pct ?? null,
    commission: round(commission(r)), driver_earnings: earn(r), paid: !!r.paid, paid_at: (r as Row).paid_at ?? null })), error: null };
}

const OWNER_PERMISSIONS = [
  'overview.view', 'live.view', 'rides.view', 'rides.cancel', 'people.view', 'drivers.review', 'drivers.suspend', 'users.block',
  'reveal.driver_docs', 'reveal.contact', 'safety.view', 'safety.manage', 'finance.view', 'finance.mark_paid', 'analytics.view',
  'notifications.send', 'settings.pricing', 'settings.commission', 'admins.manage', 'audit.view',
];

// ---------- Admin Overview (012_admin_overview.sql), mirrored for the preview. Sample data only. ----------
const WINDHOEK_MS = 2 * 3600e3; // Africa/Windhoek is UTC+2 all year
const ACTIVE = ['requested', 'accepted', 'arrived', 'in_progress'];
const doneAt = (r: Ride) => (r.status === 'completed' ? r.completed_at ?? r.created_at : null);
const commission = (r: Ride) => (r.fare ?? 0) - (r.driver_earnings ?? r.fare ?? 0);
// Sample drivers keep sending positions while the preview is open: Maria every few seconds, Hilma's phone went quiet
// 3 minutes ago (so the Live Operations page shows a driver with no recent position).
function demoHeartbeat() {
  for (const x of db.drivers) {
    if (x.id === IDS.maria) x.location_at = ago(0.3);
    if (x.id === IDS.hilma) x.location_at = ago(3);
  }
}
// ---------- Admin Users & Permissions (020_admin_users.sql), mirrored for the preview. Sample data only. ----------
// Sample admins and sample audit rows. Nobody here is a real person, and none of these accounts can sign in.
type DemoAdmin = { user_id: string; full_name: string; email: string; role: string; active: boolean; blocked: boolean; mfa_set_up: boolean;
  last_sign_in_at: string | null; added_at: string; added_by: string | null; updated_at: string };
const demoAdmins: DemoAdmin[] = [
  { user_id: IDS.admin, full_name: 'Admin', email: 'admin@demo', role: 'owner', active: true, blocked: false, mfa_set_up: true,
    last_sign_in_at: ago(2), added_at: ago(60 * 24 * 60), added_by: null, updated_at: ago(60 * 24 * 60) },
  { user_id: 'u-adm-ops', full_name: 'Saima Nekongo', email: 'saima@demo', role: 'operations', active: true, blocked: false, mfa_set_up: true,
    last_sign_in_at: ago(60 * 3), added_at: ago(60 * 24 * 30), added_by: IDS.admin, updated_at: ago(60 * 24 * 30) },
  { user_id: 'u-adm-fin', full_name: 'Ndinelao Shipanga', email: 'ndinelao@demo', role: 'finance', active: true, blocked: false, mfa_set_up: false,
    last_sign_in_at: null, added_at: ago(60 * 5), added_by: IDS.admin, updated_at: ago(60 * 5) },
  { user_id: 'u-adm-sup', full_name: 'Rauha Amupolo', email: 'rauha@demo', role: 'support', active: false, blocked: false, mfa_set_up: true,
    last_sign_in_at: ago(60 * 24 * 9), added_at: ago(60 * 24 * 45), added_by: IDS.admin, updated_at: ago(60 * 24 * 8) },
];
// Sample accounts that signed up but are not admins yet (for "Add admin"). Not in Passengers: they are not riders.
const demoSignups: Record<string, string> = { 'tuyeni@demo': 'Tuyeni Kandjii' };
type DemoAudit = { id: number; at: string; admin_id: string | null; admin_role: string | null; action: string; target_type: string;
  target_id: string | null; reason: string | null; changes: Row | null };
const demoAudit: DemoAudit[] = [
  { id: 1, at: ago(60 * 24 * 45), admin_id: IDS.admin, admin_role: 'owner', action: 'admin.insert', target_type: 'admin_member', target_id: 'u-adm-sup',
    reason: 'Helps riders on WhatsApp in the evenings', changes: { role: { from: null, to: 'support' }, active: { from: null, to: true } } },
  { id: 2, at: ago(60 * 24 * 30), admin_id: IDS.admin, admin_role: 'owner', action: 'admin.insert', target_type: 'admin_member', target_id: 'u-adm-ops',
    reason: 'Runs day-to-day operations from January', changes: { role: { from: null, to: 'operations' }, active: { from: null, to: true } } },
  { id: 3, at: ago(60 * 24 * 12), admin_id: IDS.admin, admin_role: 'owner', action: 'profile.block', target_type: 'profile', target_id: IDS.eva,
    reason: 'Two drivers reported she refused to pay the agreed fare', changes: { blocked: { from: false, to: true } } },
  { id: 4, at: ago(60 * 24 * 10), admin_id: IDS.admin, admin_role: 'owner', action: 'profile.block', target_type: 'profile', target_id: IDS.eva,
    reason: 'Spoke to her by phone, she paid both drivers', changes: { blocked: { from: true, to: false } } },
  { id: 5, at: ago(60 * 24 * 8), admin_id: IDS.admin, admin_role: 'owner', action: 'admin.update', target_type: 'admin_member', target_id: 'u-adm-sup',
    reason: 'On study leave until February', changes: { active: { from: true, to: false } } },
  { id: 6, at: ago(60 * 24 * 2), admin_id: 'u-adm-ops', admin_role: 'operations', action: 'driver.status', target_type: 'driver', target_id: IDS.hilma,
    reason: 'Checked her papers at the office', changes: { status: { from: 'pending', to: 'approved' } } },
  { id: 7, at: ago(60 * 26), admin_id: IDS.admin, admin_role: 'owner', action: 'ride.reveal_trusted_contact', target_type: 'ride', target_id: 'r-past',
    reason: 'Rider asked us to confirm her contact got the trip link', changes: { field: 'trusted_contact_phone' } },
  { id: 8, at: ago(60 * 5), admin_id: IDS.admin, admin_role: 'owner', action: 'admin.insert', target_type: 'admin_member', target_id: 'u-adm-fin',
    reason: 'Does the monthly commission statements', changes: { role: { from: null, to: 'finance' }, active: { from: null, to: true } } },
];
const demoAdminName = (id: string | null) => (id == null ? 'SQL editor' : demoAdmins.find((a) => a.user_id === id)?.full_name ?? profileOf(id)?.full_name ?? null);
function demoLog(action: string, target_type: string, target_id: string | null, reason: string | null, changes: Row | null) {
  demoAudit.push({ id: demoAudit.length + 1, at: new Date().toISOString(), admin_id: me, admin_role: 'owner', action, target_type, target_id, reason, changes });
}
function adminUsersDemo(name: string, args: Row) {
  const reason = () => {
    const why = String(args.p_reason ?? '').trim();
    if (why.length < 10) return 'Write a reason of at least 10 characters';
    if (why.length > 300) return 'Keep the reason under 300 characters';
    return null;
  };
  const ROLES = ['owner', 'operations', 'safety', 'finance', 'support'];
  if (name === 'admin_users_list') {
    const tab = args.p_tab ?? 'active';
    if (tab !== 'active' && tab !== 'off') return err('Unknown tab');
    const q = String(args.p_search ?? '').trim().toLowerCase();
    const isOn = (a: DemoAdmin) => a.active;
    const rows = demoAdmins.filter((a) => (tab === 'active') === isOn(a))
      .filter((a) => !q || a.full_name.toLowerCase().includes(q) || a.email.includes(q))
      .sort((a, b) => Number(b.role === 'owner') - Number(a.role === 'owner') || a.full_name.localeCompare(b.full_name));
    const page = Math.max(1, Number(args.p_page) || 1);
    return { data: { rows: rows.slice((page - 1) * 25, page * 25).map((a) => ({ ...a, added_by: undefined,
      added_by_name: a.added_by ? firstName(demoAdminName(a.added_by)) : null, is_me: a.user_id === me })),
      total: rows.length, page, per_page: 25, counts: { active: demoAdmins.filter(isOn).length, off: demoAdmins.filter((a) => !isOn(a)).length } }, error: null };
  }
  if (name === 'admin_add_user') {
    if (!ROLES.includes(args.p_role)) return err('Unknown role');
    const bad = reason();
    if (bad) return err(bad);
    const email = String(args.p_email ?? '').trim().toLowerCase();
    const id = emails[email];
    if (!id && !demoSignups[email]) return err('No account uses this email. Ask the person to sign up in the app first.');
    if (demoAdmins.some((a) => a.email === email || a.user_id === id)) return err('This account is already an admin. Find it in the list (it may be switched off).');
    const p = id ? profileOf(id) : null;
    if (p?.role === 'driver' || db.drivers.some((x) => x.id === id)) return err('This is a driver account. Use a separate account for admin work.');
    if (id && db.rides.some((r) => r.rider_id === id || r.driver_id === id)) return err('This account has rides. Use a separate account for admin work.');
    if (p?.blocked) return err('This account is blocked.');
    const uidNew = id ?? `u-signup-${email.split('@')[0]}`;
    if (p) p.role = 'admin';
    const now = new Date().toISOString();
    demoAdmins.push({ user_id: uidNew, full_name: p?.full_name || demoSignups[email], email, role: args.p_role, active: true, blocked: false,
      mfa_set_up: false, last_sign_in_at: null, added_at: now, added_by: me, updated_at: now });
    demoLog('admin.insert', 'admin_member', uidNew, String(args.p_reason).trim(), { role: { from: null, to: args.p_role }, active: { from: null, to: true } });
    return { data: { user_id: uidNew, role: args.p_role }, error: null };
  }
  if (name === 'admin_set_user_role' || name === 'admin_set_user_active') {
    const bad = reason();
    if (bad) return err(bad);
    if (args.p_user === me) return err('You cannot change your own access. Ask another Owner.');
    const a = demoAdmins.find((x) => x.user_id === args.p_user);
    if (!a) return err('Admin not found');
    const otherOwner = demoAdmins.some((x) => x.user_id !== a.user_id && x.role === 'owner' && x.active && !x.blocked);
    if (name === 'admin_set_user_role') {
      if (!ROLES.includes(args.p_role)) return err('Unknown role');
      if (a.role === args.p_role) return err('This admin already has that role');
      if (a.role === 'owner' && !otherOwner) return err('This is the last active Owner. Make someone else an Owner first.');
      demoLog('admin.update', 'admin_member', a.user_id, String(args.p_reason).trim(), { role: { from: a.role, to: args.p_role } });
      a.role = args.p_role;
    } else {
      const on = !!args.p_active;
      if (on && a.active) return err('This admin is already on');
      if (!on && !a.active) return err('This admin is already switched off');
      if (!on && a.role === 'owner' && !otherOwner) return err('This is the last active Owner. Make someone else an Owner first.');
      demoLog('admin.update', 'admin_member', a.user_id, String(args.p_reason).trim(), { active: { from: a.active, to: on } });
      a.active = on;
    }
    a.updated_at = new Date().toISOString();
    return { data: { user_id: a.user_id }, error: null };
  }
  // admin_audit_list / admin_audit_export
  const t = (x: string | null | undefined) => (x ? new Date(x).getTime() : NaN);
  if (args.p_from && args.p_to && t(args.p_to) <= t(args.p_from)) return err('Choose a valid period');
  const q = String(args.p_search ?? '').trim().toLowerCase();
  const rows = demoAudit.filter((l) => (!args.p_admin || l.admin_id === args.p_admin) && (!args.p_target || l.target_type === args.p_target)
      && (!args.p_action || l.action.startsWith(args.p_action)) && (!args.p_from || t(l.at) >= t(args.p_from)) && (!args.p_to || t(l.at) < t(args.p_to))
      && (!q || (l.reason ?? '').toLowerCase().includes(q) || (l.target_id ?? '').toLowerCase().includes(q) || l.action.includes(q)))
    .sort((a, b) => t(b.at) - t(a.at) || b.id - a.id)
    .map((l) => ({ ...l, admin_name: demoAdminName(l.admin_id),
      target_name: ['admin_member', 'profile', 'driver'].includes(l.target_type) && l.target_id ? demoAdminName(l.target_id) : null }));
  if (name === 'admin_audit_export') {
    const out = rows.slice(0, 5000).map((l) => ({ ...l, admin_id: undefined, target_name: undefined }));
    demoLog('audit.export', 'admin_audit_log', null, null, { rows: out.length });
    return { data: out, error: null };
  }
  const page = Math.max(1, Number(args.p_page) || 1);
  return { data: { rows: rows.slice((page - 1) * 50, page * 50), total: rows.length, page, per_page: 50,
    admins: demoAdmins.map((a) => ({ id: a.user_id, name: a.full_name })).sort((a, b) => a.name.localeCompare(b.name)),
    targets: [...new Set(demoAudit.map((l) => l.target_type))].sort() }, error: null };
}

// ---------- Notifications (021_admin_notifications.sql), mirrored for the preview. Sample data only. ----------
// Nothing is pushed in the preview; messages land in the sample riders' and drivers' Messages cards.
type DemoBroadcast = { id: string; created_at: string; sent_by: string | null; sent_by_role: string; audience: string; title: string;
  body: string; reason: string; people: number; phones: number };
const demoBroadcasts: DemoBroadcast[] = [
  { id: 'b-1', created_at: ago(60 * 24 * 6), sent_by: 'u-adm-ops', sent_by_role: 'operations', audience: 'drivers_approved',
    title: 'New pickup spot at Grove Mall', body: 'Please use the taxi bay at the north entrance for Grove Mall pickups from Monday.',
    reason: 'Mall security asked us to stop using the main door', people: 2, phones: 0 },
];
const demoInbox: { id: string; user_id: string; broadcast_id: string; read_at: string | null }[] = [
  { id: 'm-1', user_id: IDS.maria, broadcast_id: 'b-1', read_at: null },
  { id: 'm-2', user_id: IDS.hilma, broadcast_id: 'b-1', read_at: ago(60 * 24 * 5) },
];
function demoAudience(group: string): string[] | null {
  const ok = (id: string) => !profileOf(id)?.blocked;
  const soon = Date.now() + 30 * 864e5;
  const exp = (d: Driver) => (['licence_expiry', 'permit_expiry', 'prdp_expiry', 'roadworthy_expiry', 'insurance_expiry'] as const)
    .some((k) => !d[k] || new Date(d[k] as string).getTime() < soon);
  if (group === 'riders') return db.profiles.filter((p) => p.role === 'rider' && !p.blocked).map((p) => p.id);
  const drivers = db.drivers.filter((d) => profileOf(d.id)?.role === 'driver' && ok(d.id));
  if (group === 'drivers') return drivers.map((d) => d.id);
  if (group === 'drivers_approved') return drivers.filter((d) => d.status === 'approved').map((d) => d.id);
  if (group === 'drivers_pending') return drivers.filter((d) => d.status === 'pending').map((d) => d.id);
  if (group === 'drivers_expiring') return drivers.filter((d) => d.status !== 'suspended' && exp(d)).map((d) => d.id);
  return null;
}
const DEMO_LINK = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|na|co|io|me|ly|app|link|info|biz|xyz|za|page|site|online|gl|gd|to)\b)/i;
function adminNotifyDemo(name: string, args: Row) {
  const phones = (ids: string[]) => new Set(db.push_tokens.filter((x) => ids.includes(x.user_id)).map((x) => x.user_id)).size;
  const lastHour = () => demoBroadcasts.filter((b) => b.sent_by === me && Date.now() - new Date(b.created_at).getTime() < 3600e3).length;
  if (name === 'admin_notify_preview') {
    const ids = demoAudience(args.p_group);
    if (!ids) return err('Unknown group');
    return { data: { group: args.p_group, people: ids.length, phones: phones(ids), sent_last_hour: lastHour() }, error: null };
  }
  if (name === 'admin_notify_send') {
    const why = String(args.p_reason ?? '').trim(), t = String(args.p_title ?? '').trim(), b = String(args.p_body ?? '').trim();
    if (why.length < 10) return err('Write a reason of at least 10 characters');
    if (why.length > 300) return err('Keep the reason under 300 characters');
    if (t.length < 3) return err('Write a title of at least 3 characters');
    if (t.length > 60) return err('Keep the title under 60 characters');
    if (b.length < 10) return err('Write a message of at least 10 characters');
    if (b.length > 240) return err('Keep the message under 240 characters');
    if (DEMO_LINK.test(`${t} ${b}`)) return err('Web links are not allowed in messages');
    if (lastHour() >= 5) return err('You can send 5 messages an hour. Try again later.');
    const ids = demoAudience(args.p_group);
    if (!ids) return err('Unknown group');
    if (Number(args.p_expected_people) !== ids.length) return err(`The group changed since you checked it (now ${ids.length} people). Check it again before sending.`);
    if (!ids.length) return err('Nobody is in this group');
    const id = `b-${uid()}`;
    demoBroadcasts.push({ id, created_at: new Date().toISOString(), sent_by: me, sent_by_role: 'owner', audience: args.p_group, title: t, body: b,
      reason: why, people: ids.length, phones: phones(ids) });
    for (const u of ids) demoInbox.push({ id: `m-${uid()}`, user_id: u, broadcast_id: id, read_at: null });
    demoLog('notify.send', 'broadcast', id, why, { group: args.p_group, people: ids.length, phones: phones(ids), title: t });
    return { data: { id, people: ids.length, phones: phones(ids) }, error: null };
  }
  // admin_notify_history
  const page = Math.max(1, Number(args.p_page) || 1);
  const rows = [...demoBroadcasts].sort((a, b) => b.created_at.localeCompare(a.created_at));
  return { data: { rows: rows.slice((page - 1) * 20, page * 20).map((b) => ({ ...b, sent_by: undefined, sent_by_name: demoAdminName(b.sent_by),
    read: demoInbox.filter((m) => m.broadcast_id === b.id && m.read_at).length })), total: rows.length, page, per_page: 20 }, error: null };
}
// ---------- Analytics & Reports (022_admin_analytics.sql), mirrored for the preview. Sample data only. ----------
function adminAnalyticsDemo(name: string, args: Row) {
  const perms: string[] = OWNER_PERMISSIONS; // the demo admin is an owner
  const need = (p: string) => perms.includes(p);
  const report = name === 'admin_analytics_export' ? String(args.p_report ?? '') : name.replace('admin_analytics_', '');
  if (!['demand', 'service', 'pricing', 'people'].includes(report)) return err('Unknown report');
  const t = (x: string | null | undefined) => (x ? new Date(x).getTime() : NaN);
  const from = t(args.p_from), to = t(args.p_to);
  if (Number.isNaN(from) || Number.isNaN(to)) return err('Choose a period');
  if (!(to > from)) return err('The end of the period is before the start');
  if (to - from > 400 * 86400e3) return err('Choose at most 400 days');
  if (from > Date.now()) return err('The period starts in the future');
  const inP = (x: string | null | undefined) => t(x) >= from && t(x) < to;
  const rides = db.rides.filter((r) => inP(r.created_at)) as (Ride & Row)[];
  const done = rides.filter((r) => r.status === 'completed');
  const local = (x: string) => new Date(t(x) + WINDHOEK_MS);
  const area = (a: string | null | undefined) => (a ?? '').trim() || 'Area not known';
  const fold = <T extends { name: string; n: number }>(rows: T[], add: (a: T, b: T) => T, by: (r: T) => number = (r) => r.n) => {
    const ranked = [...rows].sort((a, b) => by(b) - by(a) || a.name.localeCompare(b.name));
    const kept = ranked.filter((r, i) => r.n >= 3 && i < 10).map((r) => ({ ...r, other: false }));
    const rest = ranked.filter((r, i) => !(r.n >= 3 && i < 10));
    return rest.length ? [...kept, { ...rest.slice(1).reduce(add, rest[0]), name: 'Other', other: true }] : kept;
  };
  const places = (key: (r: Ride & Row) => string) => {
    const g = new Map<string, { name: string; n: number; c: number }>();
    for (const r of rides) {
      const k = key(r);
      const x = g.get(k) ?? { name: k, n: 0, c: 0 };
      x.n++; if (r.status === 'completed') x.c++;
      g.set(k, x);
    }
    return fold([...g.values()], (a, b) => ({ name: 'Other', n: a.n + b.n, c: a.c + b.c }))
      .map((x) => ({ name: x.name, requests: x.n, completed: x.c, other: x.other }));
  };
  const q = (v: number[], p: number) => {
    const s = [...v].sort((a, b) => a - b);
    if (!s.length) return null;
    const pos = (s.length - 1) * p, lo = Math.floor(pos);
    return Math.round((s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (pos - lo)) * 10) / 10;
  };
  const minutes = (v: number[]) => { const ok = v.filter((x) => Number.isFinite(x) && x >= 0); return { trips: ok.length, median: q(ok, 0.5), p90: q(ok, 0.9) }; };
  const offersOf = (id: string) => db.ride_offers.filter((o) => o.ride_id === id);
  const asOf = new Date().toISOString();
  let data: Row;
  if (report === 'demand') {
    const grid = new Map<string, Row>();
    for (const r of rides) {
      const d = local(r.created_at), day = ((d.getUTCDay() + 6) % 7) + 1, hour = d.getUTCHours();
      const c = grid.get(`${day}-${hour}`) ?? { day, hour, requests: 0, completed: 0 };
      c.requests++; if (r.status === 'completed') c.completed++;
      grid.set(`${day}-${hour}`, c);
    }
    data = {
      totals: { requests: rides.length, completed: done.length, cancelled: rides.filter((r) => r.status === 'cancelled').length,
        scheduled: rides.filter((r) => r.scheduled_at).length },
      grid: [...grid.values()].sort((a, b) => a.day - b.day || a.hour - b.hour),
      pickup_areas: places((r) => area(r.pickup_area)), dropoff_areas: places((r) => area(r.dropoff_area)),
      routes: places((r) => `${area(r.pickup_area)} → ${area(r.dropoff_area)}`), as_of: asOf,
    };
  } else if (report === 'service') {
    const now = rides.filter((r) => !r.scheduled_at);
    const first = (r: Ride) => Math.min(...offersOf(r.id).map((o) => t(o.created_at)));
    const cancels = new Map<string, Row>();
    for (const r of rides.filter((x) => x.status === 'cancelled')) {
      const by = r.cancelled_by ?? 'system', stage = !r.accepted_at ? 'before_driver' : !r.started_at ? 'before_pickup' : 'during_trip';
      const c = cancels.get(`${by}-${stage}`) ?? { by, stage, trips: 0 };
      c.trips++; cancels.set(`${by}-${stage}`, c);
    }
    const unit = to - from <= 62 * 86400e3 ? 'day' : 'week';
    const startOf = (ms: number) => {
      const d = new Date(ms + WINDHOEK_MS);
      const day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - (unit === 'week' ? ((d.getUTCDay() + 6) % 7) * 86400e3 : 0);
      return day - WINDHOEK_MS;
    };
    const trend: Row[] = [];
    for (let b = startOf(from); b <= startOf(to - 1); b += (unit === 'day' ? 1 : 7) * 86400e3) {
      const inB = rides.filter((r) => startOf(t(r.created_at)) === b);
      trend.push({ at: new Date(b).toISOString(), requests: inB.length, completed: inB.filter((r) => r.status === 'completed').length });
    }
    data = {
      funnel: { requested: rides.length, got_offer: rides.filter((r) => offersOf(r.id).length).length,
        driver_chosen: rides.filter((r) => r.accepted_at).length, completed: done.length,
        still_open: rides.filter((r) => !['completed', 'cancelled'].includes(r.status)).length },
      cancellations: [...cancels.values()].sort((a, b) => `${a.by}${a.stage}`.localeCompare(`${b.by}${b.stage}`)),
      waits: {
        to_first_offer: minutes(now.map((r) => (first(r) - t(r.created_at)) / 60000)),
        to_driver_chosen: minutes(now.map((r) => (t(r.accepted_at) - t(r.created_at)) / 60000)),
        pickup: minutes(now.map((r) => (t(r.started_at) - t(r.accepted_at)) / 60000)),
        trip: minutes(rides.map((r) => (t(r.completed_at) - t(r.started_at)) / 60000)),
      },
      unit, trend, as_of: asOf,
    };
  } else if (report === 'pricing') {
    const priced = rides.filter((r) => r.fare != null && Number(r.recommended_fare) > 0);
    const rec = (r: Row) => Number(r.recommended_fare);
    const counts = rides.map((r) => offersOf(r.id).length);
    const counters = rides.map((r) => offersOf(r.id).reduce((a, o) => a + (o.counter_count ?? 0), 0));
    const byArea = new Map<string, { name: string; n: number; v: number; c: number }>();
    for (const r of done.filter((x) => x.fare != null)) {
      const k = area(r.pickup_area), x = byArea.get(k) ?? { name: k, n: 0, v: 0, c: 0 };
      x.n++; x.v += r.fare!; x.c += commission(r); byArea.set(k, x);
    }
    const areas = fold([...byArea.values()], (a, b) => ({ name: 'Other', n: a.n + b.n, v: a.v + b.v, c: a.c + b.c }), (r) => r.v);
    const r2 = (n: number) => Math.round(n * 100) / 100;
    data = {
      vs_recommended: { trips: priced.length, below: priced.filter((r) => r.fare! < rec(r) * 0.98).length,
        at: priced.filter((r) => r.fare! >= rec(r) * 0.98 && r.fare! <= rec(r) * 1.02).length, above: priced.filter((r) => r.fare! > rec(r) * 1.02).length,
        median_fare: q(priced.map((r) => r.fare!), 0.5), median_recommended: q(priced.map(rec), 0.5),
        median_diff_pct: q(priced.map((r) => (r.fare! / rec(r) - 1) * 100), 0.5) },
      offers: { requests: rides.length, offers: counts.reduce((a, b) => a + b, 0),
        per_request: { '0': counts.filter((n) => n === 0).length, '1': counts.filter((n) => n === 1).length, '2': counts.filter((n) => n === 2).length,
          '3': counts.filter((n) => n === 3).length, '4+': counts.filter((n) => n >= 4).length },
        with_counter: counters.filter((n) => n > 0).length, counters: counters.reduce((a, b) => a + b, 0),
        rider_raised: rides.filter((r) => (r.offer_changes ?? 0) > 0).length },
      money: need('finance.view') ? { trip_value: r2(areas.reduce((a, x) => a + x.v, 0)), commission_owed: r2(areas.reduce((a, x) => a + x.c, 0)),
        trips: areas.reduce((a, x) => a + x.n, 0),
        by_area: areas.map((x) => ({ name: x.name, trips: x.n, trip_value: r2(x.v), commission_owed: r2(x.c), other: x.other })) } : null,
      money_allowed: need('finance.view'), as_of: asOf,
    };
  } else {
    const weekStart = (ms: number) => { const d = new Date(ms + WINDHOEK_MS); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - ((d.getUTCDay() + 6) % 7) * 86400e3 - WINDHOEK_MS; };
    const weekly: Row[] = [];
    for (let w = weekStart(from); w <= weekStart(to - 1); w += 7 * 86400e3) {
      const inW = (x: string | null | undefined) => inP(x) && weekStart(t(x)) === w;
      weekly.push({ week: new Date(w).toISOString(), riders: db.profiles.filter((p) => p.role === 'rider' && inW((p as Row).created_at)).length,
        drivers: db.drivers.filter((d) => inW((d as Row).created_at)).length, approved: db.drivers.filter((d) => inW((d as Row).approved_at)).length });
    }
    const per = new Map<string, number>();
    for (const r of done) if (r.driver_id) per.set(r.driver_id, (per.get(r.driver_id) ?? 0) + 1);
    const riders = new Map<string, { n: number; c: number }>();
    for (const r of rides) { const x = riders.get(r.rider_id) ?? { n: 0, c: 0 }; x.n++; if (r.status === 'completed') x.c++; riders.set(r.rider_id, x); }
    const rated = (role: string) => {
      const g = db.ratings.filter((x) => inP(x.created_at) && profileOf(x.ratee_id)?.role === role);
      return { count: g.length, average: g.length ? Math.round((g.reduce((a, x) => a + x.stars, 0) / g.length) * 100) / 100 : null, low: g.filter((x) => x.stars <= 2).length };
    };
    const inc = db.incidents.filter((i) => inP(i.created_at));
    data = {
      weekly,
      drivers: { active: per.size, approved_now: db.drivers.filter((d) => d.status === 'approved').length,
        trips_per_active: per.size ? Math.round((done.length / per.size) * 10) / 10 : null, median_trips: q([...per.values()], 0.5) },
      riders: { requested: riders.size, rode: [...riders.values()].filter((x) => x.c >= 1).length, repeat: [...riders.values()].filter((x) => x.c >= 2).length },
      ratings: { drivers: rated('driver'), riders: rated('rider') },
      safety: need('safety.view') ? { sos: inc.filter((i) => i.kind === 'sos').length, reports: inc.filter((i) => i.kind === 'report').length,
        completed_trips: done.length, per_1000_trips: done.length ? Math.round((inc.length * 1000 / done.length) * 10) / 10 : null } : null,
      safety_allowed: need('safety.view'), as_of: asOf,
    };
  }
  if (name === 'admin_analytics_export') demoLog('analytics.export', 'analytics', report, null, { report, from: args.p_from, to: args.p_to });
  return { data, error: null };
}
function myMessagesDemo(name: string, args: Row) {
  if (name === 'mark_messages_read') {
    const ids: string[] = args.ids ?? [];
    let n = 0;
    for (const m of demoInbox) if (m.user_id === me && ids.includes(m.id) && !m.read_at) { m.read_at = new Date().toISOString(); n++; }
    return { data: n, error: null };
  }
  return { data: demoInbox.filter((m) => m.user_id === me).map((m) => {
    const b = demoBroadcasts.find((x) => x.id === m.broadcast_id)!;
    return { id: m.id, created_at: b.created_at, title: b.title, body: b.body, read_at: m.read_at };
  }).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 20), error: null };
}

function adminRpc(name: string, args: Row) {
  if (profileOf(me)?.role !== 'admin') return { data: null, error: { message: 'Admins only', code: '42501' } };
  demoHeartbeat();
  const t = (x: string | null | undefined) => (x ? new Date(x).getTime() : NaN);
  if (name === 'admin_overview' || name === 'admin_ride_series') {
    const from = t(args.p_from), to = t(args.p_to);
    if (!(to > from) || to - from > 400 * 86400e3) return err('Choose a valid period');
    const inP = (x: string | null | undefined) => t(x) >= from && t(x) < to;
    const done = db.rides.filter((r) => r.status === 'completed' && inP(doneAt(r)));
    if (name === 'admin_overview') {
      const req = db.rides.filter((r) => inP(r.created_at));
      return { data: {
        total_rides: req.length, completed_rides: req.filter((r) => r.status === 'completed').length,
        cancelled_rides: req.filter((r) => r.status === 'cancelled').length, open_rides: req.filter((r) => ACTIVE.includes(r.status)).length,
        active_rides: db.rides.filter((r) => ACTIVE.includes(r.status)).length,
        online_drivers: db.drivers.filter((d) => d.status === 'approved' && d.is_online && Date.now() - t(d.location_at) < 5 * 60000).length,
        approved_drivers: db.drivers.filter((d) => d.status === 'approved').length,
        registered_passengers: db.profiles.filter((p) => p.role === 'rider').length,
        new_passengers: db.profiles.filter((p) => p.role === 'rider' && inP((p as Row).created_at)).length,
        pending_verifications: db.drivers.filter((d) => d.status === 'pending').length,
        trip_value: done.reduce((n, r) => n + (r.fare ?? 0), 0), commission_owed: done.reduce((n, r) => n + commission(r), 0),
        paid_trips: done.filter((r) => r.paid).length, unpaid_trips: done.filter((r) => !r.paid).length,
        open_sos: db.incidents.filter((i) => i.kind === 'sos' && !i.resolved).length,
        open_reports: db.incidents.filter((i) => i.kind === 'report' && !i.resolved).length,
        from: args.p_from, to: args.p_to, as_of: new Date().toISOString(),
      }, error: null };
    }
    const step = to - from <= 2 * 86400e3 ? 3600e3 : 86400e3;
    const floor = (ms: number) => Math.floor((ms + WINDHOEK_MS) / step) * step - WINDHOEK_MS;
    const rows: Row[] = [];
    for (let b = floor(from); b <= floor(to - 1); b += step) {
      const inB = (x: string | null | undefined) => floor(t(x)) === b;
      const req = db.rides.filter((r) => inP(r.created_at) && inB(r.created_at));
      const fin = done.filter((r) => inB(doneAt(r)));
      rows.push({ bucket: new Date(b).toISOString(), requested: req.length, completed: req.filter((r) => r.status === 'completed').length,
        cancelled: req.filter((r) => r.status === 'cancelled').length, trip_value: fin.reduce((n, r) => n + (r.fare ?? 0), 0),
        commission_owed: fin.reduce((n, r) => n + commission(r), 0) });
    }
    return { data: rows, error: null };
  }
  if (name === 'admin_drivers_list' || name === 'admin_driver_detail' || name === 'admin_set_driver_status' || name === 'admin_reveal_driver')
    return adminDrivers(name, args);
  if (name.startsWith('admin_incident') || name === 'admin_reveal_incident_contact') return adminSafety(name, args);
  if (['admin_rides_list', 'admin_ride_detail', 'admin_cancel_ride', 'admin_reveal_ride_contact'].includes(name)) return adminRides(name, args);
  if (['admin_passengers_list', 'admin_passenger_detail', 'admin_set_blocked', 'admin_reveal_passenger_phone'].includes(name)) return adminPassengers(name, args);
  if (['admin_finance_summary', 'admin_finance_trips', 'admin_driver_statements', 'admin_finance_export'].includes(name)) return adminFinance(name, args);
  if (['admin_settings', 'admin_update_pricing', 'admin_pricing_history', 'admin_restore_pricing'].includes(name)) return adminSettings(name, args);
  if (['admin_users_list', 'admin_add_user', 'admin_set_user_role', 'admin_set_user_active', 'admin_audit_list', 'admin_audit_export'].includes(name))
    return adminUsersDemo(name, args);
  if (['admin_notify_preview', 'admin_notify_send', 'admin_notify_history'].includes(name)) return adminNotifyDemo(name, args);
  if (name.startsWith('admin_analytics_')) return adminAnalyticsDemo(name, args);
  if (name === 'admin_recent_activity') {
    const n = Math.min(Math.max(Number(args.p_limit) || 20, 1), 100);
    const trip = (r: Ride) => [r.pickup_area ?? 'pickup', r.dropoff_area ?? 'drop-off'].join(' to ');
    const rows: Row[] = [
      ...db.rides.map((r) => ({ at: r.created_at, kind: 'ride.requested', title: `Ride ${r.code} requested`, detail: trip(r), ref_type: 'ride', ref_id: r.id })),
      ...db.rides.filter(doneAt).map((r) => ({ at: doneAt(r), kind: 'ride.completed', title: `Ride ${r.code} completed`, detail: trip(r), ref_type: 'ride', ref_id: r.id })),
      ...db.negotiation_events.filter((e) => e.action === 'cancelled').map((e) => {
        const r = db.rides.find((x) => x.id === e.ride_id);
        return { at: e.created_at, kind: 'ride.cancelled', title: `Ride ${r?.code ?? ''} cancelled`, detail: `by ${e.actor_role}`, ref_type: 'ride', ref_id: e.ride_id };
      }),
      ...db.incidents.map((i) => ({ at: i.created_at, kind: `incident.${i.kind}`,
        title: `${i.kind === 'sos' ? 'SOS' : 'Report'} from ${firstName(profileOf(i.reporter_id)?.full_name) ?? 'a user'}`,
        detail: i.resolved ? 'Resolved' : 'Open', ref_type: 'incident', ref_id: String(i.id) })),
    ];
    return { data: rows.sort((a, b) => t(b.at) - t(a.at)).slice(0, n), error: null };
  }
  if (name === 'admin_live_board') {
    const d = (x: Driver) => x.status === 'approved' && x.is_online && x.lat != null && Date.now() - t(x.location_at) < 10 * 60000;
    const trip = (id: string) => db.rides.find((r) => r.driver_id === id && ['accepted', 'arrived', 'in_progress'].includes(r.status));
    const rr = (r: Ride) => r as Row;
    return { data: {
      drivers: db.drivers.filter(d).map((x) => {
        const r = trip(x.id);
        return { id: x.id, first_name: firstName(profileOf(x.id)?.full_name), lat: x.lat, lng: x.lng, location_at: x.location_at,
          stale: Date.now() - t(x.location_at) > 2 * 60000, ride_id: r?.id ?? null, ride_code: r?.code ?? null, ride_status: r?.status ?? null };
      }).sort((a, b) => String(a.first_name).localeCompare(String(b.first_name))),
      waiting: db.rides.filter((r) => r.status === 'requested' && rideTab(r) === 'active')
        .sort((a, b) => t(a.created_at) - t(b.created_at))
        .map((r) => ({ id: r.id, code: r.code, created_at: r.created_at, scheduled_at: r.scheduled_at ?? null,
          waiting_since: r.scheduled_at && t(r.scheduled_at) > t(r.created_at) ? r.scheduled_at : r.created_at,
          pickup_area: r.pickup_area ?? null, pickup_street: rr(r).pickup_street ?? null, dropoff_area: r.dropoff_area ?? null,
          lat: r.pickup_lat, lng: r.pickup_lng, rider_name: firstName(profileOf(r.rider_id)?.full_name), offered_fare: r.offered_fare,
          payment_method: r.payment_method, offers: db.ride_offers.filter((o) => o.ride_id === r.id && o.status === 'pending').length })),
      under_way: db.rides.filter((r) => ['accepted', 'arrived', 'in_progress'].includes(r.status))
        .map((r) => ({ id: r.id, code: r.code, status: r.status, pickup_area: r.pickup_area ?? null, dropoff_area: r.dropoff_area ?? null,
          lat: r.status === 'in_progress' ? null : r.pickup_lat, lng: r.status === 'in_progress' ? null : r.pickup_lng,
          rider_name: firstName(profileOf(r.rider_id)?.full_name), driver_id: r.driver_id, driver_name: firstName(profileOf(r.driver_id)?.full_name),
          since: r.status === 'in_progress' ? rr(r).started_at ?? rr(r).accepted_at ?? r.created_at : rr(r).accepted_at ?? r.created_at }))
        .sort((a, b) => t(a.since) - t(b.since)),
      as_of: new Date().toISOString(),
    }, error: null };
  }
  if (name === 'admin_live_map') {
    return { data: {
      drivers: db.drivers.filter((d) => d.status === 'approved' && d.is_online && d.lat != null && Date.now() - t(d.location_at) < 10 * 60000)
        .map((d) => ({ id: d.id, first_name: firstName(profileOf(d.id)?.full_name), lat: d.lat, lng: d.lng, location_at: d.location_at,
          on_trip: db.rides.some((r) => r.driver_id === d.id && ['accepted', 'arrived', 'in_progress'].includes(r.status)) })),
      pickups: db.rides.filter((r) => ['requested', 'accepted', 'arrived'].includes(r.status) && r.pickup_lat != null)
        .map((r) => ({ id: r.id, code: r.code, status: r.status, lat: r.pickup_lat, lng: r.pickup_lng })),
      as_of: new Date().toISOString(),
    }, error: null };
  }
  return err(`Unknown admin function ${name}`);
}

// ---------- Task D3: going online and location (mirrors 024_driver_online.sql) ----------
type Session = { driver_id: string; started_at: string; ended_at: string | null; end_reason: string | null };
const sessions: Session[] = [{ driver_id: IDS.maria, started_at: ago(135), ended_at: null, end_reason: null }];
const onRide = (id: string) => db.rides.some((r) => r.driver_id === id && ['accepted', 'arrived', 'in_progress'].includes(r.status));
const inNamibia = (lat: unknown, lng: unknown) =>
  typeof lat === 'number' && typeof lng === 'number' && lat >= -29.1 && lat <= -16.8 && lng >= 11.6 && lng <= 25.4;
function endSession(id: string, why: string) {
  for (const x of sessions) if (x.driver_id === id && !x.ended_at) Object.assign(x, { ended_at: new Date().toISOString(), end_reason: why });
}
function straightKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const r = (x: number) => (x * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}
function onlineRpc(name: string, args: Row): { data: unknown; error: { message: string } | null } | null {
  if (!['driver_go_online', 'driver_go_offline', 'driver_update_location', 'driver_online_today'].includes(name)) return null;
  if (!me) return err('Please sign in again');
  if (failing(name)) return err('Failed to fetch');
  const d = db.drivers.find((x) => x.id === me) as (Driver & Row) | undefined;
  const now = new Date().toISOString();
  if (name === 'driver_online_today') {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const mins = sessions.filter((x) => x.driver_id === me).reduce((sum, x) => {
      const a = Math.max(new Date(x.started_at).getTime(), start.getTime());
      const b = x.ended_at ? new Date(x.ended_at).getTime() : Date.now();
      return sum + Math.max(0, b - a) / 60000;
    }, 0);
    return { data: Math.round(mins), error: null };
  }
  if (!d) return name === 'driver_go_online'
    ? { data: { online: false, failed: [{ check: 'approved', message: 'Apply to drive first' }] }, error: null } : err('Driver not found');
  if (name === 'driver_go_online') {
    const failed: { check: string; message: string }[] = [];
    if (d.status !== 'approved') failed.push({ check: 'approved', message: d.status === 'pending' ? 'Your account is waiting for the team to check it' : 'Your account is paused. Contact the team.' });
    if (profileOf(me)?.blocked) failed.push({ check: 'account', message: 'Your account is blocked. Contact the team.' });
    const t = today10();
    const fmt = (x: string) => new Date(x).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    const docs = ([['taxi permit', d.permit_expiry], ['PrDP', d.prdp_expiry], ['roadworthy', d.roadworthy_expiry], ['insurance', d.insurance_expiry], ['driving licence', d.licence_expiry]] as const)
      .filter(([, v]) => !v || v < t).map(([k, v]) => (v ? `${k} expired ${fmt(v)}` : `${k} date missing`));
    if (docs.length) { const m = docs.join(', '); failed.push({ check: 'documents', message: m[0].toUpperCase() + m.slice(1) }); }
    if (args.p_lat == null || args.p_lng == null) failed.push({ check: 'location', message: 'Your phone did not share a location' });
    else if (!inNamibia(args.p_lat, args.p_lng)) failed.push({ check: 'location', message: 'Your location is outside Namibia' });
    else if (args.p_accuracy != null && args.p_accuracy > 200) failed.push({ check: 'location', message: `Your location is only accurate to ${Math.round(args.p_accuracy)} m. Move to an open place and try again.` });
    if (failed.length) return { data: { online: false, failed }, error: null };
    if (!d.is_online) sessions.push({ driver_id: d.id, started_at: now, ended_at: null, end_reason: null });
    Object.assign(d, { is_online: true, went_online_at: d.is_online ? d.went_online_at : now, lat: args.p_lat, lng: args.p_lng, location_at: now, location_accuracy: args.p_accuracy ?? null });
    emit('drivers', 'UPDATE', d);
    return { data: { online: true }, error: null };
  }
  if (name === 'driver_go_offline') {
    if (onRide(d.id)) return err('Finish or cancel your current ride before going offline');
    if (d.is_online) endSession(d.id, 'driver');
    Object.assign(d, { is_online: false, went_online_at: null, lat: null, lng: null, location_at: null, location_accuracy: null });
    emit('drivers', 'UPDATE', d);
    return { data: { online: false }, error: null };
  }
  // driver_update_location
  const riding = onRide(d.id);
  if (!d.is_online && !riding) return err('You are offline. Go online to share your location.');
  if (d.is_online && !riding && !eligible(d.id)) {
    endSession(d.id, 'not_eligible');
    Object.assign(d, { is_online: false, went_online_at: null, lat: null, lng: null, location_at: null });
    emit('drivers', 'UPDATE', d);
    return { data: { saved: false, reason: 'not_eligible', online: false }, error: null };
  }
  if (!inNamibia(args.p_lat, args.p_lng)) return err('This location is outside Namibia');
  if (d.location_at && Date.now() - new Date(d.location_at).getTime() < 5000) return { data: { saved: false, reason: 'too_soon' }, error: null };
  if (d.lat != null && d.lng != null && d.location_at) {
    const hours = (Date.now() - new Date(d.location_at).getTime()) / 3600e3;
    if (straightKm({ lat: d.lat, lng: d.lng }, { lat: args.p_lat, lng: args.p_lng }) > 200 * hours + 0.5) return { data: { saved: false, reason: 'jump' }, error: null };
  }
  Object.assign(d, { lat: args.p_lat, lng: args.p_lng, location_at: now, location_accuracy: args.p_accuracy ?? null });
  return { data: { saved: true }, error: null };
}

// ---------- Task D2: safety (mirrors 023_safety.sql) ----------
function contactProblem(r: Row) {
  const name = String(r.name ?? '').trim();
  if (name.length < 1 || name.length > 60) return 'new row for relation "emergency_contacts" violates check constraint "emergency_contacts_name_check"';
  if (!/^\+?[0-9][0-9 ]{6,18}[0-9]$/.test(String(r.phone ?? ''))) return 'new row for relation "emergency_contacts" violates check constraint "emergency_contacts_phone_check"';
  if (r.relationship != null && String(r.relationship).length > 40) return 'Relationship is too long';
  return null;
}
const ACTIVE_RIDE = ['accepted', 'arrived', 'in_progress'];
function myRideRole(rideId: string | null) {
  const r = db.rides.find((x) => x.id === rideId);
  return !r ? null : r.rider_id === me ? 'rider' : r.driver_id === me ? 'driver' : null;
}
// For screenshots of the failure screen: set globalThis.__demoFail = ['raise_sos'] in the browser.
const failing = (name: string) => ((globalThis as { __demoFail?: string[] }).__demoFail ?? []).includes(name);
const randomHex = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');
function safetyRpc(name: string, args: Row): { data: unknown; error: { message: string } | null } | null {
  if (!['raise_sos', 'sos_update', 'report_incident', 'create_trip_share', 'revoke_trip_share', 'my_trip_shares', 'trip_share_view'].includes(name)) return null;
  if (failing(name)) return err('Failed to fetch');
  if (name === 'trip_share_view') {
    // Works without signing in.
    const s = db.trip_shares.find((x) => x.token === args.p_token && !x.revoked_at && new Date(x.expires_at).getTime() > Date.now());
    const r = s && db.rides.find((x) => x.id === s.ride_id);
    if (!r) return { data: [], error: null };
    const d = db.drivers.find((x) => x.id === r.driver_id);
    const on = ACTIVE_RIDE.includes(r.status);
    return { data: [{ status: r.status, ended: !on, driver_first_name: firstName(profileOf(r.driver_id)?.full_name),
      car: d ? `${d.car_colour} ${d.car_make}` : null, plate: d?.plate ?? null, pickup_area: r.pickup_area, dropoff_area: r.dropoff_area,
      lat: on ? d?.lat ?? null : null, lng: on ? d?.lng ?? null : null, location_at: on ? d?.location_at ?? null : null,
      updated_at: new Date().toISOString() }], error: null };
  }
  if (!me) return err('Please sign in again');
  const now = new Date().toISOString();
  if (name === 'raise_sos') {
    const rideId = args.p_ride ?? null;
    if (rideId && !myRideRole(rideId)) return err('Not your ride');
    const ok = Number.isFinite(args.p_lat) && Number.isFinite(args.p_lng) && Math.abs(args.p_lat) <= 90 && Math.abs(args.p_lng) <= 180;
    const recent = db.incidents.find((i) => i.reporter_id === me && i.kind === 'sos' && i.status !== 'closed' && (i.ride_id ?? null) === rideId
      && Date.now() - new Date(i.created_at).getTime() < 60000);
    if (recent) {
      if (ok && recent.lat == null) Object.assign(recent, { lat: args.p_lat, lng: args.p_lng });
      recent.updated_at = now;
      return { data: { id: recent.id, created_at: recent.created_at, repeat: true }, error: null };
    }
    const r = db.rides.find((x) => x.id === rideId);
    const i = { id: uid(), ride_id: rideId, reporter_id: me, kind: 'sos', category: null,
      description: r ? `SOS from the ${myRideRole(rideId)} during ride ${r.code}` : 'SOS',
      lat: ok ? args.p_lat : null, lng: ok ? args.p_lng : null, location_accuracy: args.p_accuracy ?? null,
      resolved: false, status: 'open', assigned_to: null, outcome: null, closed_at: null, created_at: now, updated_at: now };
    db.incidents.push(i);
    emit('incidents', 'INSERT', i);
    return { data: { id: i.id, created_at: now, repeat: false }, error: null };
  }
  if (name === 'sos_update') {
    const i = db.incidents.find((x) => x.id === args.p_incident && x.reporter_id === me && x.kind === 'sos');
    if (!i) return err('SOS not found');
    if (i.status === 'closed') return err('The team has already closed this case');
    const msg = String(args.p_message ?? '').trim();
    if (msg.length < 1 || msg.length > 300) return err('Write a message of up to 300 characters');
    if (demoNotes.filter((n) => n.incident_id === i.id && n.kind === 'reporter').length >= 10) return err('Too many messages on this case. Call the police if you need help.');
    demoNotes.push({ incident_id: i.id, kind: 'reporter', body: msg, by: firstName(profileOf(me)?.full_name) ?? 'Reporter', at: now });
    i.updated_at = now;
    return { data: { id: i.id }, error: null };
  }
  if (name === 'report_incident') {
    const cats = ['rider_behaviour', 'driver_behaviour', 'unsafe_place', 'harassment', 'vehicle_damage', 'payment', 'other'];
    if (!cats.includes(args.p_category)) return err('Choose what the report is about');
    const d = String(args.p_details ?? '').trim();
    if (d.length < 10 || d.length > 1000) return err('Describe what happened in 10 to 1000 characters');
    if (args.p_ride && !myRideRole(args.p_ride)) return err('Not your ride');
    if (db.incidents.filter((x) => x.reporter_id === me && x.kind === 'report' && Date.now() - new Date(x.created_at).getTime() < 3600e3).length >= 5)
      return err('You have sent 5 reports in the last hour. Please wait, or call the police in an emergency.');
    const i = { id: uid(), ride_id: args.p_ride ?? null, reporter_id: me, kind: 'report', category: args.p_category, description: d, lat: null, lng: null,
      resolved: false, status: 'open', assigned_to: null, outcome: null, closed_at: null, created_at: now, updated_at: now };
    db.incidents.push(i);
    emit('incidents', 'INSERT', i);
    return { data: { id: i.id, created_at: now }, error: null };
  }
  if (name === 'create_trip_share') {
    if (!myRideRole(args.p_ride)) return err('Not your ride');
    const r = db.rides.find((x) => x.id === args.p_ride)!;
    if (!ACTIVE_RIDE.includes(r.status)) return err('You can share a trip once a driver is on the way');
    if (db.trip_shares.filter((x) => x.ride_id === r.id && x.created_by === me).length >= 5) return err('You have made 5 links for this trip. Send one you already made.');
    // The real server stores only a hash of the token; the demo keeps it in memory.
    const s = { id: uid(), ride_id: r.id, created_by: me, token: randomHex(64), created_at: now, expires_at: new Date(Date.now() + 12 * 3600e3).toISOString(), revoked_at: null };
    db.trip_shares.push(s);
    return { data: { id: s.id, token: s.token, expires_at: s.expires_at }, error: null };
  }
  if (name === 'revoke_trip_share') {
    const s = db.trip_shares.find((x) => x.id === args.p_share && x.created_by === me && !x.revoked_at);
    if (!s) return err('Link not found');
    s.revoked_at = now;
    return { data: { id: s.id, revoked_at: now }, error: null };
  }
  // my_trip_shares
  return { data: db.trip_shares.filter((x) => x.ride_id === args.p_ride && x.created_by === me)
    .map(({ id, created_at, expires_at, revoked_at }) => ({ id, created_at, expires_at, revoked_at })).reverse(), error: null };
}

function rpc(name: string, args: Row) {
  const safety = safetyRpc(name, args);
  if (safety) return safety;
  const online = onlineRpc(name, args);
  if (online) return online;
  const safe = privacyRpc(name, args);
  if (safe) return safe;
  if (name === 'admin_whoami') {
    // Demo admin acts as an owner who has done MFA (011_admin_foundation.sql). Sample data only.
    const isAdmin = profileOf(me)?.role === 'admin';
    return { data: { is_admin_account: isAdmin, mfa_done: true, role: isAdmin ? 'owner' : null, permissions: isAdmin ? OWNER_PERMISSIONS : [] }, error: null };
  }
  if (name === 'my_messages' || name === 'mark_messages_read') return me ? myMessagesDemo(name, args) : err('Sign in first');
  if (name.startsWith('admin_') && name !== 'admin_mark_paid') return adminRpc(name, args); // mark paid is handled with the ride functions below
  if (name === 'quote_trip') {
    const { pickup_lat, pickup_lng, dropoff_lat, dropoff_lng } = args;
    if (![pickup_lat, pickup_lng, dropoff_lat, dropoff_lng].every(Number.isFinite)) return err('Choose a pickup and a drop-off');
    const c = cfg();
    const q = quoteTrip(c, { lat: pickup_lat, lng: pickup_lng }, { lat: dropoff_lat, lng: dropoff_lng }, market());
    if (q.distance_km < 0.2) return err('Pickup and drop-off are too close together');
    if (q.distance_km > 300) return err('This trip is too long for the service area');
    const row = {
      id: uid(), rider_id: me, pickup_lat, pickup_lng, dropoff_lat, dropoff_lng, distance_km: q.distance_km, duration_min: q.duration_min,
      multiplier: q.multiplier, adjustments: q.adjustments, recommended: q.recommended, minimum: q.minimum, max_offer: q.max_offer,
      max_counter: q.max_counter, config_version: c.version, created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + c.quote_valid_minutes * 60000).toISOString(),
    };
    db.fare_quotes.push(row);
    return { data: { ...row }, error: null };
  }
  if (name === 'respond_fare_change') {
    const f = db.fare_change_requests.find((x) => x.id === args.request && x.status === 'pending');
    if (!f) return err('Request not found');
    const r = db.rides.find((x) => x.id === f.ride_id)!;
    const role = r.rider_id === me ? 'rider' : r.driver_id === me ? 'driver' : null;
    if (!role || f.proposed_by === me) return err('Only the other person on this ride can answer');
    const previous = r.fare;
    Object.assign(f, { status: args.accept ? 'accepted' : 'rejected', responded_at: new Date().toISOString() });
    emit('fare_change_requests', 'UPDATE', f);
    if (args.accept) rideUpdate(r, { fare: f.amount, driver_earnings: driverEarnings({ commission_pct: r.commission_pct ?? cfg().commission_pct }, f.amount) });
    logEvent(r.id, role, args.accept ? 'fare_change_accepted' : 'fare_change_rejected', f.amount, { request_id: f.id, previous });
    return { data: { ...f }, error: null };
  }
  if (name === 'withdraw_offer' || name === 'choose_offer' || name === 'decline_offer') {
    const o = db.ride_offers.find((x) => x.id === args.offer && x.status === 'pending');
    if (!o) return err(name === 'choose_offer' ? 'This offer is no longer available' : 'Offer not found');
    if (name === 'withdraw_offer') {
      if (o.driver_id !== me) return err('Offer not found');
      o.status = 'withdrawn';
      emit('ride_offers', 'UPDATE', o);
      logEvent(o.ride_id, 'driver', 'driver_withdrew', o.amount);
      return { data: { ...o }, error: null };
    }
    const r = db.rides.find((x) => x.id === o.ride_id && x.rider_id === me && x.status === 'requested');
    if (!r) return err(name === 'choose_offer' ? 'Ride not found or no longer open' : 'Offer not found');
    if (name === 'decline_offer') {
      o.status = 'declined';
      emit('ride_offers', 'UPDATE', o);
      logEvent(r.id, 'rider', 'rider_declined', o.amount, { offer_id: o.id, driver_id: o.driver_id });
      demoDriverAfterDecline(r, o);
      return { data: { ...o }, error: null };
    }
    if (o.amount < (r.minimum_fare ?? 0)) return err('This offer is below the minimum fare');
    if (busy(o.driver_id)) return err('That driver is no longer available. Please pick another offer.');
    const res = choose(o);
    if (profileOf(me)?.role === 'rider') driveToPickup(r.id);
    return res;
  }
  const r = db.rides.find((x) => x.id === args.ride);
  if (!r) return err('Ride not found');
  if (name === 'make_offer') {
    if (!eligible(me)) return err('Your account is not approved or a document has expired');
    if (busy(me)) return err('Finish your current ride first');
    if (r.status !== 'requested') return err('This ride was already taken or cancelled');
    const res = driverOffer(r, me!, Number(args.amount));
    if (res.error) return res;
    const o = db.ride_offers.find((x) => x.id === res.data!.id)!;
    // In the preview, the sample rider answers: she takes an offer up to N$20 above her price, otherwise declines.
    if (r.rider_id !== me)
      setTimeout(() => {
        if (o.status !== 'pending' || r.status !== 'requested') return;
        const who = me;
        me = r.rider_id;
        acting = true;
        if (o.amount <= r.offered_fare + 20) choose(o);
        else rpc('decline_offer', { offer: o.id });
        acting = false;
        me = who;
      }, 3000);
    return res;
  }
  if (name === 'pass_ride') {
    if (r.status !== 'requested') return err('This ride is no longer open');
    if (!eligible(me)) return err('Not allowed');
    const o = offerUpsert(r.id, me!, r.offered_fare, 'rejected');
    logEvent(r.id, 'driver', 'driver_passed', r.offered_fare);
    return { data: { ...o }, error: null };
  }
  if (name === 'change_offer') {
    if (r.rider_id !== me || r.status !== 'requested') return err('You can change the fare only while looking for a driver');
    const amount = Number(args.amount);
    const check = validatePassengerOffer(prices(r), amount, r.offer_changes ?? 0, cfg().max_offer_changes);
    if (!check.ok) return err(check.message);
    const res = rideUpdate(r, { offered_fare: amount, offer_changes: (r.offer_changes ?? 0) + 1 });
    logEvent(r.id, 'rider', 'offer_changed', amount);
    // Demo drivers who countered above the new price come down towards it (never below their minimum).
    for (const o of db.ride_offers.filter((x) => x.ride_id === r.id && x.status === 'pending' && x.amount > amount))
      setTimeout(() => {
        if (r.status !== 'requested') return;
        const next = Math.max(amount, o.amount - 10);
        driverOffer(r, o.driver_id, next);
      }, 2000);
    return res;
  }
  if (name === 'propose_fare_change') {
    if (!['accepted', 'arrived', 'in_progress'].includes(r.status)) return err('You can propose a new fare only during an active ride');
    const role = r.rider_id === me ? 'rider' : r.driver_id === me ? 'driver' : null;
    if (!role) return err('Not your ride');
    const amount = Number(args.amount);
    if (!(amount >= (r.minimum_fare ?? 1))) return err(`The fare cannot be below N$${r.minimum_fare}.`);
    if (amount === r.fare) return err('That is already the agreed fare');
    const reason = String(args.reason ?? '').trim();
    if (reason.length < 3) return err('Give a short reason');
    if (db.fare_change_requests.some((f) => f.ride_id === r.id && f.status === 'pending')) return err('There is already a fare change waiting for an answer');
    const f: FareChangeRequest = { id: uid(), ride_id: r.id, proposed_by: me!, amount, reason, status: 'pending', created_at: new Date().toISOString(), responded_at: null };
    db.fare_change_requests.push(f);
    emit('fare_change_requests', 'INSERT', f);
    logEvent(r.id, role, 'fare_change_proposed', amount, { request_id: f.id, from: r.fare, reason });
    // The sample person on the other side agrees to small changes after a moment.
    const other = role === 'rider' ? r.driver_id : r.rider_id;
    if (other && other !== IDS.anna && other !== IDS.maria)
      setTimeout(() => {
        const who = me;
        me = other;
        rpc('respond_fare_change', { request: f.id, accept: Math.abs(amount - (r.fare ?? 0)) <= 20 });
        me = who;
      }, 3000);
    return { data: { ...f }, error: null };
  }
  if (name === 'rate_ride') {
    if (r.status !== 'completed') return err('You can rate only a completed trip');
    const other = r.rider_id === me ? r.driver_id : r.driver_id === me ? r.rider_id : null;
    if (!other) return err('Not your trip');
    const stars = Number(args.stars);
    if (!(stars >= 1 && stars <= 5)) return err('Choose 1 to 5 stars');
    if (db.ratings.some((x) => x.ride_id === r.id && x.rater_id === me)) return err('You already rated this trip');
    const row: Rating = { id: uid(), ride_id: r.id, rater_id: me!, ratee_id: other, stars, comment: args.comment?.trim() || null, created_at: new Date().toISOString() };
    db.ratings.push(row);
    const p = profileOf(other);
    if (p) {
      const n = (p.rating_count ?? 0) + 1;
      p.rating_avg = Math.round((((p.rating_avg ?? 0) * (n - 1) + stars) / n) * 100) / 100;
      p.rating_count = n;
    }
    emit('ratings', 'INSERT', row);
    return { data: { ...row }, error: null };
  }
  if (name === 'confirm_payment' || name === 'admin_mark_paid') {
    if (name === 'confirm_payment' && r.driver_id !== me) return err('Trip not found, not finished, or already marked paid');
    // 018: finance.mark_paid (the demo admin is an owner), a note of 10 to 300 characters, and only the id comes back.
    if (name === 'admin_mark_paid' && profileOf(me)?.role !== 'admin') return err('Your role cannot do this');
    const note = String(args.note ?? '').trim();
    if (name === 'admin_mark_paid' && (note.length < 10 || note.length > 300)) return err('Write a note of 10 to 300 characters');
    if (r.status !== 'completed' || r.paid) return err('Trip not found, not finished, or already marked paid');
    const res = rideUpdate(r, { paid: true, paid_at: new Date().toISOString() });
    return name === 'admin_mark_paid' ? { data: { id: r.id, paid: true }, error: null } : res;
  }
  if (name === 'advance_ride') {
    if (r.driver_id !== me) return err('Not your ride');
    const ok = (r.status === 'accepted' && args.new_status === 'arrived') || (r.status === 'arrived' && args.new_status === 'in_progress') || (r.status === 'in_progress' && args.new_status === 'completed');
    if (!ok) return err(`Cannot go from ${r.status} to ${args.new_status}`);
    return rideUpdate(r, { status: args.new_status, fare: r.fare ?? args.final_fare ?? null, ...(args.new_status === 'completed' ? { paid: false, completed_at: new Date().toISOString() } : {}) });
  }
  if (name === 'cancel_ride') {
    if (['completed', 'cancelled'].includes(r.status)) return err('Ride already finished');
    const who = r.rider_id === me ? 'rider' : r.driver_id === me ? 'driver' : null; // admins use admin_cancel_ride (015)
    if (!who) return err('Not allowed');
    if (who === 'driver' && r.status === 'in_progress') return err('Ride already started; contact admin');
    const res = rideUpdate(r, { status: 'cancelled', cancelled_by: who, cancel_reason: args.reason });
    logEvent(r.id, who, 'cancelled', null, { reason: args.reason });
    return res;
  }
  return err(`Unknown action ${name}`);
}

// So a rider trying the preview alone sees the negotiation: two sample drivers respond under the
// same rules as real drivers. Maria takes the rider's price if it is fair, otherwise counters with
// the recommended fare. Hilma always counters a little higher. Neither goes below her minimum.
function demoOffers(rideId: string) {
  const r = db.rides.find((x) => x.id === rideId);
  if (!r || r.status !== 'requested' || profileOf(me)?.role !== 'rider') return;
  const q = prices(r);
  if (!busy(IDS.maria)) {
    const fair = r.offered_fare >= Math.max(driverFloor(q, mariaMin()), q.recommended * 0.85);
    driverOffer(r, IDS.maria, fair ? r.offered_fare : Math.min(q.max_counter, q.recommended));
  }
  setTimeout(() => {
    if (r.status !== 'requested' || busy(IDS.hilma)) return;
    driverOffer(r, IDS.hilma, hilmaCounter(r, 15));
  }, 2500);
}
const mariaMin = () => db.drivers.find((d) => d.id === IDS.maria)?.min_fare;
function hilmaCounter(r: Ride, extra: number) {
  const q = prices(r);
  let a = Math.min(q.max_counter, roundUp(Math.max(r.offered_fare + extra, driverFloor(q, null)), 5));
  if (a === r.offered_fare) a = Math.min(q.max_counter, a + 5);
  return a;
}
// A declined sample driver tries once more, closer to the rider's price.
let acting = false; // true while a sample person acts for the preview
function demoDriverAfterDecline(r: Ride, o: RideOffer) {
  if (acting || ![IDS.maria, IDS.hilma].includes(o.driver_id) || (o.counter_count ?? 0) >= cfg().max_counters_per_driver) return;
  setTimeout(() => {
    if (r.status !== 'requested') return;
    const next = Math.max(r.offered_fare, o.amount - 10);
    driverOffer(r, o.driver_id, next);
  }, 2500);
}

// After she picks an offer, the chosen sample driver drives to the pickup on the map.
function driveToPickup(rideId: string) {
  const r = db.rides.find((x) => x.id === rideId);
  const d = db.drivers.find((x) => x.id === r?.driver_id);
  if (!r || !d) return;
  if (r.pickup_lat == null) Object.assign(r, { pickup_lat: MAP_CENTER.lat - 0.006, pickup_lng: MAP_CENTER.lng + 0.004 });
  const timer = setInterval(() => {
    if (r.status !== 'accepted' || d.lat == null || d.lng == null) return clearInterval(timer);
    const dl = r.pickup_lat! - d.lat, dg = r.pickup_lng! - d.lng;
    if (Math.abs(dl) + Math.abs(dg) < 0.0015) {
      clearInterval(timer);
      rideUpdate(r, { status: 'arrived' });
      return;
    }
    Object.assign(d, { lat: d.lat + dl * 0.3, lng: d.lng + dg * 0.3, location_at: new Date().toISOString() });
    emit('drivers', 'UPDATE', d);
  }, 1200);
}

function setUser(id: string | null) {
  me = id;
  const s = session();
  authListeners.forEach((l) => l(id ? 'SIGNED_IN' : 'SIGNED_OUT', s));
}

// Who may see a driver's selfie (same as can_see_driver() in 010_privacy.sql).
function canSeeDriver(driverId: string) {
  return (
    driverId === me ||
    profileOf(me)?.role === 'admin' ||
    db.rides.some((r) => r.driver_id === driverId && r.rider_id === me && ['accepted', 'arrived', 'in_progress'].includes(r.status)) ||
    db.ride_offers.some((o) => o.driver_id === driverId && db.rides.some((r) => r.id === o.ride_id && r.rider_id === me && r.status === 'requested'))
  );
}
function toDataUrl(body: unknown, type: string): Promise<string> {
  if (typeof body === 'string') return Promise.resolve(body);
  const blob = body instanceof Blob ? body : new Blob([body as ArrayBuffer], { type });
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(blob);
  });
}
const storage = {
  from: (bucket: string) => ({
    upload: async (path: string, body: unknown, opts?: { contentType?: string }) => {
      if (!me) return err('Not signed in');
      if (bucket !== 'driver-selfies' || path.split('/')[0] !== me) return err('new row violates row-level security policy for table "objects"');
      files[path] = await toDataUrl(body, opts?.contentType ?? 'image/jpeg');
      return { data: { path }, error: null };
    },
    createSignedUrl: async (path: string, _seconds: number) => {
      const owner = path.split('/')[0];
      if (!me || !files[path] || !canSeeDriver(owner)) return err('Object not found');
      return { data: { signedUrl: files[path] }, error: null };
    },
  }),
};

export const demoClient = {
  storage,
  auth: {
    getSession: async () => ({ data: { session: session() }, error: null }),
    onAuthStateChange: (cb: (event: string, s: any) => void) => {
      authListeners.add(cb);
      return { data: { subscription: { unsubscribe: () => authListeners.delete(cb) } } };
    },
    signInWithPassword: async ({ email }: { email: string; password: string }) => {
      const id = emails[email.trim().toLowerCase()];
      if (!id) return { data: { session: null }, error: { message: 'Unknown demo account. Use one of the demo buttons.' } };
      setUser(id);
      return { data: { session: session() }, error: null };
    },
    signUp: async ({ email, options }: { email: string; password: string; options?: { data?: Row } }) => {
      const key = email.trim().toLowerCase();
      if (emails[key]) return { data: { session: null }, error: { message: 'That email already has an account.' } };
      const id = uid();
      emails[key] = id;
      const m = options?.data ?? {};
      db.profiles.push({ id, full_name: m.full_name ?? '', phone: m.phone ?? '', role: m.role === 'driver' ? 'driver' : 'rider', blocked: false });
      setUser(id);
      return { data: { session: session() }, error: null };
    },
    signOut: async () => {
      setUser(null);
      return { error: null };
    },
    startAutoRefresh: () => {},
    stopAutoRefresh: () => {},
  },
  from: (table: keyof Tables) => new Query(table),
  rpc: async (name: string, args: Row) => rpc(name, args),
  channel: (_name: string) => {
    const mine: Listener[] = [];
    const ch = {
      on: (_kind: string, opts: { event: string; table: string; filter?: string }, cb: Listener['cb']) => {
        const m = opts.filter?.match(/^(\w+)=eq\.(.+)$/);
        mine.push({ table: opts.table, event: opts.event, col: m?.[1], val: m?.[2], cb });
        return ch;
      },
      subscribe: () => {
        listeners.push(...mine);
        return ch;
      },
      _mine: mine,
    };
    return ch;
  },
  removeChannel: (ch: { _mine?: Listener[] }) => {
    listeners = listeners.filter((l) => !ch._mine?.includes(l));
    return Promise.resolve('ok');
  },
};
