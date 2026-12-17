-- Undo 011_admin_foundation.sql: is_admin() goes back to "profiles.role = 'admin'" with no MFA check.
-- Only for an emergency (for example an admin locked out of SOS handling by MFA).
-- WARNING: this deletes admin_members and the admin audit log. Copy the log first if you need it:
--   select * from public.admin_audit_log order by at;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'admin');
$$;

drop trigger if exists zz_audit_admin on public.drivers;
drop trigger if exists zz_audit_admin on public.incidents;
drop trigger if exists zz_audit_admin on public.profiles;
drop trigger if exists zz_audit_admin on public.rides;
drop trigger if exists zz_audit_admin on public.pricing_config;
drop table if exists public.admin_audit_log;   -- its own triggers go with it
drop table if exists public.admin_members;     -- its triggers and policy go with it

drop function if exists public.admin_whoami();
drop function if exists public.admin_can(text);
drop function if exists public.admin_role();
drop function if exists public.admin_member_role(uuid);
drop function if exists public.session_aal();
drop function if exists public.admin_role_permissions(text);
drop function if exists public.audit_admin_change();
drop function if exists public.write_admin_audit(text, text, text, jsonb);
drop function if exists public.audit_diff(jsonb, jsonb, text[]);
drop function if exists public.audit_log_is_append_only();
drop function if exists public.touch_admin_member();
