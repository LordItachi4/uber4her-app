-- Undo 015_admin_rides.sql. No data is lost: cancelled rides and audit rows stay.
drop function if exists public.admin_rides_list(text, timestamptz, timestamptz, text, boolean, text, int);
drop function if exists public.admin_ride_detail(uuid);
drop function if exists public.admin_cancel_ride(uuid, text);
drop function if exists public.admin_reveal_ride_contact(uuid, text, text);
drop function if exists public.admin_ride_tab(public.rides);

-- cancel_ride as before 015, with the admin path (any admin, no written reason).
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
  elsif is_admin() then who := 'admin';
  else raise exception 'Not allowed';
  end if;
  update rides set status = 'cancelled', cancelled_by = who, cancel_reason = reason
    where id = ride returning * into r;
  return r;
end $$;

-- The cancel push from schema.sql.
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
      elsif new.cancelled_by <> 'rider' then
        perform push(array[new.rider_id], 'Ride cancelled', coalesce(new.cancel_reason, 'Your ride was cancelled'),
          jsonb_build_object('ride', new.id, 'screen', 'ride'));
      end if;
    end if;
  end if;
  return new;
end $$;
