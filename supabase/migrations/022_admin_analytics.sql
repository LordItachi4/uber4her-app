-- ============================================================================================
-- Task A12: the admin Analytics & Reports page.
-- Run AFTER 021_admin_notifications.sql.
--
-- Totals and counts only: no names, phone numbers, addresses, pins or ride IDs ever leave these functions.
-- A place or route with fewer than 3 trips is merged into "Other", so one woman's regular trip can't be picked out.
--
-- * admin_analytics_demand   when and where women ride: weekday x hour grid, pickup and drop-off areas, routes.
-- * admin_analytics_service  request funnel, cancellations by who and when, waiting times, trend.
-- * admin_analytics_pricing  agreed fare vs recommended, offers and counter-offers. Money only with finance.view.
-- * admin_analytics_people   new riders and drivers, active drivers, repeat riders, ratings. Incidents only with
--                            safety.view.
-- * admin_analytics_export   one section for a CSV download. Every download is written to the audit log.
-- All need analytics.view (every admin role). Periods are [from, to) on rides.created_at ("trips requested in
-- the period"), at most 400 days. Days and hours are counted in Windhoek time.
-- Undo: supabase/rollback/022_admin_analytics_down.sql
-- ============================================================================================

-- Period queries filter rides on created_at.
create index if not exists rides_created_at_idx on public.rides (created_at);

-- ---------- Shared checks ----------
-- Internal: refuses a missing, reversed, too long or future period.
create or replace function public.admin_analytics_period(p_from timestamptz, p_to timestamptz) returns void
language plpgsql stable set search_path = public as $$
begin
  if p_from is null or p_to is null then raise exception 'Choose a period'; end if;
  if p_to <= p_from then raise exception 'The end of the period is before the start'; end if;
  if p_to - p_from > interval '400 days' then raise exception 'Choose at most 400 days'; end if;
  if p_from > now() then raise exception 'The period starts in the future'; end if;
end $$;

-- Internal: a place name for grouping. Empty or missing areas are counted as "Area not known".
create or replace function public.admin_analytics_area(a text) returns text
language sql immutable set search_path = public as $$
  select coalesce(nullif(trim(a), ''), 'Area not known')
$$;

-- Internal: the 10 busiest pickup areas, drop-off areas or routes. Anything with fewer than 3 requests, and
-- everything past the top 10, is added up as "Other".
create or replace function public.admin_analytics_places(p_from timestamptz, p_to timestamptz, p_kind text)
returns jsonb
language sql stable set search_path = public as $$
  with g as (
    select case p_kind
             when 'pickup' then admin_analytics_area(pickup_area)
             when 'dropoff' then admin_analytics_area(dropoff_area)
             else admin_analytics_area(pickup_area) || ' → ' || admin_analytics_area(dropoff_area) end as name,
           count(*) as n, count(*) filter (where status = 'completed') as c
    from rides
    where created_at >= p_from and created_at < p_to
    group by 1
  ),
  r as (select g.*, row_number() over (order by n desc, name) as rk from g),
  f as (
    select case when n >= 3 and rk <= 10 then name else 'Other' end as name, sum(n)::int as n, sum(c)::int as c,
           bool_or(not (n >= 3 and rk <= 10)) as other
    from r group by 1
  )
  select coalesce(jsonb_agg(jsonb_build_object('name', name, 'requests', n, 'completed', c, 'other', other)
                            order by other, n desc, name), '[]')
  from f
$$;

-- Internal: median and 90th percentile (in minutes) of a list of waits, with how many trips they come from.
create or replace function public.admin_analytics_minutes(v double precision[]) returns jsonb
language sql immutable set search_path = public as $$
  select jsonb_build_object(
    'trips', count(x),
    'median', round((percentile_cont(0.5) within group (order by x))::numeric, 1),
    'p90', round((percentile_cont(0.9) within group (order by x))::numeric, 1))
  from unnest(v) as x
  where x is not null and x >= 0
$$;

-- ---------- Demand ----------
create or replace function public.admin_analytics_demand(p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare totals jsonb; grid jsonb;
begin
  if not admin_can('analytics.view') then raise exception 'Admins only' using errcode = '42501'; end if;
  perform admin_analytics_period(p_from, p_to);

  select jsonb_build_object(
    'requests', count(*),
    'completed', count(*) filter (where status = 'completed'),
    'cancelled', count(*) filter (where status = 'cancelled'),
    'scheduled', count(*) filter (where scheduled_at is not null))
    into totals
  from rides where created_at >= p_from and created_at < p_to;

  -- Monday = 1 ... Sunday = 7; hour 0-23, Windhoek time. Only cells with at least one request.
  select coalesce(jsonb_agg(jsonb_build_object('day', d, 'hour', h, 'requests', n, 'completed', c) order by d, h), '[]')
    into grid
  from (
    select extract(isodow from created_at at time zone 'Africa/Windhoek')::int as d,
           extract(hour from created_at at time zone 'Africa/Windhoek')::int as h,
           count(*) as n, count(*) filter (where status = 'completed') as c
    from rides where created_at >= p_from and created_at < p_to
    group by 1, 2
  ) x;

  return jsonb_build_object(
    'totals', totals,
    'grid', grid,
    'pickup_areas', admin_analytics_places(p_from, p_to, 'pickup'),
    'dropoff_areas', admin_analytics_places(p_from, p_to, 'dropoff'),
    'routes', admin_analytics_places(p_from, p_to, 'route'),
    'as_of', now());
end $$;

-- ---------- Service ----------
create or replace function public.admin_analytics_service(p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  funnel jsonb; cancels jsonb; waits jsonb; trend jsonb;
  unit text := case when p_to - p_from <= interval '62 days' then 'day' else 'week' end;
begin
  if not admin_can('analytics.view') then raise exception 'Admins only' using errcode = '42501'; end if;
  perform admin_analytics_period(p_from, p_to);

  with b as (
    select r.*, (select min(o.created_at) from ride_offers o where o.ride_id = r.id) as first_offer
    from rides r where r.created_at >= p_from and r.created_at < p_to
  )
  select
    jsonb_build_object(
      'requested', count(*),
      'got_offer', count(*) filter (where first_offer is not null),
      'driver_chosen', count(*) filter (where accepted_at is not null),
      'completed', count(*) filter (where status = 'completed'),
      'still_open', count(*) filter (where status not in ('completed', 'cancelled'))),
    -- Waiting times leave out booked-ahead trips, which wait on purpose.
    jsonb_build_object(
      'to_first_offer', admin_analytics_minutes(array_agg(extract(epoch from first_offer - created_at) / 60)
                                                 filter (where scheduled_at is null)),
      'to_driver_chosen', admin_analytics_minutes(array_agg(extract(epoch from accepted_at - created_at) / 60)
                                                   filter (where scheduled_at is null)),
      'pickup', admin_analytics_minutes(array_agg(extract(epoch from started_at - accepted_at) / 60)
                                         filter (where scheduled_at is null)),
      'trip', admin_analytics_minutes(array_agg(extract(epoch from completed_at - started_at) / 60)))
    into funnel, waits
  from b;

  select coalesce(jsonb_agg(jsonb_build_object('by', who, 'stage', stage, 'trips', n) order by who, stage), '[]')
    into cancels
  from (
    select coalesce(cancelled_by, 'system') as who,
           case when accepted_at is null then 'before_driver'
                when started_at is null then 'before_pickup'
                else 'during_trip' end as stage,
           count(*) as n
    from rides
    where created_at >= p_from and created_at < p_to and status = 'cancelled'
    group by 1, 2
  ) x;

  -- Requests and completed trips per day (periods up to 62 days) or per week (Monday), every bucket present.
  with buckets as (
    select (g at time zone 'Africa/Windhoek') as b
    from generate_series(date_trunc(unit, p_from at time zone 'Africa/Windhoek'),
                         date_trunc(unit, (p_to - interval '1 microsecond') at time zone 'Africa/Windhoek'),
                         ('1 ' || unit)::interval) as g
  ),
  r as (
    select date_trunc(unit, created_at at time zone 'Africa/Windhoek') at time zone 'Africa/Windhoek' as b,
           count(*) as n, count(*) filter (where status = 'completed') as c
    from rides where created_at >= p_from and created_at < p_to
    group by 1
  )
  select coalesce(jsonb_agg(jsonb_build_object('at', buckets.b, 'requests', coalesce(r.n, 0), 'completed', coalesce(r.c, 0))
                            order by buckets.b), '[]')
    into trend
  from buckets left join r on r.b = buckets.b;

  return jsonb_build_object('funnel', funnel, 'cancellations', cancels, 'waits', waits,
                            'unit', unit, 'trend', trend, 'as_of', now());
end $$;

-- ---------- Pricing ----------
create or replace function public.admin_analytics_pricing(p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare vs jsonb; offers jsonb; money_j jsonb := null; show_money boolean := admin_can('finance.view');
begin
  if not admin_can('analytics.view') then raise exception 'Admins only' using errcode = '42501'; end if;
  perform admin_analytics_period(p_from, p_to);

  -- Agreed fare against the recommended fare, within 2% counts as "at".
  select jsonb_build_object(
    'trips', count(*),
    'below', count(*) filter (where fare < recommended_fare * 0.98),
    'at', count(*) filter (where fare between recommended_fare * 0.98 and recommended_fare * 1.02),
    'above', count(*) filter (where fare > recommended_fare * 1.02),
    'median_fare', round((percentile_cont(0.5) within group (order by fare))::numeric, 2),
    'median_recommended', round((percentile_cont(0.5) within group (order by recommended_fare))::numeric, 2),
    'median_diff_pct', round((percentile_cont(0.5) within group (order by (fare / recommended_fare - 1) * 100))::numeric, 1))
    into vs
  from rides
  where created_at >= p_from and created_at < p_to and fare is not null and recommended_fare > 0;

  with o as (
    select r.id, r.offer_changes,
           (select count(*) from ride_offers x where x.ride_id = r.id) as n,
           (select coalesce(sum(x.counter_count), 0) from ride_offers x where x.ride_id = r.id) as counters
    from rides r where r.created_at >= p_from and r.created_at < p_to
  )
  select jsonb_build_object(
    'requests', count(*),
    'offers', coalesce(sum(n), 0),
    'per_request', jsonb_build_object(
      '0', count(*) filter (where n = 0), '1', count(*) filter (where n = 1), '2', count(*) filter (where n = 2),
      '3', count(*) filter (where n = 3), '4+', count(*) filter (where n >= 4)),
    'with_counter', count(*) filter (where counters > 0),
    'counters', coalesce(sum(counters), 0),
    'rider_raised', count(*) filter (where offer_changes > 0))
    into offers
  from o;

  -- Money is only returned to admins with Finance access. Labelled trip value and commission owed:
  -- riders pay drivers directly, the platform collects nothing yet.
  if show_money then
    with g as (
      select admin_analytics_area(pickup_area) as name, count(*) as n, sum(fare) as v,
             sum(fare - coalesce(driver_earnings, fare)) as c
      from rides
      where created_at >= p_from and created_at < p_to and status = 'completed' and fare is not null
      group by 1
    ),
    r as (select g.*, row_number() over (order by v desc, name) as rk from g),
    f as (
      select case when n >= 3 and rk <= 10 then name else 'Other' end as name, sum(n)::int as n, sum(v) as v, sum(c) as c,
             bool_or(not (n >= 3 and rk <= 10)) as other
      from r group by 1
    )
    select jsonb_build_object(
      'trip_value', coalesce(sum(v), 0), 'commission_owed', coalesce(sum(c), 0), 'trips', coalesce(sum(n), 0),
      'by_area', coalesce(jsonb_agg(jsonb_build_object('name', name, 'trips', n, 'trip_value', v, 'commission_owed', c, 'other', other)
                                    order by other, v desc, name), '[]'))
      into money_j
    from f;
  end if;

  return jsonb_build_object('vs_recommended', vs, 'offers', offers, 'money', money_j,
                            'money_allowed', show_money, 'as_of', now());
end $$;

-- ---------- People ----------
create or replace function public.admin_analytics_people(p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  weekly jsonb; drivers_j jsonb; riders_j jsonb; ratings_j jsonb; safety jsonb := null;
  show_safety boolean := admin_can('safety.view');
begin
  if not admin_can('analytics.view') then raise exception 'Admins only' using errcode = '42501'; end if;
  perform admin_analytics_period(p_from, p_to);

  -- Sign-ups per week (weeks start on Monday, Windhoek time).
  with weeks as (
    select (g at time zone 'Africa/Windhoek') as w
    from generate_series(date_trunc('week', p_from at time zone 'Africa/Windhoek'),
                         date_trunc('week', (p_to - interval '1 microsecond') at time zone 'Africa/Windhoek'),
                         interval '1 week') as g
  ),
  wk as (select date_trunc('week', t at time zone 'Africa/Windhoek') at time zone 'Africa/Windhoek' as w, k
         from (select created_at as t, 'riders' as k from profiles where role = 'rider' and created_at >= p_from and created_at < p_to
               union all select created_at, 'drivers' from drivers where created_at >= p_from and created_at < p_to
               union all select approved_at, 'approved' from drivers where approved_at >= p_from and approved_at < p_to) s)
  select coalesce(jsonb_agg(jsonb_build_object(
           'week', weeks.w,
           'riders', (select count(*) from wk where wk.w = weeks.w and k = 'riders'),
           'drivers', (select count(*) from wk where wk.w = weeks.w and k = 'drivers'),
           'approved', (select count(*) from wk where wk.w = weeks.w and k = 'approved')) order by weeks.w), '[]')
    into weekly
  from weeks;

  with d as (
    select driver_id, count(*) as n from rides
    where created_at >= p_from and created_at < p_to and status = 'completed' and driver_id is not null
    group by driver_id
  )
  select jsonb_build_object(
    'active', count(*),
    'approved_now', (select count(*) from drivers where status = 'approved'),
    'trips_per_active', case when count(*) > 0 then round(sum(n)::numeric / count(*), 1) end,
    'median_trips', round((percentile_cont(0.5) within group (order by n))::numeric, 1))
    into drivers_j
  from d;

  with r as (
    select rider_id, count(*) as n, count(*) filter (where status = 'completed') as c from rides
    where created_at >= p_from and created_at < p_to
    group by rider_id
  )
  select jsonb_build_object(
    'requested', count(*),
    'rode', count(*) filter (where c >= 1),
    'repeat', count(*) filter (where c >= 2))
    into riders_j
  from r;

  select jsonb_build_object(
    'drivers', jsonb_build_object('count', count(*) filter (where p.role = 'driver'),
                                  'average', round(avg(g.stars) filter (where p.role = 'driver'), 2),
                                  'low', count(*) filter (where p.role = 'driver' and g.stars <= 2)),
    'riders', jsonb_build_object('count', count(*) filter (where p.role = 'rider'),
                                 'average', round(avg(g.stars) filter (where p.role = 'rider'), 2),
                                 'low', count(*) filter (where p.role = 'rider' and g.stars <= 2)))
    into ratings_j
  from ratings g join profiles p on p.id = g.ratee_id
  where g.created_at >= p_from and g.created_at < p_to;

  -- Incident numbers are only returned to admins with Safety access.
  if show_safety then
    select jsonb_build_object(
      'sos', count(*) filter (where kind = 'sos'),
      'reports', count(*) filter (where kind = 'report'),
      'completed_trips', (select count(*) from rides where created_at >= p_from and created_at < p_to and status = 'completed'),
      'per_1000_trips', case when (select count(*) from rides where created_at >= p_from and created_at < p_to and status = 'completed') > 0
        then round(count(*)::numeric * 1000 / (select count(*) from rides where created_at >= p_from and created_at < p_to and status = 'completed'), 1) end)
      into safety
    from incidents where created_at >= p_from and created_at < p_to;
  end if;

  return jsonb_build_object('weekly', weekly, 'drivers', drivers_j, 'riders', riders_j, 'ratings', ratings_j,
                            'safety', safety, 'safety_allowed', show_safety, 'as_of', now());
end $$;

-- ---------- CSV export ----------
-- Returns the same totals as the section, and writes the download to the audit log.
create or replace function public.admin_analytics_export(p_report text, p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare result jsonb;
begin
  if not admin_can('analytics.view') then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_report is null or p_report not in ('demand', 'service', 'pricing', 'people') then raise exception 'Unknown report'; end if;
  perform admin_analytics_period(p_from, p_to);
  result := case p_report
    when 'demand' then admin_analytics_demand(p_from, p_to)
    when 'service' then admin_analytics_service(p_from, p_to)
    when 'pricing' then admin_analytics_pricing(p_from, p_to)
    else admin_analytics_people(p_from, p_to) end;
  perform write_admin_audit('analytics.export', 'analytics', p_report,
    jsonb_build_object('report', p_report, 'from', p_from, 'to', p_to));
  return result;
end $$;

-- ---------- Who may call what ----------
do $$ declare f text; r text; begin
  foreach f in array array['public.admin_analytics_period(timestamptz, timestamptz)',
                           'public.admin_analytics_area(text)',
                           'public.admin_analytics_places(timestamptz, timestamptz, text)',
                           'public.admin_analytics_minutes(double precision[])'] loop
    foreach r in array array['public', 'anon', 'authenticated'] loop
      if r = 'public' or exists (select 1 from pg_roles where rolname = r) then
        execute format('revoke execute on function %s from %s', f, r);
      end if;
    end loop;
  end loop;
  foreach f in array array['public.admin_analytics_demand(timestamptz, timestamptz)',
                           'public.admin_analytics_service(timestamptz, timestamptz)',
                           'public.admin_analytics_pricing(timestamptz, timestamptz)',
                           'public.admin_analytics_people(timestamptz, timestamptz)',
                           'public.admin_analytics_export(text, timestamptz, timestamptz)'] loop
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
