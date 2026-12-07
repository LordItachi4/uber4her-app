// Demo backend: an in-memory stand-in for Supabase, used by the web preview
// (EXPO_PUBLIC_DEMO=1). It mirrors the main rules in supabase/schema.sql so the
// preview behaves like the real app, but nothing is saved and nothing leaves the browser.
import { MAP_CENTER } from './config';
import type { Driver, Passenger, Profile, Ride } from './types';

type Row = Record<string, any>;
type Tables = { profiles: Profile[]; drivers: Driver[]; rides: Ride[]; incidents: Row[] };
type Listener = { table: string; event: string; id?: string; cb: (p: { eventType: string; new: Row }) => void };

const IDS = { anna: 'u-anna', maria: 'u-maria', selma: 'u-selma', admin: 'u-admin', ndapewa: 'u-ndapewa' };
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
    { id: IDS.anna, full_name: 'Anna Shikongo', phone: '+264 81 000 0001', role: 'rider', blocked: false },
    { id: IDS.ndapewa, full_name: 'Ndapewa Haufiku', phone: '+264 81 000 0005', role: 'rider', blocked: false },
    { id: IDS.maria, full_name: 'Maria Nghipandulwa', phone: '+264 81 000 0002', role: 'driver', blocked: false },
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
      id: IDS.selma, car_make: 'VW Polo Vivo', car_colour: 'Silver', plate: 'N 7730 W', permit_number: 'PPT-60114',
      permit_expiry: inYears(1), prdp_expiry: inYears(1), roadworthy_expiry: inYears(1), insurance_expiry: inYears(1),
      police_clearance_date: `${today.getFullYear()}-09-01`, status: 'pending', admin_note: null, is_online: false,
      lat: null, lng: null, location_at: null,
    },
  ],
  rides: [
    {
      id: 'r-past', code: 'K7Q2ZD', rider_id: IDS.anna, driver_id: IDS.maria, pickup_text: 'Maerua Mall',
      pickup_lat: null, pickup_lng: null, dropoff_text: 'Klein Windhoek', scheduled_at: null, payment_method: 'cash',
      passengers: [{ name: 'Anna Shikongo', type: 'woman' }], trusted_contact_name: null, trusted_contact_phone: null,
      notes: null, status: 'completed', cancelled_by: null, cancel_reason: null, fare: 70, created_at: ago(60 * 26),
    },
    {
      id: 'r-open', code: 'B4M9XT', rider_id: IDS.ndapewa, driver_id: null, pickup_text: 'Grove Mall, Kleine Kuppe',
      pickup_lat: MAP_CENTER.lat - 0.04, pickup_lng: MAP_CENTER.lng + 0.01, dropoff_text: 'Olympia, Schanzen Rd',
      scheduled_at: null, payment_method: 'ewallet',
      passengers: [{ name: 'Ndapewa Haufiku', type: 'woman' }, { name: 'Tangi Haufiku', type: 'boy' }],
      trusted_contact_name: null, trusted_contact_phone: null, notes: 'Two shopping bags', status: 'requested',
      cancelled_by: null, cancel_reason: null, fare: null, created_at: ago(3),
    },
  ],
  incidents: [],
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
  for (const l of listeners)
    if (l.table === table && (l.event === '*' || l.event === eventType) && (!l.id || l.id === row.id))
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
  if (table === 'drivers')
    return db.drivers.filter((d) => d.id === me || db.rides.some((r) => r.driver_id === d.id && r.rider_id === me));
  if (table === 'profiles')
    return db.profiles.filter(
      (p) => p.id === me || db.rides.some((r) => (r.rider_id === p.id && (r.driver_id === me || (r.status === 'requested' && eligible(me)))) || (r.driver_id === p.id && r.rider_id === me)),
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
          Object.assign(r, { id: uid(), code: code(), status: 'requested', driver_id: null, fare: null, cancelled_by: null, cancel_reason: null, created_at: new Date().toISOString() });
          setTimeout(() => autoDriver(r.id), 4000);
        } else if (t === 'drivers') {
          if (r.id !== me) return err('Not allowed');
          Object.assign(r, { status: 'pending', is_online: false, admin_note: null, lat: null, lng: null, location_at: null });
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

function rpc(name: string, args: Row) {
  const r = db.rides.find((x) => x.id === args.ride);
  if (!r) return err('Ride not found');
  if (name === 'accept_ride') {
    if (!eligible(me)) return err('Your account is not approved or a document has expired');
    if (db.rides.some((x) => x.driver_id === me && ['accepted', 'arrived', 'in_progress'].includes(x.status))) return err('Finish your current ride first');
    if (r.status !== 'requested') return err('This ride was already taken or cancelled');
    return rideUpdate(r, { driver_id: me, status: 'accepted' });
  }
  if (name === 'advance_ride') {
    if (r.driver_id !== me) return err('Not your ride');
    const ok = (r.status === 'accepted' && args.new_status === 'arrived') || (r.status === 'arrived' && args.new_status === 'in_progress') || (r.status === 'in_progress' && args.new_status === 'completed');
    if (!ok) return err(`Cannot go from ${r.status} to ${args.new_status}`);
    return rideUpdate(r, { status: args.new_status, fare: args.final_fare ?? r.fare });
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

// So a rider trying the preview alone sees a full trip: Maria accepts and drives to the pickup.
function autoDriver(rideId: string) {
  const r = db.rides.find((x) => x.id === rideId);
  const d = db.drivers.find((x) => x.id === IDS.maria)!;
  if (!r || r.status !== 'requested' || profileOf(me)?.role !== 'rider') return;
  if (db.rides.some((x) => x.driver_id === d.id && ['accepted', 'arrived', 'in_progress'].includes(x.status))) return;
  if (r.pickup_lat == null) Object.assign(r, { pickup_lat: MAP_CENTER.lat - 0.006, pickup_lng: MAP_CENTER.lng + 0.004 });
  rideUpdate(r, { driver_id: d.id, status: 'accepted' });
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
        const id = opts.filter?.startsWith('id=eq.') ? opts.filter.slice(6) : undefined;
        mine.push({ table: opts.table, event: opts.event, id, cb });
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
