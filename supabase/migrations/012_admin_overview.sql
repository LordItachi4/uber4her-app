-- ============================================================================================
-- Task A2: read-only functions for the admin Overview page.
-- Run AFTER 011_admin_foundation.sql.
--
-- Each function first checks the caller's admin permission (admin_can(), which needs MFA) and
-- refuses everyone else. Figures a role may not see are left out of the answer, not just hidden
-- in the page. They return counts, sums and first names only: never phone numbers, ID numbers,
-- trusted contacts or ride notes.
--
-- Periods: the page sends [from, to) as timestamps. Days and hours are counted in Windhoek time.
-- Undo: supabase/rollback/012_admin_overview_down.sql
-- ============================================================================================

-- Headline figures for a period.
--   total/completed/cancelled: rides REQUESTED in the period and their status now.
--   trip_value / commission_owed: rides COMPLETED in the period (fares are paid between rider and
--   driver; the platform does not collect money yet, so commission is "owed", not revenue).
create or replace function public.admin_overview(p_from timestamptz, p_to timestamptz) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  if not admin_can('overview.view') then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '400 days' then
    raise exception 'Choose a period of up to 400 days';
  end if;

  select jsonb_build_object(
    'total_rides', count(*),
    'completed_rides', count(*) filter (where status = 'completed'),
    'cancelled_rides', count(*) filter (where status = 'cancelled'),
    'open_rides', count(*) filter (where status in ('requested', 'accepted', 'arrived', 'in_progress')))
  into r
  from rides where created_at >= p_from and created_at < p_to;

  r := r || jsonb_build_object(
    'active_rides', (select count(*) from rides where status in ('requested', 'accepted', 'arrived', 'in_progress')),
    'online_drivers', (select count(*) from drivers
                       where status = 'approved' and is_online and location_at > now() - interval '5 minutes'),
    'approved_drivers', (select count(*) from drivers where status = 'approved'));

  if admin_can('people.view') then
    r := r || jsonb_build_object(
      'registered_passengers', (select count(*) from profiles where role = 'rider'),
      'new_passengers', (select count(*) from profiles where role = 'rider' and created_at >= p_from and created_at < p_to),
      'pending_verifications', (select count(*) from drivers where status = 'pending'));
  end if;

  if admin_can('finance.view') then
    r := r || (select jsonb_build_object(
      'trip_value', coalesce(sum(fare), 0),
      'commission_owed', coalesce(sum(fare - coalesce(driver_earnings, fare)), 0),
      'paid_trips', count(*) filter (where paid),
      'unpaid_trips', count(*) filter (where not coalesce(paid, false)))
      from rides where status = 'completed' and completed_at >= p_from and completed_at < p_to);
  end if;

  if admin_can('safety.view') then
    r := r || jsonb_build_object(
      'open_sos', (select count(*) from incidents where kind = 'sos' and not resolved),
      'open_reports', (select count(*) from incidents where kind = 'report' and not resolved));
  end if;

  return r || jsonb_build_object('from', p_from, 'to', p_to, 'as_of', now());
end $$;

-- Rides per hour (periods up to 2 days) or per day, in Windhoek time, with every bucket present
-- (zeros included) so charts have no gaps. Money columns are null without finance.view.
create or replace function public.admin_ride_series(p_from timestamptz, p_to timestamptz)
returns table (bucket timestamptz, requested int, completed int, cancelled int, trip_value numeric, commission_owed numeric)
language plpgsql stable security definer set search_path = public as $$
declare
  unit text;
  money boolean := admin_can('finance.view');
begin
  if not admin_can('overview.view') then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '400 days' then
    raise exception 'Choose a period of up to 400 days';
  end if;
  unit := case when p_to - p_from <= interval '2 days' then 'hour' else 'day' end;
  return query
  with buckets as (
    select (g at time zone 'Africa/Windhoek') as b
    from generate_series(date_trunc(unit, p_from at time zone 'Africa/Windhoek'),
                         date_trunc(unit, (p_to - interval '1 microsecond') at time zone 'Africa/Windhoek'),
                         ('1 ' || unit)::interval) g
  ),
  req as (
    select date_trunc(unit, created_at at time zone 'Africa/Windhoek') at time zone 'Africa/Windhoek' as b,
           count(*)::int as n,
           count(*) filter (where status = 'completed')::int as done,
           count(*) filter (where status = 'cancelled')::int as cancel
    from rides where created_at >= p_from and created_at < p_to group by 1
  ),
  fin as (
    select date_trunc(unit, completed_at at time zone 'Africa/Windhoek') at time zone 'Africa/Windhoek' as b,
           sum(fare) as v, sum(fare - coalesce(driver_earnings, fare)) as c
    from rides where status = 'completed' and completed_at >= p_from and completed_at < p_to group by 1
  )
  select buckets.b, coalesce(req.n, 0), coalesce(req.done, 0), coalesce(req.cancel, 0),
         case when money then coalesce(fin.v, 0) end, case when money then coalesce(fin.c, 0) end
  from buckets left join req on req.b = buckets.b left join fin on fin.b = buckets.b
  order by 1;
end $$;

-- Latest events across the service, newest first. Each kind needs its own permission.
-- Text uses ride codes, areas and first names only.
create or replace function public.admin_recent_activity(p_limit int default 20)
returns table (at timestamptz, kind text, title text, detail text, ref_type text, ref_id text)
language plpgsql stable security definer set search_path = public as $$
declare n int := least(greatest(coalesce(p_limit, 20), 1), 100);
begin
  if not admin_can('overview.view') then raise exception 'Admins only' using errcode = '42501'; end if;
  return query
  select * from (
    select r.created_at, 'ride.requested'::text, format('Ride %s requested', r.code),
           concat_ws(' to ', coalesce(r.pickup_area, 'pickup'), coalesce(r.dropoff_area, 'drop-off')), 'ride'::text, r.id::text
    from rides r where admin_can('rides.view') order by r.created_at desc limit n
  ) a
  union all
  select * from (
    select r.completed_at, 'ride.completed', format('Ride %s completed', r.code),
           concat_ws(' to ', coalesce(r.pickup_area, 'pickup'), coalesce(r.dropoff_area, 'drop-off')), 'ride', r.id::text
    from rides r where admin_can('rides.view') and r.completed_at is not null order by r.completed_at desc limit n
  ) b
  union all
  select * from (
    select e.created_at, 'ride.cancelled', format('Ride %s cancelled', r.code),
           format('by %s', e.actor_role), 'ride', r.id::text
    from negotiation_events e join rides r on r.id = e.ride_id
    where admin_can('rides.view') and e.action = 'cancelled' order by e.created_at desc limit n
  ) c
  union all
  select * from (
    select v.created_at, 'driver.' || v.status,
           case v.status when 'pending' then format('%s is waiting for verification', coalesce(first_name(p.full_name), 'A driver'))
                         when 'approved' then format('%s was approved', coalesce(first_name(p.full_name), 'A driver'))
                         else format('%s was %s', coalesce(first_name(p.full_name), 'A driver'), v.status) end,
           null::text, 'driver', v.driver_id::text
    from driver_reviews v join profiles p on p.id = v.driver_id
    where admin_can('people.view') order by v.created_at desc limit n
  ) d
  union all
  select * from (
    select i.created_at, 'incident.' || i.kind,
           case i.kind when 'sos' then format('SOS from %s', coalesce(first_name(p.full_name), 'a user'))
                       else format('Report from %s', coalesce(first_name(p.full_name), 'a user')) end,
           case when i.resolved then 'Resolved' else 'Open' end, 'incident', i.id::text
    from incidents i join profiles p on p.id = i.reporter_id
    where admin_can('safety.view') order by i.created_at desc limit n
  ) e
  union all
  select * from (
    select l.at, 'admin.' || l.action, format('Admin action: %s', replace(l.action, '.', ' ')),
           coalesce(first_name(p.full_name), 'SQL editor'), l.target_type, l.target_id
    from admin_audit_log l left join profiles p on p.id = l.admin_id
    where admin_can('audit.view') order by l.at desc limit n
  ) f
  order by 1 desc
  limit n;
end $$;

-- Online drivers and active pickups for the live map. Exact positions, so the first read by each
-- admin in a 30-minute window is written to the audit log.
create or replace function public.admin_live_map() returns jsonb
language plpgsql volatile security definer set search_path = public as $$
begin
  if not admin_can('live.view') then raise exception 'Admins only' using errcode = '42501'; end if;
  if not exists (select 1 from admin_audit_log where admin_id = auth.uid() and action = 'live_map.view'
                 and at > now() - interval '30 minutes') then
    perform write_admin_audit('live_map.view', 'map', null, '{}');
  end if;
  return jsonb_build_object(
    'drivers', coalesce((select jsonb_agg(jsonb_build_object(
        'id', d.id, 'first_name', first_name(p.full_name), 'lat', d.lat, 'lng', d.lng, 'location_at', d.location_at,
        'on_trip', exists (select 1 from rides r where r.driver_id = d.id and r.status in ('accepted', 'arrived', 'in_progress'))))
      from drivers d join profiles p on p.id = d.id
      where d.status = 'approved' and d.is_online and d.lat is not null and d.location_at > now() - interval '10 minutes'), '[]'),
    'pickups', coalesce((select jsonb_agg(jsonb_build_object(
        'id', r.id, 'code', r.code, 'status', r.status, 'lat', r.pickup_lat, 'lng', r.pickup_lng))
      from rides r where r.status in ('requested', 'accepted', 'arrived') and r.pickup_lat is not null), '[]'),
    'as_of', now());
end $$;

-- ---------- Who may call what ----------
do $$ declare f text; r text; begin
  foreach f in array array['public.admin_overview(timestamptz, timestamptz)', 'public.admin_ride_series(timestamptz, timestamptz)',
                           'public.admin_recent_activity(int)', 'public.admin_live_map()'] loop
    foreach r in array array['public', 'anon'] loop
      if r = 'public' or exists (select 1 from pg_roles where rolname = r) then
        execute format('revoke execute on function %s from %s', f, r);
      end if;
    end loop;
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
