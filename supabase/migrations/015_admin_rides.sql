-- ============================================================================================
-- Task A5: the admin Rides page.
-- Run AFTER 014_admin_safety.sql.
--
-- * admin_rides_list          tabs, date range, payment and incident filters, search, pages (rides.view).
-- * admin_ride_detail         one ride: people (phones masked), fares, offers, fare changes, the negotiation
--                             timeline, ratings and incidents (rides.view; commission only with finance.view,
--                             incidents only with safety.view).
-- * admin_cancel_ride         cancel with a written reason (rides.cancel). Logged.
-- * admin_reveal_ride_contact a full phone number with a reason (reveal.contact). Logged every time.
-- * cancel_ride (the app's own cancel) no longer has an admin path: riders and drivers only.
-- * notify_ride_change: an admin cancel tells both the rider and the driver, without the internal reason.
-- Undo: supabase/rollback/015_admin_rides_down.sql
-- ============================================================================================

-- Which tab a ride belongs to. A booking for later (more than 30 minutes ahead) still looking for a driver is "scheduled".
create or replace function public.admin_ride_tab(r public.rides) returns text
language sql stable set search_path = public as $$
  select case
    when r.status = 'completed' then 'completed'
    when r.status = 'cancelled' then 'cancelled'
    when r.status = 'requested' and r.scheduled_at > now() + interval '30 minutes' then 'scheduled'
    else 'active' end;
$$;

-- ---------- List ----------
-- p_tab: active | scheduled | completed | cancelled | all. Dates filter when the ride was booked, [from, to).
-- Search matches the booking code, the rider's name or the driver's name. 25 per page, newest first.
create or replace function public.admin_rides_list(p_tab text default 'active', p_from timestamptz default null,
                                                   p_to timestamptz default null, p_payment text default null,
                                                   p_has_incident boolean default false, p_search text default null,
                                                   p_page int default 1)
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
  if not admin_can('rides.view') then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_tab not in ('active', 'scheduled', 'completed', 'cancelled', 'all') then raise exception 'Unknown tab'; end if;
  if p_payment is not null and p_payment not in ('cash', 'eft', 'ewallet') then raise exception 'Unknown payment method'; end if;
  if p_from is not null and p_to is not null and p_to <= p_from then raise exception 'Choose a valid period'; end if;
  if length(q) > 80 then raise exception 'Search is too long'; end if;
  pat := '%' || replace(replace(replace(coalesce(q, ''), '\', '\\'), '%', '\%'), '_', '\_') || '%';

  with f as (
    -- Every filter except the tab, so the tab counts match what the filters show.
    select r.*, admin_ride_tab(r) as tab, rp.full_name as rider_name, dp.full_name as driver_name,
           (select count(*) from incidents i where i.ride_id = r.id)::int as incident_count
    from rides r
    join profiles rp on rp.id = r.rider_id
    left join profiles dp on dp.id = r.driver_id
    where (p_from is null or r.created_at >= p_from)
      and (p_to is null or r.created_at < p_to)
      and (p_payment is null or r.payment_method = p_payment)
      and (not coalesce(p_has_incident, false) or exists (select 1 from incidents i where i.ride_id = r.id))
      and (q is null or r.code ilike pat or rp.full_name ilike pat or dp.full_name ilike pat)
  ),
  page as (
    select f.*, count(*) over () as n, row_number() over (order by f.created_at desc, f.id) as ord
    from f where p_tab = 'all' or f.tab = p_tab
  )
  select coalesce(max(n), 0)::int,
         coalesce(jsonb_agg(jsonb_build_object(
             'id', id, 'code', code, 'status', status, 'tab', tab, 'created_at', created_at, 'scheduled_at', scheduled_at,
             'completed_at', completed_at, 'rider_name', first_name(rider_name), 'driver_name', first_name(driver_name),
             'pickup_area', coalesce(pickup_area, 'Pickup'), 'dropoff_area', coalesce(dropoff_area, 'Drop-off'),
             'fare', fare, 'offered_fare', offered_fare, 'payment_method', payment_method, 'paid', paid,
             'incident_count', case when admin_can('safety.view') then incident_count end) order by ord)
           filter (where ord > (pg - 1) * per and ord <= pg * per), '[]')
  into total, out_rows
  from page;

  select jsonb_build_object(
    'active', count(*) filter (where tab = 'active'), 'scheduled', count(*) filter (where tab = 'scheduled'),
    'completed', count(*) filter (where tab = 'completed'), 'cancelled', count(*) filter (where tab = 'cancelled'),
    'all', count(*))
  into counts
  from (select admin_ride_tab(r) as tab from rides r
        join profiles rp on rp.id = r.rider_id left join profiles dp on dp.id = r.driver_id
        where (p_from is null or r.created_at >= p_from) and (p_to is null or r.created_at < p_to)
          and (p_payment is null or r.payment_method = p_payment)
          and (not coalesce(p_has_incident, false) or exists (select 1 from incidents i where i.ride_id = r.id))
          and (q is null or r.code ilike pat or rp.full_name ilike pat or dp.full_name ilike pat)) c;

  return jsonb_build_object('rows', out_rows, 'total', total, 'page', pg, 'per_page', per, 'counts', counts);
end $$;

-- ---------- One ride ----------
create or replace function public.admin_ride_detail(p_ride uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r rides; rider profiles; drv profiles; car drivers; money boolean := admin_can('finance.view');
begin
  if not admin_can('rides.view') then raise exception 'Admins only' using errcode = '42501'; end if;
  select * into r from rides where id = p_ride;
  if not found then raise exception 'Ride not found'; end if;
  select * into rider from profiles where id = r.rider_id;
  select * into drv from profiles where id = r.driver_id;
  select * into car from drivers where id = r.driver_id;
  return jsonb_build_object(
    'id', r.id, 'code', r.code, 'status', r.status, 'tab', admin_ride_tab(r),
    'created_at', r.created_at, 'scheduled_at', r.scheduled_at, 'accepted_at', r.accepted_at,
    'started_at', r.started_at, 'completed_at', r.completed_at,
    'pickup_area', r.pickup_area, 'pickup_text', r.pickup_text, 'pickup_lat', r.pickup_lat, 'pickup_lng', r.pickup_lng,
    'dropoff_area', r.dropoff_area, 'dropoff_text', r.dropoff_text, 'dropoff_lat', r.dropoff_lat, 'dropoff_lng', r.dropoff_lng,
    -- Passengers by type only, never their names.
    'passengers', (select jsonb_object_agg(t, n) from (select p ->> 'type' as t, count(*) as n
                   from jsonb_array_elements(r.passengers) p group by 1) x),
    'notes', r.notes, 'payment_method', r.payment_method, 'paid', r.paid, 'paid_at', r.paid_at,
    'cancelled_by', r.cancelled_by, 'cancel_reason', r.cancel_reason,
    'fares', jsonb_build_object(
      'recommended', r.recommended_fare, 'minimum', r.minimum_fare, 'offered', r.offered_fare, 'agreed', r.fare,
      'distance_km', r.distance_km, 'duration_min', r.duration_min, 'multiplier', r.price_multiplier,
      'commission_pct', case when money then r.commission_pct end,
      'driver_earnings', case when money then r.driver_earnings end,
      'commission', case when money and r.fare is not null and r.driver_earnings is not null then r.fare - r.driver_earnings end),
    'rider', jsonb_build_object('id', rider.id, 'name', rider.full_name, 'phone_masked', mask_phone(rider.phone),
                                'rating_avg', rider.rating_avg, 'rating_count', rider.rating_count),
    'driver', case when drv.id is null then null else jsonb_build_object(
      'id', drv.id, 'name', drv.full_name, 'phone_masked', mask_phone(drv.phone),
      'car', trim(coalesce(car.car_colour, '') || ' ' || coalesce(car.car_make, '')), 'plate', car.plate,
      'rating_avg', drv.rating_avg, 'rating_count', drv.rating_count) end,
    'trusted_contact_name', r.trusted_contact_name,
    'trusted_contact_phone_masked', mask_phone(r.trusted_contact_phone),
    'offers', coalesce((select jsonb_agg(jsonb_build_object(
        'driver_name', first_name(p.full_name), 'amount', o.amount, 'status', o.status, 'at', o.created_at)
        order by o.created_at)
      from ride_offers o join profiles p on p.id = o.driver_id where o.ride_id = r.id), '[]'),
    'fare_changes', coalesce((select jsonb_agg(jsonb_build_object(
        'amount', c.amount, 'reason', c.reason, 'status', c.status, 'at', c.created_at, 'responded_at', c.responded_at,
        'by', case when c.proposed_by = r.rider_id then 'rider' when c.proposed_by = r.driver_id then 'driver' else 'admin' end)
        order by c.created_at)
      from fare_change_requests c where c.ride_id = r.id), '[]'),
    'timeline', coalesce((select jsonb_agg(jsonb_build_object(
        'at', e.created_at, 'actor_role', e.actor_role, 'action', e.action, 'amount', e.amount,
        'who', case when e.actor_role in ('rider', 'driver') then first_name(p.full_name)
                    when e.actor_role = 'admin' then coalesce(first_name(p.full_name), 'Admin') else null end,
        'reason', coalesce(e.details ->> 'reason', null)) order by e.created_at, e.id)
      from negotiation_events e left join profiles p on p.id = e.actor_id where e.ride_id = r.id), '[]'),
    'ratings', coalesce((select jsonb_agg(jsonb_build_object(
        'from', case when g.rater_id = r.rider_id then 'rider' else 'driver' end,
        'stars', g.stars, 'comment', g.comment, 'at', g.created_at) order by g.created_at)
      from ratings g where g.ride_id = r.id), '[]'),
    'incidents', case when admin_can('safety.view') then coalesce((select jsonb_agg(jsonb_build_object(
        'id', i.id, 'kind', i.kind, 'status', i.status, 'created_at', i.created_at) order by i.created_at)
      from incidents i where i.ride_id = r.id), '[]') else null end);
end $$;

-- ---------- Cancel ----------
create or replace function public.admin_cancel_ride(p_ride uuid, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare st text; why text := trim(coalesce(p_reason, ''));
begin
  if not admin_can('rides.cancel') then raise exception 'Your role cannot do this' using errcode = '42501'; end if;
  if length(why) < 10 then raise exception 'Write a reason of at least 10 characters'; end if;
  if length(why) > 300 then raise exception 'Keep the reason under 300 characters'; end if;
  select status into st from rides where id = p_ride for update;
  if not found then raise exception 'Ride not found'; end if;
  if st in ('completed', 'cancelled') then raise exception 'This ride is already finished'; end if;
  -- The audit trigger picks the reason up from here; the cancel trigger copies it into the negotiation log,
  -- and the ride trigger tells the rider and driver, as for any other cancellation.
  perform set_config('app.admin_reason', why, true);
  update rides set status = 'cancelled', cancelled_by = 'admin', cancel_reason = why where id = p_ride;
  perform set_config('app.admin_reason', '', true);
  return jsonb_build_object('id', p_ride, 'status', 'cancelled');
end $$;

-- ---------- Reveal a phone number ----------
-- p_who: rider | driver | trusted_contact
create or replace function public.admin_reveal_ride_contact(p_ride uuid, p_who text, p_reason text) returns text
language plpgsql volatile security definer set search_path = public as $$
declare r rides; v text; why text := trim(coalesce(p_reason, ''));
begin
  if p_who not in ('rider', 'driver', 'trusted_contact') then raise exception 'Unknown contact'; end if;
  if not (admin_can('rides.view') and admin_can('reveal.contact')) then
    raise exception 'Your role cannot see this' using errcode = '42501';
  end if;
  if length(why) < 10 then raise exception 'Write a reason of at least 10 characters'; end if;
  if length(why) > 500 then raise exception 'Keep the reason under 500 characters'; end if;
  select * into r from rides where id = p_ride;
  if not found then raise exception 'Ride not found'; end if;
  v := case p_who when 'rider' then (select phone from profiles where id = r.rider_id)
                  when 'driver' then (select phone from profiles where id = r.driver_id)
                  else r.trusted_contact_phone end;
  perform set_config('app.admin_reason', why, true);
  perform write_admin_audit('ride.reveal_' || p_who, 'ride', p_ride::text, '{}');
  perform set_config('app.admin_reason', '', true);
  return v;
end $$;

-- ---------- The app's own cancel: riders and drivers only ----------
-- Same as before, without the admin path (admins cancel through admin_cancel_ride, with a reason).
create or replace function public.cancel_ride(ride uuid, reason text) returns rides
language plpgsql security definer set search_path = public as $$
declare r rides; who text;
begin
  select * into r from rides where id = ride;
  if r.id is null then raise exception 'Ride not found'; end if;
  if r.status in ('completed', 'cancelled') then raise exception 'Ride already finished'; end if;
  if r.rider_id = auth.uid() then who := 'rider';
  elsif r.driver_id = auth.uid() then who := 'driver';
    if r.status = 'in_progress' then raise exception 'Ride already started; contact admin'; end if;
  else raise exception 'Not allowed';
  end if;
  update rides set status = 'cancelled', cancelled_by = who, cancel_reason = reason
    where id = ride returning * into r;
  return r;
end $$;

-- ---------- Cancel notifications ----------
-- Same as schema.sql, except an admin cancel tells the rider AND the driver, without the admin's internal reason.
create or replace function public.notify_ride_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare d_name text; d_car text;
begin
  if tg_op = 'INSERT' then
    perform push(
      array(select d.id from drivers d where d.is_online and driver_is_eligible(d.id)),
      'New ride request',
      format('%s → %s · offer N$%s', coalesce(new.pickup_area, new.pickup_text), coalesce(new.dropoff_area, new.dropoff_text), new.offered_fare::int),
      jsonb_build_object('ride', new.id, 'screen', 'driver'));
    return new;
  end if;
  if new.offered_fare is distinct from old.offered_fare and new.status = 'requested' then
    perform push(
      array(select o.driver_id from ride_offers o where o.ride_id = new.id and o.status = 'pending'),
      'Rider changed her offer', format('Booking %s now offers N$%s', new.code, new.offered_fare::int),
      jsonb_build_object('ride', new.id, 'screen', 'driver'));
  end if;
  if new.status is distinct from old.status then
    select p.full_name, d.car_colour || ' ' || d.car_make || ', ' || d.plate into d_name, d_car
      from drivers d join profiles p on p.id = d.id where d.id = new.driver_id;
    if new.status = 'accepted' then
      perform push(array[new.rider_id], 'Driver on the way', format('%s · %s · N$%s', d_name, d_car, new.fare::int),
        jsonb_build_object('ride', new.id, 'screen', 'ride'));
      perform push(array[new.driver_id], 'Your offer was accepted', format('Pick up at %s', new.pickup_text),
        jsonb_build_object('ride', new.id, 'screen', 'driver'));
    elsif new.status = 'arrived' then
      perform push(array[new.rider_id], 'Your driver has arrived', format('Check the plate: %s', d_car),
        jsonb_build_object('ride', new.id, 'screen', 'ride'));
    elsif new.status = 'completed' then
      perform push(array[new.rider_id], 'Trip complete', format('Fare N$%s. Thank you for riding with us.', new.fare::int),
        jsonb_build_object('ride', new.id, 'screen', 'ride'));
    elsif new.status = 'cancelled' then
      if new.cancelled_by = 'rider' and new.driver_id is not null then
        perform push(array[new.driver_id], 'Ride cancelled', format('The rider cancelled booking %s', new.code),
          jsonb_build_object('ride', new.id, 'screen', 'driver'));
      elsif new.cancelled_by = 'admin' then
        -- The admin's reason is internal (it is in the ride and the audit log), so it is not sent to phones.
        perform push(array[new.rider_id], 'Ride cancelled', format('Our team cancelled booking %s. Book again or contact us if you need help.', new.code),
          jsonb_build_object('ride', new.id, 'screen', 'ride'));
        if new.driver_id is not null then
          perform push(array[new.driver_id], 'Ride cancelled', format('Our team cancelled booking %s', new.code),
            jsonb_build_object('ride', new.id, 'screen', 'driver'));
        end if;
      elsif new.cancelled_by <> 'rider' then
        perform push(array[new.rider_id], 'Ride cancelled', coalesce(new.cancel_reason, 'Your ride was cancelled'),
          jsonb_build_object('ride', new.id, 'screen', 'ride'));
      end if;
    end if;
  end if;
  return new;
end $$;

-- ---------- Who may call what ----------
do $$ declare f text; r text; begin
  foreach f in array array['public.admin_ride_tab(public.rides)'] loop
    foreach r in array array['public', 'anon', 'authenticated'] loop
      if r = 'public' or exists (select 1 from pg_roles where rolname = r) then
        execute format('revoke execute on function %s from %s', f, r);
      end if;
    end loop;
  end loop;
  foreach f in array array['public.admin_rides_list(text, timestamptz, timestamptz, text, boolean, text, int)',
                           'public.admin_ride_detail(uuid)', 'public.admin_cancel_ride(uuid, text)',
                           'public.admin_reveal_ride_contact(uuid, text, text)'] loop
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
