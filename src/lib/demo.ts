// Demo backend: an in-memory stand-in for Supabase, used by the web preview
// (EXPO_PUBLIC_DEMO=1). It mirrors the main rules in supabase/schema.sql so the
// preview behaves like the real app, but nothing is saved and nothing leaves the browser.
import { MAP_CENTER } from './config';
import { estimateFare, minimumOffer } from './fares';
import type { Driver, Passenger, Profile, Rating, Ride, RideOffer } from './types';

type Row = Record<string, any>;
type Tables = { profiles: Profile[]; drivers: Driver[]; rides: Ride[]; ride_offers: RideOffer[]; ratings: Rating[]; incidents: Row[]; push_tokens: Row[] };
type Listener = { table: string; event: string; col?: string; val?: string; cb: (p: { eventType: string; new: Row }) => void };

const IDS = { anna: 'u-anna', maria: 'u-maria', hilma: 'u-hilma', selma: 'u-selma', admin: 'u-admin', ndapewa: 'u-ndapewa' };
export const DEMO_ACCOUNTS = [
  { label: 'Rider (Anna)', email: 'anna@demo' },
  { label: 'Driver (Maria)', email: 'maria@demo' },
  { label: 'Admin (you)', email: 'admin@demo' },
];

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

const db: Tables = {
  profiles: [
    { id: IDS.anna, full_name: 'Anna Shikongo', phone: '+264 81 000 0001', role: 'rider', blocked: false, rating_avg: 4.8, rating_count: 9 },
    { id: IDS.ndapewa, full_name: 'Ndapewa Haufiku', phone: '+264 81 000 0005', role: 'rider', blocked: false, rating_avg: 5, rating_count: 3 },
    { id: IDS.maria, full_name: 'Maria Nghipandulwa', phone: '+264 81 000 0002', role: 'driver', blocked: false, rating_avg: 4.9, rating_count: 37 },
    { id: IDS.hilma, full_name: 'Hilma Nambahu', phone: '+264 81 000 0006', role: 'driver', blocked: false, rating_avg: 4.6, rating_count: 12 },
    { id: IDS.selma, full_name: 'Selma Iipumbu', phone: '+264 81 000 0003', role: 'driver', blocked: false },
    { id: IDS.admin, full_name: 'Admin', phone: '+264 81 000 0004', role: 'admin', blocked: false },
  ],
  drivers: [
    {
      id: IDS.maria, car_make: 'Toyota Corolla', car_colour: 'White', plate: 'N 2481 W', permit_number: 'PPT-55821',
      permit_expiry: inYears(1), prdp_expiry: inYears(2), roadworthy_expiry: inYears(1), insurance_expiry: inYears(1),
      police_clearance_date: `${today.getFullYear()}-02-14`, status: 'approved', admin_note: null, is_online: true,
      lat: MAP_CENTER.lat + 0.012, lng: MAP_CENTER.lng - 0.015, location_at: ago(1),
    },
    {
      id: IDS.hilma, car_make: 'Honda Fit', car_colour: 'Blue', plate: 'N 5102 W', permit_number: 'PPT-57340',
      permit_expiry: inYears(1), prdp_expiry: inYears(1), roadworthy_expiry: inYears(1), insurance_expiry: inYears(1),
      police_clearance_date: `${today.getFullYear()}-05-20`, status: 'approved', admin_note: null, is_online: true,
      lat: MAP_CENTER.lat - 0.02, lng: MAP_CENTER.lng - 0.02, location_at: ago(2),
    },
    {
      id: IDS.selma, car_make: 'VW Polo Vivo', car_colour: 'Silver', plate: 'N 7730 W', permit_number: 'PPT-60114',
      permit_expiry: inYears(1), prdp_expiry: inYears(1), roadworthy_expiry: inYears(1), insurance_expiry: inYears(1),
      police_clearance_date: `${today.getFullYear()}-09-01`, status: 'pending', admin_note: null, is_online: false,
      lat: null, lng: null, location_at: null,
    },
  ],
  rides: [
    {
      id: 'r-past', code: 'K7Q2ZD', rider_id: IDS.anna, driver_id: IDS.maria, pickup_area: 'Maerua Mall', pickup_text: 'Maerua Mall',
      pickup_lat: -22.59, pickup_lng: 17.09, dropoff_area: 'Klein Windhoek', dropoff_text: 'Klein Windhoek', dropoff_lat: -22.565, dropoff_lng: 17.1,
      fare_estimate: 70, offered_fare: 70, paid: true, scheduled_at: null, payment_method: 'cash',
      passengers: [{ name: 'Anna Shikongo', type: 'woman' }], trusted_contact_name: null, trusted_contact_phone: null,
      notes: null, status: 'completed', cancelled_by: null, cancel_reason: null, fare: 70, created_at: ago(60 * 26),
    },
    {
      id: 'r-open', code: 'B4M9XT', rider_id: IDS.ndapewa, driver_id: null, pickup_area: 'Grove Mall / Kleine Kuppe',
      pickup_text: 'Grove Mall / Kleine Kuppe', pickup_lat: -22.615, pickup_lng: 17.085, dropoff_area: 'Olympia',
      dropoff_text: 'Schanzen Rd, Olympia', dropoff_lat: -22.595, dropoff_lng: 17.095, fare_estimate: 60, offered_fare: 55,
      scheduled_at: null, payment_method: 'ewallet',
      passengers: [{ name: 'Ndapewa Haufiku', type: 'woman' }, { name: 'Tangi Haufiku', type: 'boy' }],
      trusted_contact_name: null, trusted_contact_phone: null, notes: 'Two shopping bags', status: 'requested',
      cancelled_by: null, cancel_reason: null, fare: null, created_at: ago(3),
    },
  ],
  ride_offers: [],
  ratings: [
    { id: 'rt-1', ride_id: 'r-past', rater_id: IDS.maria, ratee_id: IDS.anna, stars: 5, comment: null, created_at: ago(60 * 25) },
    { id: 'rt-2', ride_id: 'r-past', rater_id: IDS.anna, ratee_id: IDS.maria, stars: 5, comment: 'On time and friendly', created_at: ago(60 * 25) },
  ],
  incidents: [],
  push_tokens: [],
};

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
function emit(table: keyof Tables, eventType: 'INSERT' | 'UPDATE', row: Row) {
  if (!me || !visible(table).some((r) => r.id === row.id)) return;
  for (const l of listeners)
    if (l.table === table && (l.event === '*' || l.event === eventType) && (!l.col || String(row[l.col]) === l.val))
      setTimeout(() => l.cb({ eventType, new: { ...row } }), 0);
}

const today10 = () => new Date().toISOString().slice(0, 10);
function eligible(id: string | null) {
  const d = db.drivers.find((x) => x.id === id);
  const t = today10();
  return !!d && d.status === 'approved' && d.permit_expiry >= t && d.prdp_expiry >= t && d.roadworthy_expiry >= t && d.insurance_expiry >= t;
}
function passengersOk(p: Passenger[]) {
  return Array.isArray(p) && p.length >= 1 && p.length <= 4 && p.some((x) => x.type === 'woman') && p.every((x) => x.name?.trim());
}

// What the signed-in person may see (mirrors the row level security policies).
function visible(table: keyof Tables): Row[] {
  const role = profileOf(me)?.role;
  if (role === 'admin') return db[table] as Row[];
  if (table === 'rides')
    return db.rides.filter((r) => r.rider_id === me || r.driver_id === me || (r.status === 'requested' && eligible(me)));
  const offeredToMe = (driverId: string) =>
    db.ride_offers.some((o) => o.driver_id === driverId && db.rides.some((r) => r.id === o.ride_id && r.rider_id === me && r.status === 'requested'));
  if (table === 'ratings') return db.ratings.filter((x) => x.rater_id === me || x.ratee_id === me);
  if (table === 'ride_offers')
    return db.ride_offers.filter((o) => o.driver_id === me || db.rides.some((r) => r.id === o.ride_id && r.rider_id === me));
  if (table === 'drivers')
    return db.drivers.filter((d) => d.id === me || offeredToMe(d.id) || db.rides.some((r) => r.driver_id === d.id && r.rider_id === me));
  if (table === 'profiles')
    return db.profiles.filter(
      (p) => p.id === me || db.rides.some((r) => (r.rider_id === p.id && (r.driver_id === me || (r.status === 'requested' && eligible(me)))) || (r.driver_id === p.id && r.rider_id === me)) || offeredToMe(p.id),
    );
  return db.incidents.filter((i) => i.reporter_id === me);
}

class Query implements PromiseLike<any> {
  private filters: ((r: Row) => boolean)[] = [];
  private sort?: { col: string; asc: boolean };
  private max?: number;
  private mode: 'select' | 'insert' | 'update' = 'select';
  private payload: Row | Row[] = {};
  private one: 'single' | 'maybe' | null = null;
  constructor(private table: keyof Tables) {}

  select() { return this; }
  eq(col: string, v: unknown) { this.filters.push((r) => r[col] === v); return this; }
  in(col: string, vs: unknown[]) { this.filters.push((r) => vs.includes(r[col])); return this; }
  order(col: string, o?: { ascending?: boolean }) { this.sort = { col, asc: o?.ascending ?? true }; return this; }
  limit(n: number) { this.max = n; return this; }
  single() { this.one = 'single'; return this; }
  maybeSingle() { this.one = 'maybe'; return this; }
  insert(p: Row | Row[]) { this.mode = 'insert'; this.payload = p; return this; }
  update(p: Row) { this.mode = 'update'; this.payload = p; return this; }

  then<A, B>(ok?: ((v: any) => A | PromiseLike<A>) | null, bad?: ((e: any) => B | PromiseLike<B>) | null) {
    return Promise.resolve(this.run()).then(ok, bad);
  }

  private shape(rows: Row[]) {
    if (this.one === 'single') return rows.length === 1 ? { data: { ...rows[0] }, error: null } : err('Row not found');
    if (this.one === 'maybe') return { data: rows[0] ? { ...rows[0] } : null, error: null };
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
          if (!(r.offered_fare > 0)) return err('Offer a fare');
          // Like the server: work out the suggested fare here and enforce the 70% minimum.
          const est = estimateFare(
            r.pickup_lat != null ? { lat: r.pickup_lat, lng: r.pickup_lng } : null,
            r.dropoff_lat != null ? { lat: r.dropoff_lat, lng: r.dropoff_lng } : null,
          );
          r.fare_estimate = est?.fare ?? null;
          if (r.offered_fare < minimumOffer(r.fare_estimate))
            return err(`The lowest offer for this trip is N$${minimumOffer(r.fare_estimate)} (70% of the suggested N$${r.fare_estimate})`);
          Object.assign(r, { id: uid(), code: code(), status: 'requested', driver_id: null, fare: null, cancelled_by: null, cancel_reason: null, created_at: new Date().toISOString() });
          setTimeout(() => demoOffers(r.id), 3000);
        } else if (t === 'drivers') {
          if (r.id !== me) return err('Not allowed');
          Object.assign(r, { status: 'pending', is_online: false, admin_note: null, lat: null, lng: null, location_at: null });
        } else if (t === 'ride_offers' || t === 'ratings') {
          return err('new row violates row-level security policy for table "ride_offers"');
        } else if (t === 'push_tokens') {
          r.user_id = me;
        } else if (t === 'incidents') {
          Object.assign(r, { id: uid(), resolved: false, created_at: new Date().toISOString(), reporter_id: me });
        }
        (db[t] as Row[]).push(r);
        emit(t, 'INSERT', r);
      }
      return this.shape(rows);
    }

    let rows = visible(t).filter((r) => this.filters.every((f) => f(r)));
    if (this.mode === 'update') {
      const isAdmin = profileOf(me)?.role === 'admin';
      for (const r of rows) {
        const patch = { ...(this.payload as Row) };
        if (t === 'drivers') {
          if (!isAdmin && r.id !== me) continue;
          if (!isAdmin && 'status' in patch) return err('Only an admin can change driver approval');
          const docKeys = ['permit_number', 'permit_expiry', 'prdp_expiry', 'roadworthy_expiry', 'insurance_expiry', 'police_clearance_date', 'plate'];
          if (!isAdmin && docKeys.some((k) => k in patch && patch[k] !== r[k])) Object.assign(patch, { status: 'pending', is_online: false });
          if (!isAdmin && patch.is_online && !eligible(r.id)) return err('You can go online only once approved and with valid documents');
          if (isAdmin && patch.status === 'approved') {
            const t0 = today10();
            if ([r.permit_expiry, r.prdp_expiry, r.roadworthy_expiry, r.insurance_expiry].some((d) => d < t0))
              return err('Cannot approve: a document has expired');
          }
          if (patch.status && patch.status !== 'approved') patch.is_online = false;
        } else if (t === 'rides') {
          return err('Rides change only through ride actions');
        } else if (t === 'incidents' && !isAdmin) continue;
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

function offerUpsert(rideId: string, driverId: string, amount: number) {
  let o = db.ride_offers.find((x) => x.ride_id === rideId && x.driver_id === driverId);
  if (o) {
    Object.assign(o, { amount, status: 'pending' });
    emit('ride_offers', 'UPDATE', o);
  } else {
    o = { id: uid(), ride_id: rideId, driver_id: driverId, amount, status: 'pending', created_at: new Date().toISOString() };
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
  return rideUpdate(r, { driver_id: o.driver_id, fare: o.amount, status: 'accepted' });
}

function rpc(name: string, args: Row) {
  if (name === 'withdraw_offer' || name === 'choose_offer') {
    const o = db.ride_offers.find((x) => x.id === args.offer && x.status === 'pending');
    if (!o) return err('This offer is no longer available');
    if (name === 'withdraw_offer') {
      if (o.driver_id !== me) return err('Offer not found');
      o.status = 'withdrawn';
      emit('ride_offers', 'UPDATE', o);
      return { data: { ...o }, error: null };
    }
    const r = db.rides.find((x) => x.id === o.ride_id && x.rider_id === me && x.status === 'requested');
    if (!r) return err('Ride not found or no longer open');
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
    const amount = Number(args.amount);
    if (!(amount > 0 && amount <= 5000)) return err('Enter a fare between N$1 and N$5000');
    const o = offerUpsert(r.id, me!, amount);
    // In the preview, the sample rider answers: she takes an offer at or below her price, or up to N$20 more.
    if (r.rider_id !== me && amount <= r.offered_fare + 20) setTimeout(() => o.status === 'pending' && r.status === 'requested' && choose(o), 3000);
    return { data: { ...o }, error: null };
  }
  if (name === 'change_offer') {
    const amount = Number(args.amount);
    if (!(amount > 0 && amount <= 5000)) return err('Enter a fare between N$1 and N$5000');
    if (r.rider_id !== me || r.status !== 'requested') return err('You can change the fare only while looking for a driver');
    if (amount < minimumOffer(r.fare_estimate))
      return err(`The lowest offer for this trip is N$${minimumOffer(r.fare_estimate)} (70% of the suggested N$${r.fare_estimate})`);
    const res = rideUpdate(r, { offered_fare: amount });
    // Demo drivers who countered above the new price come down to it.
    for (const o of db.ride_offers.filter((x) => x.ride_id === r.id && x.status === 'pending' && x.amount > amount))
      setTimeout(() => r.status === 'requested' && offerUpsert(r.id, o.driver_id, Math.max(amount, o.amount - 10)), 2000);
    return res;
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
    if (name === 'admin_mark_paid' && profileOf(me)?.role !== 'admin') return err('Admins only');
    if (r.status !== 'completed' || r.paid) return err('Trip not found, not finished, or already marked paid');
    return rideUpdate(r, { paid: true, paid_at: new Date().toISOString() });
  }
  if (name === 'advance_ride') {
    if (r.driver_id !== me) return err('Not your ride');
    const ok = (r.status === 'accepted' && args.new_status === 'arrived') || (r.status === 'arrived' && args.new_status === 'in_progress') || (r.status === 'in_progress' && args.new_status === 'completed');
    if (!ok) return err(`Cannot go from ${r.status} to ${args.new_status}`);
    return rideUpdate(r, { status: args.new_status, fare: r.fare ?? args.final_fare ?? null, ...(args.new_status === 'completed' ? { paid: false } : {}) });
  }
  if (name === 'cancel_ride') {
    if (['completed', 'cancelled'].includes(r.status)) return err('Ride already finished');
    const who = r.rider_id === me ? 'rider' : r.driver_id === me ? 'driver' : profileOf(me)?.role === 'admin' ? 'admin' : null;
    if (!who) return err('Not allowed');
    if (who === 'driver' && r.status === 'in_progress') return err('Ride already started; contact admin');
    return rideUpdate(r, { status: 'cancelled', cancelled_by: who, cancel_reason: args.reason });
  }
  return err(`Unknown action ${name}`);
}

// So a rider trying the preview alone sees the negotiation: two sample drivers respond,
// one at her price and one with a counter-offer.
function demoOffers(rideId: string) {
  const r = db.rides.find((x) => x.id === rideId);
  if (!r || r.status !== 'requested' || profileOf(me)?.role !== 'rider') return;
  if (!busy(IDS.maria)) offerUpsert(r.id, IDS.maria, r.offered_fare);
  setTimeout(() => {
    if (r.status === 'requested' && !busy(IDS.hilma)) offerUpsert(r.id, IDS.hilma, r.offered_fare + 20);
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

export const demoClient = {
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
