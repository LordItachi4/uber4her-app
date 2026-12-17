-- ============================================================================================
-- Task A6: the admin Passengers page.
-- Run AFTER 015_admin_rides.sql.
--
-- * account_actions                 append-only block / unblock history (no API access; read through the functions).
-- * admin_passengers_list           tabs, search by name or phone, pages (people.view). Phones masked.
-- * admin_passenger_detail          one rider: trips, ratings drivers gave her, reports (safety.view), history.
-- * admin_set_blocked               block or unblock a rider with a reason (users.block). Logged.
-- * admin_reveal_passenger_phone    her full phone number with a reason (reveal.contact). Logged every time.
-- * Admins can no longer update profiles directly from the app ("edit own profile" is own profile only).
--   The SQL editor still can.
-- Undo: supabase/rollback/016_admin_passengers_down.sql
-- ============================================================================================

-- ---------- Block history ----------
create table if not exists public.account_actions (
  id bigserial primary key,
  user_id uuid not null references public.profiles on delete cascade,
  action text not null check (action in ('block', 'unblock')),
  reason text not null check (length(reason) between 10 and 300),
  admin_id uuid references public.profiles on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists account_actions_user_idx on public.account_actions (user_id, created_at);
alter table public.account_actions enable row level security;
-- No policies and no grants: only the security-definer functions below read or write it.
revoke all on public.account_actions from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on public.account_actions from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on public.account_actions from authenticated';
    execute 'revoke all on sequence public.account_actions_id_seq from authenticated';
  end if;
end $$;

create or replace function public.account_actions_append_only() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then return old; end if; -- removed together with the account
  raise exception 'Account history cannot be changed or deleted';
end $$;
drop trigger if exists account_actions_append_only on public.account_actions;
create trigger account_actions_append_only before update or delete on public.account_actions
  for each row execute function public.account_actions_append_only();

-- ---------- Admins edit profiles only through the logged functions ----------
drop policy if exists "edit own profile" on public.profiles;
create policy "edit own profile" on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());

-- ---------- List ----------
-- p_tab: all | new (joined in the last 7 days) | low (below 3.5 from at least 3 ratings) | blocked.
-- Search: a name, or a phone number of at least 8 digits matched against the end of her number
-- (so nobody can find a number by guessing a few digits at a time).
create or replace function public.admin_passengers_list(p_tab text default 'all', p_search text default null, p_page int default 1)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  per int := 25;
  pg int := greatest(coalesce(p_page, 1), 1);
  q text := nullif(trim(coalesce(p_search, '')), '');
  digits text;
  pat text;
  total int;
  out_rows jsonb;
  counts jsonb;
begin
  if not admin_can('people.view') then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_tab not in ('all', 'new', 'low', 'blocked') then raise exception 'Unknown tab'; end if;
  if length(q) > 80 then raise exception 'Search is too long'; end if;
  -- A local number (081 234 5678) is matched without its leading 0, so it also finds +264 81 234 5678.
  digits := case when q ~ '^[0-9 +()-]+$' then regexp_replace(regexp_replace(q, '[^0-9]', '', 'g'), '^0+', '') end;
  if digits is not null and length(digits) < 8 then raise exception 'Type at least 8 digits of the phone number'; end if;
  pat := '%' || replace(replace(replace(coalesce(q, ''), '\', '\\'), '%', '\%'), '_', '\_') || '%';

  with f as (
    select p.*,
           (p.created_at > now() - interval '7 days') as is_new,
           (coalesce(p.rating_count, 0) >= 3 and p.rating_avg < 3.5) as is_low
    from profiles p
    where p.role = 'rider'
      and (q is null
           or (digits is null and p.full_name ilike pat)
           or (digits is not null and right(regexp_replace(coalesce(p.phone, ''), '[^0-9]', '', 'g'), length(digits)) = digits))
  ),
  page as (
    select f.*, count(*) over () as n, row_number() over (order by f.created_at desc, f.id) as ord
    from f
    where p_tab = 'all' or (p_tab = 'new' and is_new) or (p_tab = 'low' and is_low) or (p_tab = 'blocked' and blocked)
  )
  select coalesce(max(n), 0)::int,
         coalesce(jsonb_agg(jsonb_build_object(
             'id', id, 'full_name', full_name, 'phone_masked', mask_phone(phone), 'created_at', created_at,
             'blocked', blocked, 'rating_avg', rating_avg, 'rating_count', rating_count,
             'trips_completed', (select count(*) from rides r where r.rider_id = page.id and r.status = 'completed'))
             order by ord) filter (where ord > (pg - 1) * per and ord <= pg * per), '[]')
  into total, out_rows
  from page;

  select jsonb_build_object('all', count(*), 'new', count(*) filter (where is_new),
                            'low', count(*) filter (where is_low), 'blocked', count(*) filter (where blocked))
  into counts
  from (select p.blocked, (p.created_at > now() - interval '7 days') as is_new,
               (coalesce(p.rating_count, 0) >= 3 and p.rating_avg < 3.5) as is_low
        from profiles p
        where p.role = 'rider'
          and (q is null
               or (digits is null and p.full_name ilike pat)
               or (digits is not null and right(regexp_replace(coalesce(p.phone, ''), '[^0-9]', '', 'g'), length(digits)) = digits))) c;

  return jsonb_build_object('rows', out_rows, 'total', total, 'page', pg, 'per_page', per, 'counts', counts);
end $$;

-- ---------- One rider ----------
create or replace function public.admin_passenger_detail(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare p profiles; cur rides;
begin
  if not admin_can('people.view') then raise exception 'Admins only' using errcode = '42501'; end if;
  select * into p from profiles where id = p_user and role = 'rider';
  if not found then raise exception 'Passenger not found'; end if;
  select * into cur from rides where rider_id = p.id and status in ('requested', 'accepted', 'arrived', 'in_progress')
    order by created_at desc limit 1;
  return jsonb_build_object(
    'id', p.id, 'full_name', p.full_name, 'phone_masked', mask_phone(p.phone), 'created_at', p.created_at,
    'blocked', p.blocked, 'rating_avg', p.rating_avg, 'rating_count', p.rating_count,
    'trips_completed', (select count(*) from rides where rider_id = p.id and status = 'completed'),
    'trips_cancelled_by_her', (select count(*) from rides where rider_id = p.id and status = 'cancelled' and cancelled_by = 'rider'),
    'current_ride', case when cur.id is null then null
                         else jsonb_build_object('id', cur.id, 'code', cur.code, 'status', cur.status) end,
    'rides', coalesce((select jsonb_agg(x order by x.created_at desc) from (
        select r.id, r.code, r.status, r.created_at, coalesce(r.pickup_area, 'Pickup') as pickup_area,
               coalesce(r.dropoff_area, 'Drop-off') as dropoff_area, coalesce(r.fare, r.offered_fare) as fare,
               r.fare is not null as agreed, first_name(d.full_name) as driver_name, r.cancelled_by
        from rides r left join profiles d on d.id = r.driver_id
        where r.rider_id = p.id order by r.created_at desc limit 20) x), '[]'),
    'ratings', coalesce((select jsonb_agg(jsonb_build_object(
        'stars', g.stars, 'comment', g.comment, 'at', g.created_at, 'driver_name', first_name(d.full_name),
        'ride_id', g.ride_id, 'ride_code', r.code) order by g.created_at desc)
      from ratings g join rides r on r.id = g.ride_id left join profiles d on d.id = g.rater_id
      where g.ratee_id = p.id), '[]'),
    'incidents', case when admin_can('safety.view') then coalesce((select jsonb_agg(jsonb_build_object(
        'id', i.id, 'kind', i.kind, 'status', i.status, 'created_at', i.created_at, 'by_her', i.reporter_id = p.id,
        'ride_code', r.code) order by i.created_at desc)
      from incidents i left join rides r on r.id = i.ride_id
      where i.reporter_id = p.id or r.rider_id = p.id), '[]') else null end,
    'history', coalesce((select jsonb_agg(jsonb_build_object(
        'action', a.action, 'reason', a.reason, 'at', a.created_at, 'by', coalesce(first_name(ad.full_name), 'Admin'))
        order by a.created_at desc, a.id desc)
      from account_actions a left join profiles ad on ad.id = a.admin_id where a.user_id = p.id), '[]'));
end $$;

-- ---------- Block / unblock ----------
-- Riders only. Blocking is refused while she has a ride under way; a request still looking for a driver is
-- cancelled by the block (the rider and any driver get the "our team cancelled" notification from 015).
create or replace function public.admin_set_blocked(p_user uuid, p_blocked boolean, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p profiles; why text := trim(coalesce(p_reason, '')); n int := 0;
begin
  if not admin_can('users.block') then raise exception 'Your role cannot do this' using errcode = '42501'; end if;
  if p_blocked is null then raise exception 'Choose block or unblock'; end if;
  if length(why) < 10 then raise exception 'Write a reason of at least 10 characters'; end if;
  if length(why) > 300 then raise exception 'Keep the reason under 300 characters'; end if;
  select * into p from profiles where id = p_user for update;
  if not found then raise exception 'Passenger not found'; end if;
  if p.role <> 'rider' then raise exception 'Only passenger accounts can be blocked here'; end if;
  if p.blocked = p_blocked then
    raise exception '% is already %', coalesce(first_name(p.full_name), 'She'), case when p_blocked then 'blocked' else 'active' end;
  end if;
  if p_blocked and exists (select 1 from rides where rider_id = p.id and status in ('accepted', 'arrived', 'in_progress')) then
    raise exception 'She has a ride under way. Wait until it ends, or cancel it on the ride page first';
  end if;

  perform set_config('app.admin_reason', why, true);
  if p_blocked then
    update rides set status = 'cancelled', cancelled_by = 'admin', cancel_reason = why
      where rider_id = p.id and status = 'requested';
    get diagnostics n = row_count;
  end if;
  update profiles set blocked = p_blocked where id = p.id;
  insert into account_actions (user_id, action, reason, admin_id)
    values (p.id, case when p_blocked then 'block' else 'unblock' end, why, auth.uid());
  perform set_config('app.admin_reason', '', true);
  return jsonb_build_object('id', p.id, 'blocked', p_blocked, 'cancelled_requests', n);
end $$;

-- ---------- Reveal ----------
create or replace function public.admin_reveal_passenger_phone(p_user uuid, p_reason text) returns text
language plpgsql security definer set search_path = public as $$
declare v text; why text := trim(coalesce(p_reason, ''));
begin
  if not (admin_can('people.view') and admin_can('reveal.contact')) then
    raise exception 'Your role cannot see this' using errcode = '42501';
  end if;
  if length(why) < 10 then raise exception 'Write a reason of at least 10 characters'; end if;
  if length(why) > 500 then raise exception 'Keep the reason under 500 characters'; end if;
  select phone into v from profiles where id = p_user and role = 'rider';
  if not found then raise exception 'Passenger not found'; end if;
  perform set_config('app.admin_reason', why, true);
  perform write_admin_audit('profile.reveal_phone', 'profile', p_user::text, '{}');
  perform set_config('app.admin_reason', '', true);
  return v;
end $$;

-- ---------- Who may call what ----------
do $$ declare f text; r text; begin
  foreach f in array array['public.account_actions_append_only()'] loop
    foreach r in array array['public', 'anon', 'authenticated'] loop
      if r = 'public' or exists (select 1 from pg_roles where rolname = r) then
        execute format('revoke execute on function %s from %s', f, r);
      end if;
    end loop;
  end loop;
  foreach f in array array['public.admin_passengers_list(text, text, int)', 'public.admin_passenger_detail(uuid)',
                           'public.admin_set_blocked(uuid, boolean, text)', 'public.admin_reveal_passenger_phone(uuid, text)'] loop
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
