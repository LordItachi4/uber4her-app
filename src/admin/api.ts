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
