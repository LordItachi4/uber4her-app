-- ============================================================================================
-- Task A8: the admin Payments & Finance page.
-- Run AFTER 017_admin_live.sql.
--
-- The platform collects no money yet: riders pay drivers directly. So this page shows trip value (agreed fares),
-- commission owed (fare minus driver earnings) and whether each completed trip was confirmed as paid.
--
-- * admin_finance_summary     totals for a period (finance.view).
-- * admin_finance_trips       completed trips, unpaid / paid / all, search, pages (finance.view).
-- * admin_driver_statements   one row per driver for a period (finance.view).
-- * admin_finance_export      the period's trips for a CSV download, first names only (finance.view). Logged.
-- * admin_mark_paid           now needs a note of 10+ characters, stored in the audit log (finance.mark_paid).
-- * The admin read rules on ratings, fare_quotes, fare_change_requests, negotiation_events and driver_reviews
--   are removed. Riders and drivers keep their access. The SQL editor still reads everything.
-- Periods are [from, to) on completed_at. Undo: supabase/rollback/018_admin_finance_down.sql
-- ============================================================================================

-- ---------- Admins no longer read these rows from the app ----------
drop policy if exists "see ratings I gave or got" on public.ratings;
create policy "see ratings I gave or got" on public.ratings for select using (rater_id = auth.uid() or ratee_id = auth.uid());
drop policy if exists "rider reads own quotes" on public.fare_quotes;
create policy "rider reads own quotes" on public.fare_quotes for select using (rider_id = auth.uid());
drop policy if exists "parties read fare changes" on public.fare_change_requests;
create policy "parties read fare changes" on public.fare_change_requests for select using (
  exists (select 1 from rides r where r.id = fare_change_requests.ride_id and (r.rider_id = auth.uid() or r.driver_id = auth.uid())));
drop policy if exists "parties and admins read negotiation history" on public.negotiation_events;
create policy "parties read negotiation history" on public.negotiation_events for select using (
  actor_id = auth.uid()
  or exists (select 1 from rides r where r.id = negotiation_events.ride_id and (r.rider_id = auth.uid() or r.driver_id = auth.uid())));
drop policy if exists "admins and the driver read reviews" on public.driver_reviews;
create policy "the driver reads her reviews" on public.driver_reviews for select using (driver_id = auth.uid());

-- ---------- Shared checks ----------
-- Internal: refuses a bad period. Both ends may be null (no limit); at most 400 days when both are given.
create or replace function public.admin_finance_period(p_from timestamptz, p_to timestamptz) returns void
language plpgsql immutable set search_path = public as $$
begin
  if p_from is not null and p_to is not null and (p_to <= p_from or p_to - p_from > interval '400 days') then
    raise exception 'Choose a valid period';
  end if;
end $$;

-- ---------- Summary ----------
create or replace function public.admin_finance_summary(p_from timestamptz default null, p_to timestamptz default null)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not admin_can('finance.view') then raise exception 'Admins only' using errcode = '42501'; end if;
  perform admin_finance_period(p_from, p_to);
  return (
    with t as (
      select r.fare, coalesce(r.driver_earnings, r.fare) as earn, r.paid, r.payment_method
      from rides r
      where r.status = 'completed' and r.fare is not null
        and (p_from is null or r.completed_at >= p_from) and (p_to is null or r.completed_at < p_to)
    )
    select jsonb_build_object(
      'trips', count(*),
      'trip_value', coalesce(sum(fare), 0),
      'commission_owed', coalesce(sum(fare - earn), 0),
      'driver_earnings', coalesce(sum(earn), 0),
      'paid_trips', count(*) filter (where paid),
      'unpaid_trips', count(*) filter (where not paid),
      'unpaid_value', coalesce(sum(fare) filter (where not paid), 0),
      'by_method', (select coalesce(jsonb_object_agg(m, jsonb_build_object('trips', n, 'trip_value', v)), '{}')
                    from (select payment_method as m, count(*) as n, sum(fare) as v from t group by payment_method) x),
      'as_of', now())
    from t);
end $$;

-- ---------- Trips ----------
-- p_tab: unpaid | paid | all. Search: booking code, rider or driver name. 25 per page, newest first.
create or replace function public.admin_finance_trips(p_tab text default 'unpaid', p_from timestamptz default null,
                                                      p_to timestamptz default null, p_payment text default null,
                                                      p_search text default null, p_page int default 1)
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
  if not admin_can('finance.view') then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_tab not in ('unpaid', 'paid', 'all') then raise exception 'Unknown tab'; end if;
  if p_payment is not null and p_payment not in ('cash', 'eft', 'ewallet') then raise exception 'Unknown payment method'; end if;
  if length(q) > 80 then raise exception 'Search is too long'; end if;
  perform admin_finance_period(p_from, p_to);
  pat := '%' || replace(replace(replace(coalesce(q, ''), '\', '\\'), '%', '\%'), '_', '\_') || '%';

  with f as (
    select r.*, rp.full_name as rider_name, dp.full_name as driver_name
    from rides r
    join profiles rp on rp.id = r.rider_id
    left join profiles dp on dp.id = r.driver_id
    where r.status = 'completed' and r.fare is not null
      and (p_from is null or r.completed_at >= p_from) and (p_to is null or r.completed_at < p_to)
      and (p_payment is null or r.payment_method = p_payment)
      and (q is null or r.code ilike pat or rp.full_name ilike pat or dp.full_name ilike pat)
  ),
  page as (
    select f.*, count(*) over () as n, row_number() over (order by f.completed_at desc nulls last, f.id) as ord
    from f where p_tab = 'all' or (p_tab = 'paid') = f.paid
  )
  select coalesce(max(n), 0),
         coalesce(jsonb_agg(jsonb_build_object(
           'id', id, 'code', code, 'completed_at', completed_at, 'rider_name', first_name(rider_name),
           'driver_id', driver_id, 'driver_name', first_name(driver_name), 'payment_method', payment_method,
           'fare', fare, 'commission_pct', commission_pct, 'commission', fare - coalesce(driver_earnings, fare),
           'driver_earnings', coalesce(driver_earnings, fare), 'paid', paid, 'paid_at', paid_at) order by ord)
           filter (where ord > (pg - 1) * per and ord <= pg * per), '[]')
    into total, out_rows from page;

  select jsonb_build_object(
    'unpaid', count(*) filter (where not r.paid), 'paid', count(*) filter (where r.paid), 'all', count(*))
    into counts
  from rides r
  join profiles rp on rp.id = r.rider_id
  left join profiles dp on dp.id = r.driver_id
  where r.status = 'completed' and r.fare is not null
    and (p_from is null or r.completed_at >= p_from) and (p_to is null or r.completed_at < p_to)
    and (p_payment is null or r.payment_method = p_payment)
    and (q is null or r.code ilike pat or rp.full_name ilike pat or dp.full_name ilike pat);

  return jsonb_build_object('rows', out_rows, 'total', total, 'page', pg, 'per_page', per, 'counts', counts);
end $$;

-- ---------- Per driver ----------
create or replace function public.admin_driver_statements(p_from timestamptz default null, p_to timestamptz default null,
                                                          p_search text default null, p_page int default 1)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  per int := 25;
  pg int := greatest(coalesce(p_page, 1), 1);
  q text := nullif(trim(coalesce(p_search, '')), '');
  pat text;
  total int;
  out_rows jsonb;
begin
  if not admin_can('finance.view') then raise exception 'Admins only' using errcode = '42501'; end if;
  if length(q) > 80 then raise exception 'Search is too long'; end if;
  perform admin_finance_period(p_from, p_to);
  pat := '%' || replace(replace(replace(coalesce(q, ''), '\', '\\'), '%', '\%'), '_', '\_') || '%';

  with s as (
    select r.driver_id, p.full_name, count(*) as trips, sum(r.fare) as trip_value,
           sum(r.fare - coalesce(r.driver_earnings, r.fare)) as commission_owed,
           sum(coalesce(r.driver_earnings, r.fare)) as driver_earnings,
           count(*) filter (where not r.paid) as unpaid_trips, max(r.completed_at) as last_trip
    from rides r
    join profiles p on p.id = r.driver_id
    where r.status = 'completed' and r.fare is not null
      and (p_from is null or r.completed_at >= p_from) and (p_to is null or r.completed_at < p_to)
      and (q is null or p.full_name ilike pat)
    group by r.driver_id, p.full_name
  ),
  page as (
    select s.*, count(*) over () as n, row_number() over (order by s.commission_owed desc, s.driver_id) as ord from s
  )
  select coalesce(max(n), 0),
         coalesce(jsonb_agg(jsonb_build_object(
           'driver_id', driver_id, 'driver_name', full_name, 'trips', trips, 'trip_value', trip_value,
           'commission_owed', commission_owed, 'driver_earnings', driver_earnings, 'unpaid_trips', unpaid_trips,
           'last_trip', last_trip) order by ord) filter (where ord > (pg - 1) * per and ord <= pg * per), '[]')
    into total, out_rows from page;

  return jsonb_build_object('rows', out_rows, 'total', total, 'page', pg, 'per_page', per);
end $$;

-- ---------- CSV export ----------
create or replace function public.admin_finance_export(p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare out_rows jsonb; n int;
begin
  if not admin_can('finance.view') then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_from is null or p_to is null then raise exception 'Choose a period to download'; end if;
  perform admin_finance_period(p_from, p_to);
  select count(*), coalesce(jsonb_agg(x order by x->>'completed_at'), '[]') into n, out_rows from (
    select jsonb_build_object(
      'code', r.code, 'completed_at', r.completed_at, 'rider', first_name(rp.full_name), 'driver', first_name(dp.full_name),
      'payment_method', r.payment_method, 'fare', r.fare, 'commission_pct', r.commission_pct,
      'commission', r.fare - coalesce(r.driver_earnings, r.fare), 'driver_earnings', coalesce(r.driver_earnings, r.fare),
      'paid', r.paid, 'paid_at', r.paid_at) as x
    from rides r
    join profiles rp on rp.id = r.rider_id
    left join profiles dp on dp.id = r.driver_id
    where r.status = 'completed' and r.fare is not null and r.completed_at >= p_from and r.completed_at < p_to
    order by r.completed_at
    limit 5000) s;
  perform write_admin_audit('finance.export', 'rides', null,
    jsonb_build_object('from', p_from, 'to', p_to, 'rows', n));
  return out_rows;
end $$;

-- ---------- Mark paid, with a note ----------
drop function if exists public.admin_mark_paid(uuid);
create or replace function public.admin_mark_paid(ride uuid, note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare rid uuid; why text := trim(coalesce(note, ''));
begin
  if not admin_can('finance.mark_paid') then raise exception 'Your role cannot do this' using errcode = '42501'; end if;
  if length(why) < 10 then raise exception 'Write a note of at least 10 characters'; end if;
  if length(why) > 300 then raise exception 'Keep the note under 300 characters'; end if;
  perform set_config('app.admin_reason', why, true); -- stored with the change by audit_admin_change
  update rides set paid = true, paid_at = now() where id = ride and status = 'completed' and not paid returning id into rid;
  if rid is null then raise exception 'Trip not found, not finished, or already marked paid'; end if;
  return jsonb_build_object('id', rid, 'paid', true);
end $$;

-- ---------- Who may call what ----------
do $$ declare f text; r text; begin
  foreach r in array array['public', 'anon', 'authenticated'] loop
    if r = 'public' or exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function public.admin_finance_period(timestamptz, timestamptz) from %s', r);
    end if;
  end loop;
  foreach f in array array['public.admin_finance_summary(timestamptz, timestamptz)',
                           'public.admin_finance_trips(text, timestamptz, timestamptz, text, text, int)',
                           'public.admin_driver_statements(timestamptz, timestamptz, text, int)',
                           'public.admin_finance_export(timestamptz, timestamptz)',
                           'public.admin_mark_paid(uuid, text)'] loop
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
