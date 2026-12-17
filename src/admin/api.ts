// Every admin call to the database goes through this file, so the security boundary is easy to review.
// These run with the signed-in admin's own session (public anon key + her token). Never a service-role key.
import { supabase } from '../lib/supabase';
import type { AdminRole, Permission } from './permissions';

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

export type DriverTab = 'pending' | 'approved' | 'suspended' | 'online';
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
  timeline: { at: string; kind: 'note' | 'status' | 'assign'; body: string; by: string }[];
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
