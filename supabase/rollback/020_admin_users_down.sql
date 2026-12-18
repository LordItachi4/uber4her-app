-- Undo 020_admin_users.sql: drops the admin users and audit log functions and puts back the rules that let
-- Owners read admin_members and the audit log directly.
drop function if exists public.admin_users_list(text, text, int);
drop function if exists public.admin_add_user(text, text, text);
drop function if exists public.admin_set_user_role(uuid, text, text);
drop function if exists public.admin_set_user_active(uuid, boolean, text);
drop function if exists public.admin_audit_list(uuid, text, text, timestamptz, timestamptz, text, int);
drop function if exists public.admin_audit_export(uuid, text, text, timestamptz, timestamptz, text);
drop function if exists public.admin_audit_rows(uuid, text, text, timestamptz, timestamptz, text);
drop function if exists public.admin_keep_an_owner(uuid);
drop function if exists public.admin_users_reason(text);

drop policy if exists "admin reads own membership" on public.admin_members;
drop policy if exists "admin reads own membership, owners read all" on public.admin_members;
create policy "admin reads own membership, owners read all" on public.admin_members for select
  using (user_id = auth.uid() or admin_can('admins.manage'));
drop policy if exists "owners read the audit log" on public.admin_audit_log;
create policy "owners read the audit log" on public.admin_audit_log for select using (admin_can('audit.view'));
