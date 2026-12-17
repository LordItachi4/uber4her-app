-- ============================================================================================
-- Task A1: admin foundation (audit finding S-11).
-- Run AFTER schema.sql and migrations 002-010.
--
-- * admin_members: who is an admin and with which role (owner, operations, safety, finance, support).
-- * is_admin() now needs ALL of: profiles.role = 'admin', an active admin_members row, and a session
--   signed in with MFA (JWT claim aal = 'aal2'). Every existing rule that uses is_admin() is
--   therefore protected by MFA at once. A stolen password alone opens no admin data.
-- * admin_can(permission): one place that says which role may do what.
-- * admin_whoami(): tells the dashboard who you are, your role and whether MFA is done.
-- * admin_audit_log: append-only record of admin changes, written only by the database.
--   Nobody can change or delete a row through the app; only owners can read it.
--
-- Everyone who has profiles.role = 'admin' when this runs becomes an OWNER.
-- To make someone an admin later (SQL editor):
--   update public.profiles set role = 'admin' where id = (select id from auth.users where email = 'EMAIL');
--   insert into public.admin_members (user_id, role) select id, 'owner' from auth.users where email = 'EMAIL';
-- Undo: supabase/rollback/011_admin_foundation_down.sql
-- ============================================================================================

-- ---------- Who is an admin ----------
create table public.admin_members (
  user_id uuid primary key references public.profiles on delete cascade,
  role text not null check (role in ('owner', 'operations', 'safety', 'finance', 'support')),
  active boolean not null default true,
  added_by uuid,
  added_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.admin_members enable row level security;
-- 008 gives signed-in users write access to every new table by default. Take it back:
-- admins are added in the SQL editor until the Admin Users page (Task A10) has its own logged function.
revoke all on public.admin_members from authenticated;
grant select on public.admin_members to authenticated;

insert into public.admin_members (user_id, role)
select id, 'owner' from public.profiles where role = 'admin'
on conflict (user_id) do nothing;

-- ---------- Role -> permissions (mirror: src/admin/permissions.ts) ----------
create or replace function public.admin_role_permissions(r text) returns text[]
language sql immutable set search_path = public as $$
  select case r
    when 'owner' then array[
      'overview.view', 'live.view', 'rides.view', 'rides.cancel', 'people.view', 'drivers.review', 'drivers.suspend',
      'users.block', 'reveal.driver_docs', 'reveal.contact', 'safety.view', 'safety.manage', 'finance.view',
      'finance.mark_paid', 'analytics.view', 'notifications.send', 'settings.pricing', 'settings.commission',
      'admins.manage', 'audit.view', 'classic.use']
    when 'operations' then array[
      'overview.view', 'live.view', 'rides.view', 'rides.cancel', 'people.view', 'drivers.review', 'drivers.suspend',
      'users.block', 'reveal.driver_docs', 'safety.view', 'analytics.view', 'notifications.send']
    when 'safety' then array[
      'overview.view', 'live.view', 'rides.view', 'rides.cancel', 'people.view', 'drivers.suspend', 'reveal.contact',
      'safety.view', 'safety.manage', 'analytics.view']
    when 'finance' then array[
      'overview.view', 'live.view', 'rides.view', 'finance.view', 'finance.mark_paid', 'settings.commission',
      'analytics.view']
    when 'support' then array['overview.view', 'live.view', 'rides.view', 'people.view', 'analytics.view']
    else array[]::text[]
  end;
$$;

-- The session's assurance level: 'aal2' after the authenticator code, 'aal1' after a password only.
create or replace function public.session_aal() returns text
language sql stable set search_path = public as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1');
$$;

-- An admin account (role + active membership), whether or not MFA is done yet. Internal helper.
create or replace function public.admin_member_role(uid uuid) returns text
language sql stable security definer set search_path = public as $$
  select m.role from admin_members m join profiles p on p.id = m.user_id
  where m.user_id = uid and m.active and p.role = 'admin' and not p.blocked;
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and session_aal() = 'aal2' and admin_member_role(auth.uid()) is not null;
$$;

-- Role of the signed-in admin, only once MFA is done.
create or replace function public.admin_role() returns text
language sql stable security definer set search_path = public as $$
  select case when is_admin() then admin_member_role(auth.uid()) end;
$$;

create or replace function public.admin_can(permission text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(permission = any (admin_role_permissions(admin_role())), false);
$$;

-- What the dashboard needs to decide what to show. Safe to call for anyone: non-admins get is_admin_account = false.
create or replace function public.admin_whoami() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'is_admin_account', admin_member_role(auth.uid()) is not null,
    'mfa_done', session_aal() = 'aal2',
    'role', admin_member_role(auth.uid()),
    'permissions', to_jsonb(case when is_admin() then admin_role_permissions(admin_member_role(auth.uid())) else array[]::text[] end)
  );
$$;

create policy "admin reads own membership, owners read all" on public.admin_members for select
  using (user_id = auth.uid() or admin_can('admins.manage'));

-- ---------- Audit log ----------
create table public.admin_audit_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  admin_id uuid,            -- null = a change made in the Supabase SQL editor
  admin_role text,
  action text not null,     -- e.g. driver.status, incident.update, profile.block, ride.cancel, pricing.update
  target_type text not null,
  target_id text,
  reason text,              -- set by admin functions through set_config('app.admin_reason', ..., true)
  changes jsonb not null default '{}'  -- only the columns that changed: {"status": {"from": "pending", "to": "approved"}}
);
create index admin_audit_log_at_idx on public.admin_audit_log (at desc);
create index admin_audit_log_target_idx on public.admin_audit_log (target_type, target_id);
alter table public.admin_audit_log enable row level security;
revoke all on public.admin_audit_log from authenticated;
grant select on public.admin_audit_log to authenticated;
revoke all on sequence public.admin_audit_log_id_seq from authenticated;
create policy "owners read the audit log" on public.admin_audit_log for select using (admin_can('audit.view'));

-- Even the database owner's own sessions cannot edit history by accident.
create or replace function public.audit_log_is_append_only() returns trigger
language plpgsql set search_path = public as $$
begin
  raise exception 'The admin audit log cannot be changed or deleted';
end $$;
create trigger admin_audit_log_no_update before update or delete on public.admin_audit_log
  for each row execute function public.audit_log_is_append_only();
create trigger admin_audit_log_no_truncate before truncate on public.admin_audit_log
  for each statement execute function public.audit_log_is_append_only();

-- Columns that changed between two rows, minus noisy or sensitive ones.
create or replace function public.audit_diff(old_row jsonb, new_row jsonb, skip text[]) returns jsonb
language sql immutable set search_path = public as $$
  select coalesce(jsonb_object_agg(k, jsonb_build_object('from', old_row -> k, 'to', new_row -> k)), '{}'::jsonb)
  from jsonb_object_keys(coalesce(new_row, old_row)) k
  where not (k = any (skip)) and (old_row -> k) is distinct from (new_row -> k);
$$;

create or replace function public.write_admin_audit(action text, target_type text, target_id text, changes jsonb)
returns void language sql security definer set search_path = public as $$
  insert into admin_audit_log (admin_id, admin_role, action, target_type, target_id, reason, changes)
  values (auth.uid(), admin_member_role(auth.uid()), action, target_type, target_id,
          nullif(current_setting('app.admin_reason', true), ''), coalesce(changes, '{}'));
$$;

-- One trigger function for every table an admin can change. It logs only when the change was made
-- by an admin (MFA done) or in the SQL editor (no app user), never for riders' and drivers' own edits.
create or replace function public.audit_admin_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  o jsonb := case when tg_op = 'INSERT' then null else to_jsonb(old) end;
  n jsonb := case when tg_op = 'DELETE' then null else to_jsonb(new) end;
  -- Never copy ID numbers, phone numbers or positions into the log; record only that they changed.
  hidden text[] := array['id_number', 'phone', 'trusted_contact_phone', 'lat', 'lng', 'pickup_lat', 'pickup_lng',
                         'dropoff_lat', 'dropoff_lng'];
  noise text[] := array['location_at', 'updated_at', 'is_online'];
  d jsonb;
  k text;
  act text;
begin
  if not (is_admin() or auth.uid() is null) then return coalesce(new, old); end if;
  d := audit_diff(o, n, noise);
  foreach k in array hidden loop
    if d ? k then d := d || jsonb_build_object(k, 'changed'); end if;
  end loop;
  if d = '{}'::jsonb then return coalesce(new, old); end if;
  act := case
    when tg_table_name = 'drivers' and d ? 'status' then 'driver.status'
    when tg_table_name = 'profiles' and d ? 'blocked' then 'profile.block'
    when tg_table_name = 'profiles' and d ? 'role' then 'profile.role'
    when tg_table_name = 'rides' and d ? 'status' and n ->> 'status' = 'cancelled' then 'ride.cancel'
    when tg_table_name = 'rides' and d ? 'paid' then 'ride.mark_paid'
    when tg_table_name = 'admin_members' then 'admin.' || lower(tg_op)
    else rtrim(tg_table_name, 's') || '.' || lower(tg_op)
  end;
  perform write_admin_audit(act, rtrim(tg_table_name, 's'), coalesce(n, o) ->> (case when tg_table_name = 'admin_members' then 'user_id' else 'id' end), d);
  return coalesce(new, old);
end $$;

create trigger zz_audit_admin after update on public.drivers for each row execute function public.audit_admin_change();
create trigger zz_audit_admin after update on public.incidents for each row execute function public.audit_admin_change();
create trigger zz_audit_admin after update on public.profiles for each row execute function public.audit_admin_change();
create trigger zz_audit_admin after update on public.rides for each row execute function public.audit_admin_change();
create trigger zz_audit_admin after update on public.pricing_config for each row execute function public.audit_admin_change();
create trigger zz_audit_admin after insert or update or delete on public.admin_members
  for each row execute function public.audit_admin_change();

create or replace function public.touch_admin_member() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  return new;
end $$;
create trigger admin_members_touch before update on public.admin_members
  for each row execute function public.touch_admin_member();

-- ---------- Who may call what (same rules as 007) ----------
-- Supabase grants EXECUTE on new functions to authenticated (and sometimes anon) directly, not only through
-- public, so take it away from all three first, then grant back only what the dashboard calls.
do $$ declare f text; r text; begin
  foreach f in array array['public.admin_role_permissions(text)', 'public.session_aal()', 'public.admin_member_role(uuid)',
    'public.admin_role()', 'public.admin_can(text)', 'public.admin_whoami()', 'public.audit_diff(jsonb, jsonb, text[])',
    'public.write_admin_audit(text, text, text, jsonb)', 'public.audit_admin_change()', 'public.audit_log_is_append_only()',
    'public.touch_admin_member()'] loop
    foreach r in array array['public', 'authenticated', 'anon'] loop
      if r = 'public' or exists (select 1 from pg_roles where rolname = r) then
        execute format('revoke execute on function %s from %s', f, r);
      end if;
    end loop;
  end loop;
end $$;
grant execute on function public.admin_whoami() to authenticated;
grant execute on function public.admin_can(text) to authenticated;
grant execute on function public.admin_role() to authenticated;
grant execute on function public.admin_role_permissions(text) to authenticated;
grant execute on function public.session_aal() to authenticated;
-- Signed-out visitors (anon) get nothing at all on the new tables.
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on public.admin_members, public.admin_audit_log from anon';
    execute 'revoke all on sequence public.admin_audit_log_id_seq from anon';
  end if;
end $$;
-- admin_member_role(uuid) takes any user id, so it stays internal (policies call it as the definer).
-- write_admin_audit() stays internal: the app can never write to the audit log directly.
