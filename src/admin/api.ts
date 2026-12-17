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

/** Number of SOS alerts not yet resolved. Needs the safety.view permission (the database checks is_admin()). */
export async function openSosCount(): Promise<number> {
  const { count, error } = await supabase
    .from('incidents')
    .select('id', { count: 'exact', head: true })
    .eq('kind', 'sos')
    .eq('resolved', false);
  if (error) throw error;
  return count ?? 0;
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
