-- 024_driver_online.sql — Task D3: going online, going offline and location, checked on the server.
--
--   driver_go_online(lat, lng, accuracy)       every eligibility check at once, plus a real position in Namibia
--   driver_go_offline()                        offline and her position wiped; refused while a ride is under way
--   driver_update_location(lat, lng, accuracy) only while online or on a ride; one save per 5 s; Namibia only;
--                                              no jumps faster than 200 km/h
--   driver_online_today()                      her minutes online today (Windhoek time)
--   driver_online_sessions                     one row per online period, written by a trigger, read by functions only
--
-- The phone can no longer set itself online or write its own position. Going offline directly stays allowed,
-- so phones that have not updated can still go offline; whichever way she goes offline, her position is wiped.
-- Run after 023. Undo: supabase/rollback/024_driver_online_down.sql.

-- ---------- Columns ----------
alter table public.drivers add column if not exists location_accuracy numeric
  check (location_accuracy is null or location_accuracy >= 0);
alter table public.drivers add column if not exists went_online_at timestamptz;

-- ---------- Online sessions ----------
create table if not exists public.driver_online_sessions (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null references public.drivers on delete cascade,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  end_reason text check (end_reason in ('driver', 'review', 'paused', 'not_eligible', 'team')),
  check ((ended_at is null) = (end_reason is null))
);
create index if not exists driver_online_sessions_driver_idx on public.driver_online_sessions (driver_id, started_at desc);
create unique index if not exists driver_online_sessions_open_idx on public.driver_online_sessions (driver_id) where ended_at is null;
alter table public.driver_online_sessions enable row level security;
-- No rules: read only through the functions below.
revoke all on public.driver_online_sessions from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on public.driver_online_sessions from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'revoke all on public.driver_online_sessions from authenticated'; end if;
end $$;

-- ---------- Namibia ----------
-- A box around the country's borders (about -28.97 to -16.96 latitude, 11.72 to 25.26 longitude) with a small margin.
create or replace function public.in_namibia(p_lat double precision, p_lng double precision) returns boolean
language sql immutable set search_path = public as $$
  select p_lat is not null and p_lng is not null and p_lat between -29.1 and -16.8 and p_lng between 11.6 and 25.4;
$$;

-- Straight-line distance in km (no road factor, unlike approx_km).
create or replace function public.straight_km(lat1 double precision, lng1 double precision,
                                              lat2 double precision, lng2 double precision) returns double precision
language sql immutable set search_path = public as $$
  select 2 * 6371 * asin(sqrt(power(sin(radians(lat2 - lat1) / 2), 2)
         + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)));
$$;

create or replace function public.driver_on_ride(p_driver uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from rides where driver_id = p_driver and status in ('accepted', 'arrived', 'in_progress'));
$$;

-- ---------- Guard: online state and position change only through the functions ----------
-- SECURITY INVOKER on purpose: called from the app, current_user is 'authenticated'; called from inside the
-- functions below (security definer, owned by postgres), current_user is the owner. Admin functions are owners too.
create or replace function public.guard_driver_online() returns trigger
language plpgsql security invoker set search_path = public as $$
declare from_app boolean := current_user in ('authenticated', 'anon');
begin
  if from_app then
    if tg_op = 'INSERT' then
      new.is_online := false; new.lat := null; new.lng := null; new.location_at := null;
      new.location_accuracy := null; new.went_online_at := null;
      return new;
    end if;
    if new.is_online and not old.is_online then
      raise exception 'Please update the app to go online';
    end if;
    -- Position fields change only through the functions (going offline wipes them below).
    if (new.lat, new.lng, new.location_at, new.location_accuracy, new.went_online_at)
       is distinct from (old.lat, old.lng, old.location_at, old.location_accuracy, old.went_online_at)
       and not (old.is_online and not new.is_online) then
      raise exception 'Please update the app to share your location';
    end if;
  end if;
  if tg_op = 'UPDATE' and old.is_online and not new.is_online then
    new.went_online_at := null;
    -- Her position is kept only while a ride still needs it (rider's map, share links).
    -- Inline, not driver_on_ride(): this trigger runs as the app's role, which cannot call internal helpers.
    -- From the app new.id is always her own id, and she can read her own rides.
    if not exists (select 1 from rides where driver_id = new.id and status in ('accepted', 'arrived', 'in_progress')) then
      new.lat := null; new.lng := null; new.location_at := null; new.location_accuracy := null;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists zz_driver_online_guard on public.drivers;
create trigger zz_driver_online_guard before insert or update on public.drivers
  for each row execute function public.guard_driver_online();

-- ---------- Sessions: every route online or offline is recorded ----------
create or replace function public.log_driver_online() returns trigger
language plpgsql security definer set search_path = public as $$
declare why text := nullif(current_setting('app.offline_reason', true), '');
begin
  if new.is_online and not old.is_online then
    update driver_online_sessions set ended_at = now(), end_reason = 'team' where driver_id = new.id and ended_at is null;
    insert into driver_online_sessions (driver_id, started_at) values (new.id, coalesce(new.went_online_at, now()));
  elsif old.is_online and not new.is_online then
    if why is null then
      why := case
        when new.status = 'suspended' then 'paused'
        when new.status = 'pending' then 'review'
        when auth.uid() = new.id then 'driver'
        else 'team' end;
    end if;
    update driver_online_sessions set ended_at = now(), end_reason = why where driver_id = new.id and ended_at is null;
  end if;
  return null;
end $$;

drop trigger if exists driver_online_log on public.drivers;
-- Not "update of is_online": other triggers (a changed document, a suspension) also turn it off.
create trigger driver_online_log after update on public.drivers
  for each row when (old.is_online is distinct from new.is_online) execute function public.log_driver_online();

-- ---------- Going online ----------
-- Returns {online: true} or {online: false, failed: [{check, message}, ...]} with EVERY failed check.
create or replace function public.driver_go_online(p_lat double precision, p_lng double precision, p_accuracy numeric default null)
returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare me uuid := auth.uid(); d drivers; p profiles; failed jsonb := '[]'; docs text[] := '{}';
  fmt constant text := 'FMDD Mon YYYY';
begin
  if me is null then raise exception 'Please sign in again'; end if;
  select * into d from drivers where id = me for update;
  select * into p from profiles where id = me;
  if d.id is null then
    return jsonb_build_object('online', false, 'failed', jsonb_build_array(
      jsonb_build_object('check', 'approved', 'message', 'Apply to drive first')));
  end if;
  if d.status <> 'approved' then
    failed := failed || jsonb_build_object('check', 'approved', 'message',
      case d.status when 'pending' then 'Your account is waiting for the team to check it' else 'Your account is paused. Contact the team.' end);
  end if;
  if p.blocked then
    failed := failed || jsonb_build_object('check', 'account', 'message', 'Your account is blocked. Contact the team.');
  end if;
  if d.permit_expiry < current_date then docs := docs || ('taxi permit expired ' || to_char(d.permit_expiry, fmt)); end if;
  if d.prdp_expiry < current_date then docs := docs || ('PrDP expired ' || to_char(d.prdp_expiry, fmt)); end if;
  if d.roadworthy_expiry < current_date then docs := docs || ('roadworthy expired ' || to_char(d.roadworthy_expiry, fmt)); end if;
  if d.insurance_expiry < current_date then docs := docs || ('insurance expired ' || to_char(d.insurance_expiry, fmt)); end if;
  if d.licence_expiry is null or d.licence_expiry < current_date then
    docs := docs || coalesce('driving licence expired ' || to_char(d.licence_expiry, fmt), 'driving licence date missing');
  end if;
  if cardinality(docs) > 0 then
    failed := failed || jsonb_build_object('check', 'documents', 'message', initcap(left(array_to_string(docs, ', '), 1)) || substr(array_to_string(docs, ', '), 2));
  end if;
  if p_lat is null or p_lng is null then
    failed := failed || jsonb_build_object('check', 'location', 'message', 'Your phone did not share a location');
  elsif not in_namibia(p_lat, p_lng) then
    failed := failed || jsonb_build_object('check', 'location', 'message', 'Your location is outside Namibia');
  elsif p_accuracy is not null and p_accuracy > 200 then
    failed := failed || jsonb_build_object('check', 'location', 'message',
      format('Your location is only accurate to %s m. Move to an open place and try again.', round(p_accuracy)));
  end if;

  if jsonb_array_length(failed) > 0 then
    return jsonb_build_object('online', false, 'failed', failed);
  end if;
  update drivers set is_online = true, went_online_at = case when is_online then went_online_at else now() end,
                     lat = p_lat, lng = p_lng, location_at = now(), location_accuracy = p_accuracy
  where id = me;
  return jsonb_build_object('online', true);
end $$;

-- ---------- Going offline ----------
create or replace function public.driver_go_offline() returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Please sign in again'; end if;
  if driver_on_ride(me) then
    raise exception 'Finish or cancel your current ride before going offline';
  end if;
  perform set_config('app.offline_reason', 'driver', true);
  -- The guard wipes her position when she goes offline.
  update drivers set is_online = false, lat = null, lng = null, location_at = null, location_accuracy = null
  where id = me;
  perform set_config('app.offline_reason', '', true);
  return jsonb_build_object('online', false);
end $$;

-- ---------- Location updates ----------
-- Returns {saved: true} or {saved: false, reason}. reason 'too_soon' is normal (the phone sends more often).
-- reason 'not_eligible' means the server took her offline (a document expired or the account was paused or blocked).
create or replace function public.driver_update_location(p_lat double precision, p_lng double precision, p_accuracy numeric default null)
returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare me uuid := auth.uid(); d drivers; on_ride boolean; hours double precision; km double precision;
begin
  if me is null then raise exception 'Please sign in again'; end if;
  select * into d from drivers where id = me for update;
  if d.id is null then raise exception 'Driver not found'; end if;
  on_ride := driver_on_ride(me);
  if not d.is_online and not on_ride then
    raise exception 'You are offline. Go online to share your location.';
  end if;
  if d.is_online and not on_ride and not driver_is_eligible(me) then
    perform set_config('app.offline_reason', 'not_eligible', true);
    update drivers set is_online = false where id = me;
    perform set_config('app.offline_reason', '', true);
    return jsonb_build_object('saved', false, 'reason', 'not_eligible', 'online', false);
  end if;
  if not in_namibia(p_lat, p_lng) then raise exception 'This location is outside Namibia'; end if;
  if p_accuracy is not null and p_accuracy < 0 then raise exception 'Invalid accuracy'; end if;
  if d.location_at is not null and d.location_at > now() - interval '5 seconds' then
    return jsonb_build_object('saved', false, 'reason', 'too_soon');
  end if;
  -- Speed check: 200 km/h for the time since the last saved position, plus 0.5 km for GPS wobble.
  if d.lat is not null and d.location_at is not null then
    hours := extract(epoch from now() - d.location_at) / 3600.0;
    km := straight_km(d.lat, d.lng, p_lat, p_lng);
    if km > 200 * hours + 0.5 then
      return jsonb_build_object('saved', false, 'reason', 'jump');
    end if;
  end if;
  update drivers set lat = p_lat, lng = p_lng, location_at = now(), location_accuracy = p_accuracy where id = me;
  return jsonb_build_object('saved', true);
end $$;

-- ---------- Time online today ----------
create or replace function public.driver_online_today() returns integer
language sql stable security definer set search_path = public as $$
  with bounds as (
    select (date_trunc('day', now() at time zone 'Africa/Windhoek')) at time zone 'Africa/Windhoek' as day_start
  )
  select coalesce(round(sum(extract(epoch from least(coalesce(s.ended_at, now()), now()) - greatest(s.started_at, b.day_start)) / 60))::integer, 0)
  from driver_online_sessions s, bounds b
  where s.driver_id = auth.uid() and coalesce(s.ended_at, now()) > b.day_start;
$$;

-- ---------- Who may call what ----------
do $$ declare f text; r text; begin
  -- Internal helpers and triggers: nobody calls them through the API.
  foreach f in array array['public.guard_driver_online()', 'public.log_driver_online()', 'public.driver_on_ride(uuid)',
                           'public.in_namibia(double precision, double precision)',
                           'public.straight_km(double precision, double precision, double precision, double precision)'] loop
    foreach r in array array['public', 'anon', 'authenticated'] loop
      if r = 'public' or exists (select 1 from pg_roles where rolname = r) then
        execute format('revoke execute on function %s from %s', f, r);
      end if;
    end loop;
  end loop;
  -- Signed-in drivers only.
  foreach f in array array['public.driver_go_online(double precision, double precision, numeric)',
                           'public.driver_go_offline()',
                           'public.driver_update_location(double precision, double precision, numeric)',
                           'public.driver_online_today()'] loop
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

-- Drivers who are online right now get an open session, so their time today counts from the deploy.
insert into public.driver_online_sessions (driver_id, started_at)
select d.id, coalesce(d.location_at, now()) from public.drivers d
where d.is_online and not exists (select 1 from public.driver_online_sessions s where s.driver_id = d.id and s.ended_at is null);
