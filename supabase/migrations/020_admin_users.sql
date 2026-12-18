-- ============================================================================================
-- Task A10: the admin Users & Permissions page and the audit log viewer.
-- Run AFTER 019_admin_settings.sql.
--
-- Everything here is for Owners (admins.manage; the audit log needs audit.view) with MFA, and every change
-- needs a reason of 10-300 characters, which goes into the audit log.
-- * admin_users_list       admins with role, authenticator set up or not, last sign-in, who added them.
-- * admin_add_user         makes an EXISTING account (signed up in the app) an admin. Refused for drivers,
--                          accounts with rides, blocked accounts and existing admins.
-- * admin_set_user_role    changes a role.
-- * admin_set_user_active  switches an admin off or back on. Off takes effect on the next request.
-- * Guards: nobody changes their own access, and there is always at least one active Owner.
-- * admin_audit_list / admin_audit_export   read and download the audit log (the download is logged).
-- * The "owners read all" rule on admin_members and the direct-read rule on admin_audit_log are removed:
--   admins still read their own membership; everything else goes through these functions.
-- Not here: resetting a lost authenticator and email invitations need Supabase's auth admin key.
-- Undo: supabase/rollback/020_admin_users_down.sql
-- ============================================================================================

-- ---------- Direct reads ----------
drop policy if exists "admin reads own membership, owners read all" on public.admin_members;
create policy "admin reads own membership" on public.admin_members for select using (user_id = auth.uid());
drop policy if exists "owners read the audit log" on public.admin_audit_log;

-- ---------- Checks (internal) ----------
create or replace function public.admin_users_reason(reason text) returns text
language plpgsql immutable set search_path = public as $$
declare why text := trim(coalesce(reason, ''));
begin
  if length(why) < 10 then raise exception 'Write a reason of at least 10 characters'; end if;
  if length(why) > 300 then raise exception 'Keep the reason under 300 characters'; end if;
  return why;
end $$;

-- Raises unless at least one OTHER active Owner (with an admin profile, not blocked) would remain.
create or replace function public.admin_keep_an_owner(leaving uuid) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from admin_members m join profiles p on p.id = m.user_id
                 where m.role = 'owner' and m.active and p.role = 'admin' and not p.blocked and m.user_id <> leaving) then
    raise exception 'This is the last active Owner. Make someone else an Owner first.';
  end if;
end $$;

-- ---------- List ----------
-- p_tab: active | off. Search: name or email. 25 per page; Owners first, then by name.
create or replace function public.admin_users_list(p_tab text default 'active', p_search text default null, p_page int default 1)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  per int := 25;
  pg int := greatest(coalesce(p_page, 1), 1);
  q text := nullif(trim(coalesce(p_search, '')), '');
  pat text;
  total int;
  out_rows jsonb;
  counts jsonb;
begin
  if not admin_can('admins.manage') then raise exception 'Owners only' using errcode = '42501'; end if;
  if p_tab not in ('active', 'off') then raise exception 'Unknown tab'; end if;
  if length(q) > 80 then raise exception 'Search is too long'; end if;
  pat := '%' || replace(replace(replace(coalesce(q, ''), '\', '\\'), '%', '\%'), '_', '\_') || '%';

  with m as (
    select a.*, p.full_name, p.blocked, u.email, u.last_sign_in_at,
           exists (select 1 from auth.mfa_factors f where f.user_id = a.user_id and f.status = 'verified') as mfa,
           (select first_name(full_name) from profiles where id = a.added_by) as added_by_name
    from admin_members a
    join profiles p on p.id = a.user_id
    left join auth.users u on u.id = a.user_id
    where (p_tab = 'active') = (a.active and p.role = 'admin')
      and (q is null or p.full_name ilike pat or u.email ilike pat)
  ),
  page as (
    select m.*, count(*) over () as n,
           row_number() over (order by (m.role = 'owner') desc, m.full_name, m.user_id) as ord
    from m
  )
  select coalesce(max(n), 0)::int,
         coalesce(jsonb_agg(jsonb_build_object(
           'user_id', user_id, 'full_name', full_name, 'email', email, 'role', role, 'active', active, 'blocked', blocked,
           'mfa_set_up', mfa, 'last_sign_in_at', last_sign_in_at, 'added_at', added_at, 'added_by_name', added_by_name,
           'updated_at', updated_at, 'is_me', user_id = auth.uid()) order by ord)
           filter (where ord > (pg - 1) * per and ord <= pg * per), '[]')
  into total, out_rows from page;

  select jsonb_build_object('active', count(*) filter (where a.active and p.role = 'admin'),
                            'off', count(*) filter (where not (a.active and p.role = 'admin')))
  into counts from admin_members a join profiles p on p.id = a.user_id;

  return jsonb_build_object('rows', out_rows, 'total', total, 'page', pg, 'per_page', per, 'counts', counts);
end $$;

-- ---------- Add ----------
create or replace function public.admin_add_user(p_email text, p_role text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  why text;
  uid uuid;
  p profiles;
begin
  if not admin_can('admins.manage') then raise exception 'Owners only' using errcode = '42501'; end if;
  if p_role not in ('owner', 'operations', 'safety', 'finance', 'support') then raise exception 'Unknown role'; end if;
  why := admin_users_reason(p_reason);
  select id into uid from auth.users where lower(email) = lower(trim(coalesce(p_email, ''))) limit 1;
  if uid is null then raise exception 'No account uses this email. Ask the person to sign up in the app first.'; end if;
  select * into p from profiles where id = uid;
  if not found then raise exception 'This account has not finished signing up yet.'; end if;
  if exists (select 1 from admin_members where user_id = uid) then
    raise exception 'This account is already an admin. Find it in the list (it may be switched off).';
  end if;
  if p.role = 'driver' or exists (select 1 from drivers where id = uid) then
    raise exception 'This is a driver account. Use a separate account for admin work.';
  end if;
  if exists (select 1 from rides where rider_id = uid or driver_id = uid) then
    raise exception 'This account has rides. Use a separate account for admin work.';
  end if;
  if p.blocked then raise exception 'This account is blocked.'; end if;

  perform set_config('app.admin_reason', why, true);
  update profiles set role = 'admin' where id = uid;
  insert into admin_members (user_id, role, added_by) values (uid, p_role, auth.uid());
  return jsonb_build_object('user_id', uid, 'role', p_role);
end $$;

-- ---------- Change role ----------
create or replace function public.admin_set_user_role(p_user uuid, p_role text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare why text; m admin_members;
begin
  if not admin_can('admins.manage') then raise exception 'Owners only' using errcode = '42501'; end if;
  if p_role not in ('owner', 'operations', 'safety', 'finance', 'support') then raise exception 'Unknown role'; end if;
  why := admin_users_reason(p_reason);
  if p_user = auth.uid() then raise exception 'You cannot change your own access. Ask another Owner.'; end if;
  select * into m from admin_members where user_id = p_user for update;
  if not found then raise exception 'Admin not found'; end if;
  if m.role = p_role then raise exception 'This admin already has that role'; end if;
  if m.role = 'owner' then perform admin_keep_an_owner(p_user); end if;
  perform set_config('app.admin_reason', why, true);
  update admin_members set role = p_role where user_id = p_user;
  return jsonb_build_object('user_id', p_user, 'role', p_role);
end $$;

-- ---------- Switch off / on ----------
create or replace function public.admin_set_user_active(p_user uuid, p_active boolean, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare why text; m admin_members; p profiles;
begin
  if not admin_can('admins.manage') then raise exception 'Owners only' using errcode = '42501'; end if;
  if p_active is null then raise exception 'Choose on or off'; end if;
  why := admin_users_reason(p_reason);
  if p_user = auth.uid() then raise exception 'You cannot change your own access. Ask another Owner.'; end if;
  select * into m from admin_members where user_id = p_user for update;
  if not found then raise exception 'Admin not found'; end if;
  select * into p from profiles where id = p_user;
  if p_active and m.active and p.role = 'admin' then raise exception 'This admin is already on'; end if;
  if not p_active and not m.active then raise exception 'This admin is already switched off'; end if;
  if not p_active and m.role = 'owner' then perform admin_keep_an_owner(p_user); end if;
  if p_active and p.blocked then raise exception 'This account is blocked. Unblock it first.'; end if;
  perform set_config('app.admin_reason', why, true);
  if p_active and p.role <> 'admin' then update profiles set role = 'admin' where id = p_user; end if;
  update admin_members set active = p_active where user_id = p_user;
  return jsonb_build_object('user_id', p_user, 'active', p_active);
end $$;

-- ---------- Audit log ----------
-- Filters (all optional): p_admin (an admin's user id), p_target (driver, ride, incident, profile, pricing_config,
-- admin_member, rides), p_action (start of the action, e.g. 'driver.' or 'ride.cancel'), p_from / p_to, p_search
-- (inside the reason or the target id). 50 per page, newest first. Rows about a person carry her name (target_name).
create or replace function public.admin_audit_rows(p_admin uuid, p_target text, p_action text, p_from timestamptz,
                                                   p_to timestamptz, p_search text)
returns setof admin_audit_log
language plpgsql stable security definer set search_path = public as $$
declare
  q text := nullif(trim(coalesce(p_search, '')), '');
  a text := nullif(trim(coalesce(p_action, '')), '');
  pat text;
begin
  if length(q) > 80 or length(a) > 60 then raise exception 'Search is too long'; end if;
  if p_from is not null and p_to is not null and p_to <= p_from then raise exception 'Choose a valid period'; end if;
  pat := '%' || replace(replace(replace(coalesce(q, ''), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return query
    select l.* from admin_audit_log l
    where (p_admin is null or l.admin_id = p_admin)
      and (p_target is null or l.target_type = p_target)
      and (a is null or l.action like replace(replace(replace(a, '\', '\\'), '%', '\%'), '_', '\_') || '%')
      and (p_from is null or l.at >= p_from) and (p_to is null or l.at < p_to)
      and (q is null or l.reason ilike pat or l.target_id ilike pat or l.action ilike pat);
end $$;

create or replace function public.admin_audit_list(p_admin uuid default null, p_target text default null, p_action text default null,
                                                   p_from timestamptz default null, p_to timestamptz default null,
                                                   p_search text default null, p_page int default 1)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  per int := 50;
  pg int := greatest(coalesce(p_page, 1), 1);
  total int;
  out_rows jsonb;
begin
  if not admin_can('audit.view') then raise exception 'Owners only' using errcode = '42501'; end if;
  select count(*) into total from admin_audit_rows(p_admin, p_target, p_action, p_from, p_to, p_search);
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', l.id, 'at', l.at, 'admin_id', l.admin_id, 'admin_name', coalesce(pr.full_name, case when l.admin_id is null then 'SQL editor' end),
      'admin_role', l.admin_role, 'action', l.action, 'target_type', l.target_type, 'target_id', l.target_id,
      'target_name', case when l.target_type in ('admin_member', 'profile', 'driver') then tp.full_name end,
      'reason', l.reason, 'changes', l.changes) order by l.at desc, l.id desc), '[]')
  into out_rows
  from (select * from admin_audit_rows(p_admin, p_target, p_action, p_from, p_to, p_search)
        order by at desc, id desc offset (pg - 1) * per limit per) l
  left join profiles pr on pr.id = l.admin_id
  left join profiles tp on l.target_type in ('admin_member', 'profile', 'driver')
                       and tp.id::text = l.target_id;
  return jsonb_build_object('rows', out_rows, 'total', total, 'page', pg, 'per_page', per,
    'admins', coalesce((select jsonb_agg(jsonb_build_object('id', m.user_id, 'name', p.full_name) order by p.full_name)
                        from admin_members m join profiles p on p.id = m.user_id), '[]'),
    'targets', coalesce((select jsonb_agg(t order by t) from (select distinct target_type as t from admin_audit_log) x), '[]'));
end $$;

-- Up to 5000 rows for a CSV download. The download itself is logged.
create or replace function public.admin_audit_export(p_admin uuid default null, p_target text default null, p_action text default null,
                                                     p_from timestamptz default null, p_to timestamptz default null,
                                                     p_search text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare out_rows jsonb; n int;
begin
  if not admin_can('audit.view') then raise exception 'Owners only' using errcode = '42501'; end if;
  select count(*), coalesce(jsonb_agg(x order by (x->>'id')::bigint desc), '[]') into n, out_rows from (
    select jsonb_build_object('id', l.id, 'at', l.at, 'admin_name', coalesce(pr.full_name, case when l.admin_id is null then 'SQL editor' end),
      'admin_role', l.admin_role, 'action', l.action, 'target_type', l.target_type, 'target_id', l.target_id,
      'reason', l.reason, 'changes', l.changes) as x
    from (select * from admin_audit_rows(p_admin, p_target, p_action, p_from, p_to, p_search) order by at desc, id desc limit 5000) l
    left join profiles pr on pr.id = l.admin_id) s;
  perform write_admin_audit('audit.export', 'admin_audit_log', null, jsonb_build_object(
    'rows', n, 'filters', jsonb_strip_nulls(jsonb_build_object('admin', p_admin, 'target', p_target, 'action', p_action,
                                                               'from', p_from, 'to', p_to, 'search', p_search))));
  return out_rows;
end $$;

-- ---------- Who may call what ----------
do $$ declare f text; r text; begin
  foreach f in array array['public.admin_users_reason(text)', 'public.admin_keep_an_owner(uuid)',
                           'public.admin_audit_rows(uuid, text, text, timestamptz, timestamptz, text)'] loop
    foreach r in array array['public', 'anon', 'authenticated'] loop
      if r = 'public' or exists (select 1 from pg_roles where rolname = r) then
        execute format('revoke execute on function %s from %s', f, r);
      end if;
    end loop;
  end loop;
  foreach f in array array['public.admin_users_list(text, text, int)', 'public.admin_add_user(text, text, text)',
                           'public.admin_set_user_role(uuid, text, text)', 'public.admin_set_user_active(uuid, boolean, text)',
                           'public.admin_audit_list(uuid, text, text, timestamptz, timestamptz, text, int)',
                           'public.admin_audit_export(uuid, text, text, timestamptz, timestamptz, text)'] loop
    foreach r in array array['public', 'anon'] loop
      if r = 'public' or exists (select 1 from pg_roles where rolname = r) then
        execute format('revoke execute on function %s from %s', f, r);
      end if;
    end loop;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then
      execute format('grant execute on function %s to authenticated', f);
    end if;
  end loop;
end $$;
