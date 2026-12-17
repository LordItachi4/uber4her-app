-- ============================================================================================
-- Task A7: the admin Live Operations page, and the end of admins reading raw rows.
-- Run AFTER 016_admin_passengers.sql.
--
-- * admin_live_board     one call for the live page: online drivers, requests waiting for a driver,
--                        rides under way (live.view). First names only, no phone numbers.
-- * admin_watch_list     what the Classic screen showed from raw rows: low-rated drivers (people.view),
--                        unpaid trips (finance.view) and the counts the pricing page needs.
-- * admin_mark_paid      now needs finance.mark_paid and returns only the ride id, not the whole row.
-- * admin_signals        one row per table with the time it last changed, and nothing else. Dashboard pages
--                        listen to it (realtime) to know when to refresh, instead of listening to the tables.
--                        Driver position updates do not touch it.
-- * The admin read rules on rides, profiles, drivers and ride_offers are removed: from the app, admins read
--   those tables only through the checked, masked admin_* functions. Riders and drivers keep their access.
--   The SQL editor still reads everything.
-- Undo: supabase/rollback/017_admin_live_down.sql
-- ============================================================================================

-- ---------- Change signals ----------
create table if not exists public.admin_signals (
  topic text primary key check (topic in ('rides', 'ride_offers', 'drivers', 'profiles', 'incidents')),
  changed_at timestamptz not null default now()
);
insert into public.admin_signals (topic) values ('rides'), ('ride_offers'), ('drivers'), ('profiles'), ('incidents')
  on conflict (topic) do nothing;
alter table public.admin_signals enable row level security;
drop policy if exists "admins read signals" on public.admin_signals;
create policy "admins read signals" on public.admin_signals for select using (is_admin());
revoke all on public.admin_signals from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on public.admin_signals from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on public.admin_signals from authenticated';
    execute 'grant select on public.admin_signals to authenticated';
  end if;
end $$;
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'admin_signals') then
    alter publication supabase_realtime add table public.admin_signals;
  end if;
end $$;

-- Once per statement, and at most once per transaction (changed_at = now() inside one transaction).
create or replace function public.admin_signal() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update admin_signals set changed_at = now() where topic = tg_table_name and changed_at <> now();
  return null;
end $$;

drop trigger if exists admin_signal on public.rides;
create trigger admin_signal after insert or update or delete on public.rides for each statement execute function public.admin_signal();
drop trigger if exists admin_signal on public.ride_offers;
create trigger admin_signal after insert or update or delete on public.ride_offers for each statement execute function public.admin_signal();
drop trigger if exists admin_signal on public.profiles;
create trigger admin_signal after insert or update or delete on public.profiles for each statement execute function public.admin_signal();
drop trigger if exists admin_signal on public.incidents;
create trigger admin_signal after insert or update or delete on public.incidents for each statement execute function public.admin_signal();
-- Drivers: going online or offline, approval and suspension. Not position updates (lat, lng, location_at),
-- which the live page picks up by refreshing every 15 seconds.
drop trigger if exists admin_signal on public.drivers;
create trigger admin_signal after insert or delete or update of status, is_online on public.drivers
  for each statement execute function public.admin_signal();

-- ---------- Admins no longer read raw rows from the app ----------
drop policy if exists "admin reads rides" on public.rides;
drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles for select using (id = auth.uid());
drop policy if exists "driver reads own" on public.drivers;
create policy "driver reads own" on public.drivers for select using (id = auth.uid());
drop policy if exists "driver sees own offers" on public.ride_offers;
create policy "driver sees own offers" on public.ride_offers for select using (driver_id = auth.uid());

-- ---------- Live board ----------
create or replace function public.admin_live_board() returns jsonb
language plpgsql volatile security definer set search_path = public as $$
begin
  if not admin_can('live.view') then raise exception 'Admins only' using errcode = '42501'; end if;
  -- Same entry as the Overview map, at most once every 30 minutes per admin.
  if not exists (select 1 from admin_audit_log where admin_id = auth.uid() and action = 'live_map.view'
                 and at > now() - interval '30 minutes') then
    perform write_admin_audit('live_map.view', 'map', null, '{}');
  end if;
  return jsonb_build_object(
    -- Online, approved drivers heard from in the last 10 minutes. "stale" after 2 minutes without a position.
    'drivers', coalesce((select jsonb_agg(x order by x->>'first_name', x->>'id') from (
        select jsonb_build_object(
          'id', d.id, 'first_name', first_name(p.full_name), 'lat', d.lat, 'lng', d.lng, 'location_at', d.location_at,
          'stale', d.location_at < now() - interval '2 minutes',
          'ride_id', a.id, 'ride_code', a.code, 'ride_status', a.status) as x
        from drivers d
        join profiles p on p.id = d.id
        left join lateral (select r.id, r.code, r.status from rides r
                           where r.driver_id = d.id and r.status in ('accepted', 'arrived', 'in_progress')
                           order by r.accepted_at desc nulls last limit 1) a on true
        where d.status = 'approved' and d.is_online and d.lat is not null
          and d.location_at > now() - interval '10 minutes') s), '[]'),
    -- Requests looking for a driver now (not ones booked for later), oldest first.
    'waiting', coalesce((select jsonb_agg(x order by x->>'created_at') from (
        select jsonb_build_object(
          'id', r.id, 'code', r.code, 'created_at', r.created_at, 'scheduled_at', r.scheduled_at,
          'pickup_area', r.pickup_area, 'pickup_street', r.pickup_street, 'dropoff_area', r.dropoff_area,
          'lat', r.pickup_lat, 'lng', r.pickup_lng, 'rider_name', first_name(rp.full_name),
          'offered_fare', r.offered_fare, 'payment_method', r.payment_method,
          'waiting_since', coalesce(greatest(r.created_at, r.scheduled_at), r.created_at),
          'offers', (select count(*) from ride_offers o where o.ride_id = r.id and o.status = 'pending')::int) as x
        from rides r
        join profiles rp on rp.id = r.rider_id
        where r.status = 'requested' and admin_ride_tab(r) = 'active') s), '[]'),
    -- Rides with a driver: on the way, arrived, on the trip. Pickup point only until the trip starts.
    'under_way', coalesce((select jsonb_agg(x order by x->>'since') from (
        select jsonb_build_object(
          'id', r.id, 'code', r.code, 'status', r.status,
          'pickup_area', r.pickup_area, 'dropoff_area', r.dropoff_area,
          'lat', case when r.status <> 'in_progress' then r.pickup_lat end,
          'lng', case when r.status <> 'in_progress' then r.pickup_lng end,
          'rider_name', first_name(rp.full_name), 'driver_id', r.driver_id, 'driver_name', first_name(dp.full_name),
          'since', case when r.status = 'in_progress' then coalesce(r.started_at, r.accepted_at, r.created_at)
                        else coalesce(r.accepted_at, r.created_at) end) as x
        from rides r
        join profiles rp on rp.id = r.rider_id
        left join profiles dp on dp.id = r.driver_id
        where r.status in ('accepted', 'arrived', 'in_progress')) s), '[]'),
    'as_of', now());
end $$;

-- ---------- What the Classic screen needs ----------
create or replace function public.admin_watch_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (admin_can('people.view') or admin_can('finance.view')) then raise exception 'Admins only' using errcode = '42501'; end if;
  return jsonb_build_object(
    'low_drivers', case when admin_can('people.view') then coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'full_name', p.full_name, 'rating_avg', p.rating_avg, 'rating_count', p.rating_count) order by p.rating_avg, p.id)
      from profiles p where p.role = 'driver' and coalesce(p.rating_count, 0) >= 3 and p.rating_avg < 3.5), '[]') end,
    'unpaid', case when admin_can('finance.view') then coalesce((select jsonb_agg(x order by x->>'completed_at' desc) from (
        select jsonb_build_object('id', r.id, 'code', r.code, 'fare', r.fare, 'completed_at', r.completed_at,
                                  'rider_name', first_name(rp.full_name), 'driver_name', first_name(dp.full_name)) as x
        from rides r
        join profiles rp on rp.id = r.rider_id
        left join profiles dp on dp.id = r.driver_id
        where r.status = 'completed' and not r.paid
        order by r.completed_at desc nulls last limit 50) s), '[]') end,
    'open_requests', (select count(*) from rides where status = 'requested')::int,
    'online_drivers', (select count(*) from drivers where status = 'approved' and is_online)::int);
end $$;

-- ---------- Mark a trip paid: Finance and Owner only, and no whole ride row back ----------
drop function if exists public.admin_mark_paid(uuid);
create function public.admin_mark_paid(ride uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare rid uuid;
begin
  if not admin_can('finance.mark_paid') then raise exception 'Your role cannot do this' using errcode = '42501'; end if;
  update rides set paid = true, paid_at = now() where id = ride and status = 'completed' and not paid returning id into rid;
  if rid is null then raise exception 'Trip not found, not finished, or already marked paid'; end if;
  return jsonb_build_object('id', rid, 'paid', true);
end $$;

-- ---------- Who may call what ----------
revoke all on function public.admin_signal() from public;
do $$ declare f text; r text; begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on function public.admin_signal() from %s', r);
    end if;
  end loop;
  foreach f in array array['public.admin_live_board()', 'public.admin_watch_list()', 'public.admin_mark_paid(uuid)'] loop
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
