// Every admin call to the database goes through this file, so the security boundary is easy to review.
// These run with the signed-in admin's own session (public anon key + her token). Never a service-role key.
import { supabase } from '../lib/supabase';
import type { AdminRole, Permission } from './permissions';
import type { PricingConfig } from '../pricing/engine';
import { normalize } from '../pricing/useQuote';

export type WhoAmI = {
  is_admin_account: boolean; // active admin member (MFA not needed for this answer)
  mfa_done: boolean; // this session signed in with the authenticator code (aal2)
  role: AdminRole | null;
  permissions: Permission[]; // empty until MFA is done
};

export async function whoami(): Promise<WhoAmI> {
  const { data, error } = await supabase.rpc('admin_whoami');
  if (error) throw error;
  return data as WhoAmI;
}

// ---------- Overview (Task A2, supabase/migrations/012_admin_overview.sql) ----------

/** Fields a role may not see are absent (undefined), never zero. */
export type Overview = {
  total_rides: number;
  completed_rides: number;
  cancelled_rides: number;
  open_rides: number;
  active_rides: number;
  online_drivers: number;
  approved_drivers: number;
  registered_passengers?: number;
  new_passengers?: number;
  pending_verifications?: number;
  trip_value?: number;
  commission_owed?: number;
  paid_trips?: number;
  unpaid_trips?: number;
  open_sos?: number;
  open_reports?: number;
  as_of: string;
};

export type SeriesPoint = {
  bucket: string;
  requested: number;
  completed: number;
  cancelled: number;
  trip_value: number | null; // null = role has no finance access
  commission_owed: number | null;
};

export type Activity = { at: string; kind: string; title: string; detail: string | null; ref_type: string | null; ref_id: string | null };

export type LiveMapData = {
  drivers: { id: string; first_name: string | null; lat: number; lng: number; location_at: string; on_trip: boolean }[];
  pickups: { id: string; code: string; status: string; lat: number; lng: number }[];
  as_of: string;
};

export async function overview(from: Date, to: Date): Promise<Overview> {
  const { data, error } = await supabase.rpc('admin_overview', { p_from: from.toISOString(), p_to: to.toISOString() });
  if (error) throw error;
  return data as Overview;
}

export async function rideSeries(from: Date, to: Date): Promise<SeriesPoint[]> {
  const { data, error } = await supabase.rpc('admin_ride_series', { p_from: from.toISOString(), p_to: to.toISOString() });
  if (error) throw error;
  return ((data as SeriesPoint[]) ?? []).map((p) => ({
    ...p,
    trip_value: p.trip_value == null ? null : Number(p.trip_value),
    commission_owed: p.commission_owed == null ? null : Number(p.commission_owed),
  }));
}

export async function recentActivity(limit = 15): Promise<Activity[]> {
  const { data, error } = await supabase.rpc('admin_recent_activity', { p_limit: limit });
  if (error) throw error;
  return (data as Activity[]) ?? [];
}

export async function liveMap(): Promise<LiveMapData> {
  const { data, error } = await supabase.rpc('admin_live_map');
  if (error) throw error;
  return data as LiveMapData;
}

// ---------- Drivers (Task A3, supabase/migrations/013_admin_drivers.sql) ----------

export type DriverTab = 'pending' | 'approved' | 'suspended' | 'online' | 'low'; // low: 019, approved and rated below 3.5 (3+ ratings)
export type DriverStatus = 'pending' | 'approved' | 'suspended';

export type DriverRow = {
  id: string;
  full_name: string;
  car_make: string;
  car_colour: string;
  plate: string;
  status: DriverStatus;
  is_online: boolean;
  blocked: boolean;
  selfie_path: string | null;
  rating_avg: number | null;
  rating_count: number | null;
  problems: string[]; // empty = every approval check passes
  applied_at: string;
};

export type DriverList = {
  rows: DriverRow[];
  total: number;
  page: number;
  per_page: number;
  counts: Record<DriverTab, number>;
};

export type DriverDocument = { key: string; label: string; date: string | null; kind: 'expiry' | 'issued'; ok: boolean };
export type DriverReview = { at: string; status: string; note: string | null; by: string };

export type DriverDetail = {
  id: string;
  full_name: string;
  status: DriverStatus;
  blocked: boolean;
  is_online: boolean;
  car_make: string;
  car_colour: string;
  plate: string;
  permit_number: string;
  selfie_path: string | null;
  selfie_at: string | null;
  id_number_masked: string | null; // the full number only comes from revealDriver()
  phone_masked: string | null;
  age: number | null;
  documents: DriverDocument[];
  problems: string[];
  trips_completed: number;
  rating_avg: number | null;
  rating_count: number | null;
  applied_at: string;
  approved_at: string | null;
  reviews: DriverReview[];
};

export async function driversList(tab: DriverTab, search: string, page: number): Promise<DriverList> {
  const { data, error } = await supabase.rpc('admin_drivers_list', { p_tab: tab, p_search: search || null, p_page: page });
  if (error) throw error;
  return data as DriverList;
}

export async function driverDetail(id: string): Promise<DriverDetail> {
  const { data, error } = await supabase.rpc('admin_driver_detail', { p_driver: id });
  if (error) throw error;
  return data as DriverDetail;
}

/** Approve, suspend or send back to review. The reason is saved in the review history and the audit log. */
export async function setDriverStatus(id: string, status: DriverStatus, reason: string): Promise<void> {
  const { error } = await supabase.rpc('admin_set_driver_status', { p_driver: id, p_status: status, p_reason: reason });
  if (error) throw error;
}

/** The full ID number or phone number. Every call is written to the audit log with the reason. */
export async function revealDriver(id: string, field: 'id_number' | 'phone', reason: string): Promise<string | null> {
  const { data, error } = await supabase.rpc('admin_reveal_driver', { p_driver: id, p_field: field, p_reason: reason });
  if (error) throw error;
  return (data as string | null) ?? null;
}

// ---------- Safety & Incidents (Task A4, supabase/migrations/014_admin_safety.sql) ----------

export type IncidentTab = 'open' | 'mine' | 'closed' | 'all';
export type IncidentKind = 'sos' | 'report';
export type IncidentStatus = 'open' | 'in_progress' | 'closed';
export type IncidentOutcome = 'safe' | 'police' | 'driver_suspended' | 'false_alarm' | 'other';

export const OUTCOME_LABEL: Record<IncidentOutcome, string> = {
  safe: 'Rider or driver safe',
  police: 'Police involved',
  driver_suspended: 'Driver suspended',
  false_alarm: 'False alarm',
  other: 'Other',
};

export type IncidentRow = {
  id: string;
  kind: IncidentKind;
  status: IncidentStatus;
  created_at: string;
  updated_at: string;
  reporter_name: string;
  reporter_role: 'rider' | 'driver' | 'admin';
  ride_code: string | null;
  assigned_to: string | null;
  assigned_name: string | null;
  outcome: IncidentOutcome | null;
  has_location: boolean;
  description: string | null;
};

export type SosAlert = { id: string; reporter_name: string | null; created_at: string };

export type IncidentList = {
  rows: IncidentRow[];
  total: number;
  page: number;
  per_page: number;
  counts: Record<IncidentTab, number>;
  sos_alerts: SosAlert[]; // SOS nobody has taken on yet, newest first (at most 5)
  sos_alert_count: number;
};

type Person = { id: string; name: string; phone_masked: string | null };

export type IncidentDetail = {
  id: string;
  kind: IncidentKind;
  status: IncidentStatus;
  description: string | null;
  lat: number | null;
  lng: number | null;
  created_at: string;
  updated_at: string;
  outcome: IncidentOutcome | null;
  closed_at: string | null;
  assigned_to: string | null;
  assigned_name: string | null;
  reporter: Person & { role: 'rider' | 'driver' | 'admin' };
  ride: null | {
    id: string;
    code: string;
    status: string;
    pickup_text: string;
    pickup_lat: number | null;
    pickup_lng: number | null;
    dropoff_text: string;
    dropoff_lat: number | null;
    dropoff_lng: number | null;
    created_at: string;
    accepted_at: string | null;
    started_at: string | null;
    completed_at: string | null;
    passenger_count: number;
    rider: Person;
    driver: (Person & { car: string; plate: string | null }) | null;
    trusted_contact_name: string | null;
    trusted_contact_phone_masked: string | null;
  };
  timeline: { at: string; kind: 'note' | 'status' | 'assign' | 'reporter'; body: string; by: string }[];
  handlers: { id: string; name: string }[]; // who it can be assigned to (empty for roles that cannot act)
};

export type IncidentContact = 'reporter' | 'rider' | 'driver' | 'trusted_contact';

export async function incidentsList(tab: IncidentTab, kind: IncidentKind | null, search: string, page: number): Promise<IncidentList> {
  const { data, error } = await supabase.rpc('admin_incidents_list', { p_tab: tab, p_kind: kind, p_search: search || null, p_page: page });
  if (error) throw error;
  return data as IncidentList;
}

/** SOS alerts nobody has taken on yet, for the banner on every admin page. */
export async function sosAlerts(): Promise<{ alerts: SosAlert[]; count: number }> {
  const d = await incidentsList('open', 'sos', '', 1);
  return { alerts: d.sos_alerts, count: d.sos_alert_count };
}

export async function incidentDetail(id: string): Promise<IncidentDetail> {
  const { data, error } = await supabase.rpc('admin_incident_detail', { p_incident: id });
  if (error) throw error;
  return data as IncidentDetail;
}

/** Take on, assign, close (with an outcome) or reopen. Each step goes into the case timeline and the audit log. */
export async function updateIncident(
  id: string,
  action: 'take' | 'assign' | 'close' | 'reopen',
  opts: { note?: string; assignee?: string; outcome?: IncidentOutcome } = {},
): Promise<void> {
  const { error } = await supabase.rpc('admin_incident_update', {
    p_incident: id, p_action: action, p_note: opts.note || null, p_assignee: opts.assignee ?? null, p_outcome: opts.outcome ?? null,
  });
  if (error) throw error;
}

export async function addIncidentNote(id: string, note: string): Promise<void> {
  const { error } = await supabase.rpc('admin_incident_add_note', { p_incident: id, p_note: note });
  if (error) throw error;
}

/** A full phone number. Every call is written to the audit log with the reason. */
export async function revealIncidentContact(id: string, who: IncidentContact, reason: string): Promise<string | null> {
  const { data, error } = await supabase.rpc('admin_reveal_incident_contact', { p_incident: id, p_who: who, p_reason: reason });
  if (error) throw error;
  return (data as string | null) ?? null;
}

// ---------- Rides (Task A5, supabase/migrations/015_admin_rides.sql) ----------

export type RideTab = 'active' | 'scheduled' | 'completed' | 'cancelled' | 'all';
export type PaymentMethod = 'cash' | 'eft' | 'ewallet';

export const PAYMENT_LABEL: Record<PaymentMethod, string> = { cash: 'Cash', eft: 'EFT', ewallet: 'eWallet' };
export const RIDE_STATUS_LABEL: Record<string, string> = {
  requested: 'Looking for a driver', accepted: 'Driver on the way', arrived: 'Driver arrived', in_progress: 'On the trip',
  completed: 'Completed', cancelled: 'Cancelled',
};

/** A ride in the list. First names and areas only: no phones, street addresses or positions. */
export type RideRow = {
  id: string;
  code: string;
  status: string;
  tab: Exclude<RideTab, 'all'>;
  created_at: string;
  scheduled_at: string | null;
  completed_at: string | null;
  rider_name: string | null;
  driver_name: string | null;
  pickup_area: string;
  dropoff_area: string;
  fare: number | null;
  offered_fare: number | null;
  payment_method: PaymentMethod;
  paid: boolean;
  incident_count: number | null; // null = this role cannot see incidents
};

export type RideList = { rows: RideRow[]; total: number; page: number; per_page: number; counts: Record<RideTab, number> };

export type RideFilters = { from: Date | null; to: Date | null; payment: PaymentMethod | null; hasIncident: boolean; search: string };

type RidePerson = { id: string; name: string; phone_masked: string | null; rating_avg: number | null; rating_count: number | null };

export type RideDetail = {
  id: string;
  code: string;
  status: string;
  tab: Exclude<RideTab, 'all'>;
  created_at: string;
  scheduled_at: string | null;
  accepted_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  pickup_area: string | null;
  pickup_text: string;
  pickup_lat: number | null;
  pickup_lng: number | null;
  dropoff_area: string | null;
  dropoff_text: string;
  dropoff_lat: number | null;
  dropoff_lng: number | null;
  passengers: Record<string, number> | null; // by type, never names
  notes: string | null;
  payment_method: PaymentMethod;
  paid: boolean;
  paid_at: string | null;
  cancelled_by: string | null;
  cancel_reason: string | null;
  fares: {
    recommended: number | null;
    minimum: number | null;
    offered: number | null;
    agreed: number | null;
    distance_km: number | null;
    duration_min: number | null;
    multiplier: number | null;
    commission_pct: number | null; // null unless the role has finance.view
    driver_earnings: number | null;
    commission: number | null;
  };
  rider: RidePerson;
  driver: (RidePerson & { car: string; plate: string | null }) | null;
  trusted_contact_name: string | null;
  trusted_contact_phone_masked: string | null;
  offers: { driver_name: string | null; amount: number; status: string; at: string }[];
  fare_changes: { amount: number; reason: string | null; status: string; at: string; responded_at: string | null; by: 'rider' | 'driver' | 'admin' }[];
  timeline: { at: string; actor_role: string; action: string; amount: number | null; who: string | null; reason: string | null }[];
  ratings: { from: 'rider' | 'driver'; stars: number; comment: string | null; at: string }[];
  incidents: { id: string; kind: IncidentKind; status: IncidentStatus; created_at: string }[] | null; // null = no safety.view
};

export type RideContact = 'rider' | 'driver' | 'trusted_contact';

export async function ridesList(tab: RideTab, f: RideFilters, page: number): Promise<RideList> {
  const { data, error } = await supabase.rpc('admin_rides_list', {
    p_tab: tab, p_from: f.from?.toISOString() ?? null, p_to: f.to?.toISOString() ?? null, p_payment: f.payment,
    p_has_incident: f.hasIncident, p_search: f.search || null, p_page: page,
  });
  if (error) throw error;
  return data as RideList;
}

export async function rideDetail(id: string): Promise<RideDetail> {
  const { data, error } = await supabase.rpc('admin_ride_detail', { p_ride: id });
  if (error) throw error;
  return data as RideDetail;
}

/** Cancel a ride that has not finished. The reason is shown to nobody but admins and goes into the audit log. */
export async function cancelRide(id: string, reason: string): Promise<void> {
  const { error } = await supabase.rpc('admin_cancel_ride', { p_ride: id, p_reason: reason });
  if (error) throw error;
}

/** A full phone number. Every call is written to the audit log with the reason. */
export async function revealRideContact(id: string, who: RideContact, reason: string): Promise<string | null> {
  const { data, error } = await supabase.rpc('admin_reveal_ride_contact', { p_ride: id, p_who: who, p_reason: reason });
  if (error) throw error;
  return (data as string | null) ?? null;
}

// ---------- Passengers (Task A6, supabase/migrations/016_admin_passengers.sql) ----------

export type PassengerTab = 'all' | 'new' | 'low' | 'blocked';

/** A rider in the list. The phone is always masked. */
export type PassengerRow = {
  id: string;
  full_name: string;
  phone_masked: string | null;
  created_at: string;
  blocked: boolean;
  rating_avg: number | null;
  rating_count: number | null;
  trips_completed: number;
};

export type PassengerList = { rows: PassengerRow[]; total: number; page: number; per_page: number; counts: Record<PassengerTab, number> };

export type PassengerDetail = {
  id: string;
  full_name: string;
  phone_masked: string | null; // the full number only comes from revealPassengerPhone()
  created_at: string;
  blocked: boolean;
  rating_avg: number | null;
  rating_count: number | null;
  trips_completed: number;
  trips_cancelled_by_her: number;
  current_ride: { id: string; code: string; status: string } | null;
  rides: { id: string; code: string; status: string; created_at: string; pickup_area: string; dropoff_area: string; fare: number | null; agreed: boolean; driver_name: string | null; cancelled_by: string | null }[];
  ratings: { stars: number; comment: string | null; at: string; driver_name: string | null; ride_id: string; ride_code: string }[];
  incidents: { id: string; kind: IncidentKind; status: IncidentStatus; created_at: string; by_her: boolean; ride_code: string | null }[] | null; // null = no safety.view
  history: { action: 'block' | 'unblock'; reason: string; at: string; by: string }[];
};

export async function passengersList(tab: PassengerTab, search: string, page: number): Promise<PassengerList> {
  const { data, error } = await supabase.rpc('admin_passengers_list', { p_tab: tab, p_search: search || null, p_page: page });
  if (error) throw error;
  return data as PassengerList;
}

export async function passengerDetail(id: string): Promise<PassengerDetail> {
  const { data, error } = await supabase.rpc('admin_passenger_detail', { p_user: id });
  if (error) throw error;
  return data as PassengerDetail;
}

/** Block (she can no longer book; a request still looking for a driver is cancelled) or unblock. Logged with the reason. */
export async function setPassengerBlocked(id: string, blocked: boolean, reason: string): Promise<{ cancelled_requests: number }> {
  const { data, error } = await supabase.rpc('admin_set_blocked', { p_user: id, p_blocked: blocked, p_reason: reason });
  if (error) throw error;
  return data as { cancelled_requests: number };
}

/** Her full phone number. Every call is written to the audit log with the reason. */
export async function revealPassengerPhone(id: string, reason: string): Promise<string | null> {
  const { data, error } = await supabase.rpc('admin_reveal_passenger_phone', { p_user: id, p_reason: reason });
  if (error) throw error;
  return (data as string | null) ?? null;
}

// ---------- Live Operations (Task A7, supabase/migrations/017_admin_live.sql) ----------

export type LiveDriver = {
  id: string;
  first_name: string | null;
  lat: number;
  lng: number;
  location_at: string;
  stale: boolean; // no position for more than 2 minutes
  ride_id: string | null;
  ride_code: string | null;
  ride_status: 'accepted' | 'arrived' | 'in_progress' | null;
};
export type LiveWaiting = {
  id: string;
  code: string;
  created_at: string;
  scheduled_at: string | null;
  waiting_since: string;
  pickup_area: string | null;
  pickup_street: string | null;
  dropoff_area: string | null;
  lat: number | null;
  lng: number | null;
  rider_name: string | null;
  offered_fare: number;
  payment_method: PaymentMethod;
  offers: number;
};
export type LiveUnderWay = {
  id: string;
  code: string;
  status: 'accepted' | 'arrived' | 'in_progress';
  pickup_area: string | null;
  dropoff_area: string | null;
  lat: number | null; // pickup point until the trip starts
  lng: number | null;
  rider_name: string | null;
  driver_id: string | null;
  driver_name: string | null;
  since: string; // accepted (on the way, arrived) or started (on the trip)
};
export type LiveBoard = { drivers: LiveDriver[]; waiting: LiveWaiting[]; under_way: LiveUnderWay[]; as_of: string };

export async function liveBoard(): Promise<LiveBoard> {
  const { data, error } = await supabase.rpc('admin_live_board');
  if (error) throw error;
  return data as LiveBoard;
}

// ---------- Payments & Finance (Task A8, supabase/migrations/018_admin_finance.sql) ----------
// The platform does not collect money yet: riders pay drivers directly. "Trip value" is what riders paid drivers,
// "commission owed" is what drivers owe the platform. Only completed trips with an agreed fare count.

export type FinanceRange = { from: Date | null; to: Date | null }; // null = no limit on that side

export type FinanceSummary = {
  trips: number;
  trip_value: number;
  commission_owed: number;
  driver_earnings: number;
  paid_trips: number;
  unpaid_trips: number;
  unpaid_value: number;
  by_method: Partial<Record<PaymentMethod, { trips: number; trip_value: number }>>;
  as_of: string;
};

export type FinanceTab = 'unpaid' | 'paid' | 'all';
export type FinanceTrip = {
  id: string;
  code: string;
  completed_at: string;
  rider_name: string | null;
  driver_id: string | null;
  driver_name: string | null;
  payment_method: PaymentMethod;
  fare: number;
  commission_pct: number | null;
  commission: number;
  driver_earnings: number;
  paid: boolean;
  paid_at: string | null;
};
export type FinanceTrips = { rows: FinanceTrip[]; total: number; page: number; per_page: number; counts: Record<FinanceTab, number> };

export type DriverStatement = {
  driver_id: string;
  driver_name: string;
  trips: number;
  trip_value: number;
  commission_owed: number;
  driver_earnings: number;
  unpaid_trips: number;
  last_trip: string;
};
export type DriverStatements = { rows: DriverStatement[]; total: number; page: number; per_page: number };

export type FinanceExportRow = {
  code: string;
  completed_at: string;
  rider: string | null;
  driver: string | null;
  payment_method: PaymentMethod;
  fare: number;
  commission_pct: number | null;
  commission: number;
  driver_earnings: number;
  paid: boolean;
  paid_at: string | null;
};

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const n = (v: unknown) => Number(v ?? 0);

export async function financeSummary(r: FinanceRange): Promise<FinanceSummary> {
  const { data, error } = await supabase.rpc('admin_finance_summary', { p_from: iso(r.from), p_to: iso(r.to) });
  if (error) throw error;
  const d = data as FinanceSummary;
  const by: FinanceSummary['by_method'] = {};
  for (const [k, v] of Object.entries(d.by_method ?? {})) by[k as PaymentMethod] = { trips: n(v?.trips), trip_value: n(v?.trip_value) };
  return {
    ...d, trip_value: n(d.trip_value), commission_owed: n(d.commission_owed), driver_earnings: n(d.driver_earnings),
    unpaid_value: n(d.unpaid_value), by_method: by,
  };
}

export async function financeTrips(tab: FinanceTab, r: FinanceRange, payment: PaymentMethod | null, search: string, page: number): Promise<FinanceTrips> {
  const { data, error } = await supabase.rpc('admin_finance_trips', {
    p_tab: tab, p_from: iso(r.from), p_to: iso(r.to), p_payment: payment, p_search: search || null, p_page: page,
  });
  if (error) throw error;
  const d = data as FinanceTrips;
  return {
    ...d,
    rows: d.rows.map((x) => ({ ...x, fare: n(x.fare), commission: n(x.commission), driver_earnings: n(x.driver_earnings) })),
  };
}

export async function driverStatements(r: FinanceRange, search: string, page: number): Promise<DriverStatements> {
  const { data, error } = await supabase.rpc('admin_driver_statements', { p_from: iso(r.from), p_to: iso(r.to), p_search: search || null, p_page: page });
  if (error) throw error;
  const d = data as DriverStatements;
  return {
    ...d,
    rows: d.rows.map((x) => ({ ...x, trip_value: n(x.trip_value), commission_owed: n(x.commission_owed), driver_earnings: n(x.driver_earnings) })),
  };
}

/** Up to 5000 completed trips in the period. The database records every download in the audit log. */
export async function financeExport(from: Date, to: Date): Promise<FinanceExportRow[]> {
  const { data, error } = await supabase.rpc('admin_finance_export', { p_from: from.toISOString(), p_to: to.toISOString() });
  if (error) throw error;
  return (data as FinanceExportRow[]) ?? [];
}

/** Needs finance.mark_paid and a note of 10 to 300 characters (saved in the audit log). */
export async function markPaid(rideId: string, note: string): Promise<void> {
  const { error } = await supabase.rpc('admin_mark_paid', { ride: rideId, note });
  if (error) throw error;
}

// ---------- System Settings (Task A9, supabase/migrations/019_admin_settings.sql) ----------
// Prices change only through admin_update_pricing / admin_restore_pricing: the database checks the role per field
// (commission_pct needs settings.commission, the rest settings.pricing), the reason, the version and every value.

export type SettingsData = {
  config: PricingConfig & { updated_at: string };
  updated_by_name: string | null;
  market: { open_requests: number; online_drivers: number };
  can_edit: { pricing: boolean; commission: boolean };
};
export type FieldChange = { from: unknown; to: unknown };
export type PricingVersion = {
  version: number;
  changed_at: string;
  changed_by_name: string | null;
  reason: string | null;
  restored_from: number | null;
  is_live: boolean;
  changes: Record<string, FieldChange>; // compared with the version before it
  differs_from_live: Record<string, FieldChange>; // what a restore would change now
};
export type PricingHistory = { rows: PricingVersion[]; total: number; page: number; per_page: number };

export async function settings(): Promise<SettingsData> {
  const { data, error } = await supabase.rpc('admin_settings');
  if (error) throw error;
  const d = data as SettingsData;
  return { ...d, config: { ...normalize(d.config as unknown as Record<string, unknown>), updated_at: d.config.updated_at } };
}

/** changes: only the fields that change. expectedVersion: the version the page showed (stale saves are refused). */
export async function updatePricing(changes: Partial<PricingConfig>, reason: string, expectedVersion: number): Promise<{ version: number }> {
  const { data, error } = await supabase.rpc('admin_update_pricing', { changes, reason, expected_version: expectedVersion });
  if (error) throw error;
  return data as { version: number };
}

export async function pricingHistory(page: number): Promise<PricingHistory> {
  const { data, error } = await supabase.rpc('admin_pricing_history', { p_page: page });
  if (error) throw error;
  return data as PricingHistory;
}

export async function restorePricing(version: number, reason: string, expectedVersion: number): Promise<{ version: number }> {
  const { data, error } = await supabase.rpc('admin_restore_pricing', { p_version: version, reason, expected_version: expectedVersion });
  if (error) throw error;
  return data as { version: number };
}

// ---------- Admin Users & Permissions (Task A10, supabase/migrations/020_admin_users.sql) ----------
// Owners only (admins.manage; the audit log needs audit.view), with MFA. Every change needs a reason (10-300 characters)
// that goes into the audit log. The database refuses changes to your own access and keeps at least one active Owner.

export type AdminUserTab = 'active' | 'off';
export type AdminUser = {
  user_id: string;
  full_name: string | null;
  email: string | null;
  role: AdminRole;
  active: boolean;
  blocked: boolean;
  mfa_set_up: boolean; // a verified authenticator app (Supabase Auth)
  last_sign_in_at: string | null;
  added_at: string;
  added_by_name: string | null; // null when added in the SQL editor
  updated_at: string;
  is_me: boolean;
};
export type AdminUserList = { rows: AdminUser[]; total: number; page: number; per_page: number; counts: Record<AdminUserTab, number> };

export async function adminUsers(tab: AdminUserTab, search: string, page: number): Promise<AdminUserList> {
  const { data, error } = await supabase.rpc('admin_users_list', { p_tab: tab, p_search: search || null, p_page: page });
  if (error) throw error;
  return data as AdminUserList;
}

/** Makes an account that already signed up in the app an admin. */
export async function addAdmin(email: string, role: AdminRole, reason: string): Promise<{ user_id: string; role: AdminRole }> {
  const { data, error } = await supabase.rpc('admin_add_user', { p_email: email, p_role: role, p_reason: reason });
  if (error) throw error;
  return data as { user_id: string; role: AdminRole };
}

export async function setAdminRole(userId: string, role: AdminRole, reason: string): Promise<void> {
  const { error } = await supabase.rpc('admin_set_user_role', { p_user: userId, p_role: role, p_reason: reason });
  if (error) throw error;
}

export async function setAdminActive(userId: string, active: boolean, reason: string): Promise<void> {
  const { error } = await supabase.rpc('admin_set_user_active', { p_user: userId, p_active: active, p_reason: reason });
  if (error) throw error;
}

export type AuditFilters = { admin: string | null; target: string | null; action: string | null; from: Date | null; to: Date | null; search: string };
export type AuditRow = {
  id: number;
  at: string;
  admin_id: string | null;
  admin_name: string | null; // 'SQL editor' when the change was made in the database directly
  admin_role: AdminRole | null;
  action: string;
  target_type: string;
  target_id: string | null;
  target_name?: string | null; // the person's name, for rows about an admin, an account or a driver (not in the download)
  reason: string | null;
  changes: Record<string, unknown> | null;
};
export type AuditList = {
  rows: AuditRow[];
  total: number;
  page: number;
  per_page: number;
  admins: { id: string; name: string | null }[];
  targets: string[];
};
const auditArgs = (f: AuditFilters) => ({
  p_admin: f.admin, p_target: f.target, p_action: f.action, p_from: f.from?.toISOString() ?? null, p_to: f.to?.toISOString() ?? null,
  p_search: f.search || null,
});

export async function auditList(f: AuditFilters, page: number): Promise<AuditList> {
  const { data, error } = await supabase.rpc('admin_audit_list', { ...auditArgs(f), p_page: page });
  if (error) throw error;
  return data as AuditList;
}

/** Up to 5000 rows, newest first. The download itself is written to the audit log. */
export async function auditExport(f: AuditFilters): Promise<Omit<AuditRow, 'admin_id'>[]> {
  const { data, error } = await supabase.rpc('admin_audit_export', auditArgs(f));
  if (error) throw error;
  return data as Omit<AuditRow, 'admin_id'>[];
}

// ---------- Notifications (Task A11, supabase/migrations/021_admin_notifications.sql) ----------
// Needs notifications.send (Owner, Operations). Groups are fixed and built by the database. Each message is saved for
// everyone in the group (the Messages card in the app) and sent as a phone notification to those with notifications on.

export type NotifyGroup = 'riders' | 'drivers' | 'drivers_approved' | 'drivers_pending' | 'drivers_expiring';
export type NotifyPreview = { group: NotifyGroup; people: number; phones: number; sent_last_hour: number };
export type Broadcast = {
  id: string;
  created_at: string;
  sent_by_name: string | null;
  sent_by_role: AdminRole | null;
  audience: NotifyGroup;
  title: string;
  body: string;
  reason: string;
  people: number;
  phones: number;
  read: number;
};
export type BroadcastHistory = { rows: Broadcast[]; total: number; page: number; per_page: number };

export async function notifyPreview(group: NotifyGroup): Promise<NotifyPreview> {
  const { data, error } = await supabase.rpc('admin_notify_preview', { p_group: group });
  if (error) throw error;
  return data as NotifyPreview;
}

/** expectedPeople: the count the admin saw; the database refuses the send if the group changed since. */
export async function notifySend(group: NotifyGroup, title: string, body: string, reason: string, expectedPeople: number)
  : Promise<{ id: string; people: number; phones: number }> {
  const { data, error } = await supabase.rpc('admin_notify_send', {
    p_group: group, p_title: title, p_body: body, p_reason: reason, p_expected_people: expectedPeople,
  });
  if (error) throw error;
  return data as { id: string; people: number; phones: number };
}

export async function notifyHistory(page: number): Promise<BroadcastHistory> {
  const { data, error } = await supabase.rpc('admin_notify_history', { p_page: page });
  if (error) throw error;
  return data as BroadcastHistory;
}

// ---------- Analytics & Reports (Task A12, supabase/migrations/022_admin_analytics.sql) ----------
// Needs analytics.view (every role). Totals only: no names, phones, addresses or ride IDs. Places and routes with
// fewer than 3 trips are added up as "Other". Money comes back only with finance.view, incidents only with safety.view.

export type AnalyticsReport = 'demand' | 'service' | 'pricing' | 'people';
export type Minutes = { trips: number; median: number | null; p90: number | null };
export type PlaceRow = { name: string; requests: number; completed: number; other: boolean };
export type DemandReport = {
  totals: { requests: number; completed: number; cancelled: number; scheduled: number };
  grid: { day: number; hour: number; requests: number; completed: number }[]; // day 1 = Monday, Windhoek time
  pickup_areas: PlaceRow[];
  dropoff_areas: PlaceRow[];
  routes: PlaceRow[];
  as_of: string;
};
export type ServiceReport = {
  funnel: { requested: number; got_offer: number; driver_chosen: number; completed: number; still_open: number };
  cancellations: { by: 'rider' | 'driver' | 'admin' | 'system'; stage: 'before_driver' | 'before_pickup' | 'during_trip'; trips: number }[];
  waits: { to_first_offer: Minutes; to_driver_chosen: Minutes; pickup: Minutes; trip: Minutes };
  unit: 'day' | 'week';
  trend: { at: string; requests: number; completed: number }[];
  as_of: string;
};
export type PricingReport = {
  vs_recommended: { trips: number; below: number; at: number; above: number;
    median_fare: number | null; median_recommended: number | null; median_diff_pct: number | null };
  offers: { requests: number; offers: number; per_request: Record<'0' | '1' | '2' | '3' | '4+', number>;
    with_counter: number; counters: number; rider_raised: number };
  money: null | { trip_value: number; commission_owed: number; trips: number;
    by_area: { name: string; trips: number; trip_value: number; commission_owed: number; other: boolean }[] };
  money_allowed: boolean;
  as_of: string;
};
export type PeopleReport = {
  weekly: { week: string; riders: number; drivers: number; approved: number }[];
  drivers: { active: number; approved_now: number; trips_per_active: number | null; median_trips: number | null };
  riders: { requested: number; rode: number; repeat: number };
  ratings: Record<'drivers' | 'riders', { count: number; average: number | null; low: number }>;
  safety: null | { sos: number; reports: number; completed_trips: number; per_1000_trips: number | null };
  safety_allowed: boolean;
  as_of: string;
};
export type AnalyticsData = { demand: DemandReport; service: ServiceReport; pricing: PricingReport; people: PeopleReport };

export async function analytics<R extends AnalyticsReport>(report: R, from: Date, to: Date): Promise<AnalyticsData[R]> {
  const { data, error } = await supabase.rpc(`admin_analytics_${report}`, { p_from: from.toISOString(), p_to: to.toISOString() });
  if (error) throw error;
  return data as AnalyticsData[R];
}

/** The same totals as the section, for a CSV download. The download is written to the audit log. */
export async function analyticsExport<R extends AnalyticsReport>(report: R, from: Date, to: Date): Promise<AnalyticsData[R]> {
  const { data, error } = await supabase.rpc('admin_analytics_export', { p_report: report, p_from: from.toISOString(), p_to: to.toISOString() });
  if (error) throw error;
  return data as AnalyticsData[R];
}
