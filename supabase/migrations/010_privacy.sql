-- ============================================================================================
-- Privacy: each person sees only what they need, only while they need it.
-- Run AFTER schema.sql and migrations 002-008 (SQL Editor > New query > paste > Run).
-- Undo: supabase/rollback/010_privacy_down.sql
--
-- Before this migration (audit findings S-01 to S-03):
--   * a rider who got an offer could read the driver's whole row: national ID number, permit
--     number, document dates, admin note, exact live location, and keep reading the location
--     after the trip, forever;
--   * every approved driver could read every open booking: passenger names, trusted contact,
--     phone numbers, exact pins and notes.
--
-- After:
--   * riders never read the drivers table. They get safe fields through two functions:
--       ride_offers_for_rider(ride)  offering drivers: first name, car, plate, selfie, rating,
--                                    rough distance to the pickup (nearest 0.5 km)
--       ride_driver(ride)            her driver: full name, phone, selfie and live location only
--                                    while the ride is accepted, arrived or in progress
--   * drivers read only their own rides. Open requests come from open_ride_requests():
--     pickup area and street (no house number, no pin), drop-off area, distance, price limits,
--     passenger counts by type, rider's first name and rating. Exact address, pins, names,
--     phones and notes reach the driver only once the rider chooses her.
--   * profiles (with phone numbers) are visible to the other person only during an active ride.
--     ride_partners(ids) gives first name and rating of people you shared a ride with.
--   * selfies: only while an offer is open or the trip is active.
-- Admins keep full access.
-- ============================================================================================

-- ---------- New column: pickup street (no house number), filled in by the app ----------
alter table public.rides add column if not exists pickup_street text
  check (pickup_street is null or char_length(pickup_street) <= 80);

-- ---------- Remove the broad read rules ----------
drop policy if exists "rider sees her driver" on public.drivers;
drop policy if exists "rider sees drivers who made her offers" on public.drivers;

drop policy if exists "driver reads open and own rides" on public.rides;
create policy "driver reads own rides" on public.rides for select using (driver_id = auth.uid());

drop policy if exists "see people on my rides" on public.profiles;
drop policy if exists "eligible drivers see open ride requesters" on public.profiles;
drop policy if exists "rider sees drivers who made her offers" on public.profiles;
create policy "see the other person during an active ride" on public.profiles for select using (
  exists (select 1 from public.rides r
          where r.status in ('accepted', 'arrived', 'in_progress')
            and ((r.rider_id = profiles.id and r.driver_id = auth.uid())
              or (r.driver_id = profiles.id and r.rider_id = auth.uid())))
);

-- ---------- Small helpers ----------
create or replace function public.first_name(full_name text) returns text
language sql immutable set search_path = public as $$
  select nullif(split_part(trim(coalesce(full_name, '')), ' ', 1), '');
$$;

-- Road distance estimate rounded to the nearest 0.5 km (at least 0.5), so an exact position
-- cannot be worked out from it.
create or replace function public.approx_km(lat1 double precision, lng1 double precision,
                                            lat2 double precision, lng2 double precision) returns numeric
language sql immutable set search_path = public as $$
  select case when lat1 is null or lng1 is null or lat2 is null or lng2 is null then null else
    greatest(0.5, round((2 * 6371 * asin(sqrt(
      power(sin(radians(lat2 - lat1) / 2), 2)
      + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)
    )) * 1.3 * 2)::numeric) / 2) end;
$$;

-- ---------- Selfies: only while an offer is open or the trip is active ----------
create or replace function public.can_see_driver(driver uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select driver = auth.uid()
      or is_admin()
      or exists (select 1 from rides r where r.driver_id = driver and r.rider_id = auth.uid()
                 and r.status in ('accepted', 'arrived', 'in_progress'))
      or exists (select 1 from ride_offers o join rides r on r.id = o.ride_id
                 where o.driver_id = driver and r.rider_id = auth.uid() and r.status = 'requested');
$$;

-- ---------- Rider: the drivers offering on her open request ----------
create or replace function public.ride_offers_for_rider(ride uuid)
returns table (id uuid, ride_id uuid, driver_id uuid, amount numeric, status text, counter_count int,
               created_at timestamptz, first_name text, car_make text, car_colour text, plate text,
               selfie_path text, rating_avg numeric, rating_count int, km_away numeric)
language sql stable security definer set search_path = public as $$
  select o.id, o.ride_id, o.driver_id, o.amount, o.status, o.counter_count, o.created_at,
         first_name(p.full_name), d.car_make, d.car_colour, d.plate, d.selfie_path, p.rating_avg, p.rating_count,
         case when d.location_at > now() - interval '10 minutes'
              then approx_km(d.lat, d.lng, r.pickup_lat, r.pickup_lng) end
  from rides r
  join ride_offers o on o.ride_id = r.id
  join drivers d on d.id = o.driver_id
  join profiles p on p.id = d.id
  where r.id = ride and r.rider_id = auth.uid() and r.status = 'requested' and o.status = 'pending'
  order by o.amount, o.created_at;
$$;

-- ---------- Rider: her driver. Contact, selfie and location only during the trip ----------
create or replace function public.ride_driver(ride uuid)
returns table (driver_id uuid, name text, phone text, car_make text, car_colour text, plate text,
               selfie_path text, rating_avg numeric, rating_count int,
               lat double precision, lng double precision, location_at timestamptz)
language sql stable security definer set search_path = public as $$
  select d.id,
         case when active then p.full_name else first_name(p.full_name) end,
         case when active then p.phone end,
         d.car_make, d.car_colour, d.plate,
         case when active then d.selfie_path end,
         p.rating_avg, p.rating_count,
         case when active then d.lat end,
         case when active then d.lng end,
         case when active then d.location_at end
  from (select r.driver_id, r.status in ('accepted', 'arrived', 'in_progress') as active
        from rides r where r.id = ride and r.rider_id = auth.uid() and r.driver_id is not null) x
  join drivers d on d.id = x.driver_id
  join profiles p on p.id = d.id;
$$;

-- ---------- Driver: open requests, without personal details ----------
create or replace function public.open_ride_requests()
returns table (id uuid, code text, pickup_area text, pickup_street text, dropoff_area text,
               distance_km numeric, duration_min numeric, offered_fare numeric, recommended_fare numeric,
               minimum_fare numeric, max_offer numeric, max_counter numeric, payment_method text,
               passenger_count int, women int, girls int, men int, boys int,
               rider_first_name text, rider_rating_avg numeric, rider_rating_count int,
               km_from_me numeric, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.id, r.code, r.pickup_area, r.pickup_street, r.dropoff_area,
         r.distance_km, r.duration_min, r.offered_fare, r.recommended_fare,
         r.minimum_fare, r.max_offer, r.max_counter, r.payment_method,
         jsonb_array_length(r.passengers),
         (select count(*)::int from jsonb_array_elements(r.passengers) e where e->>'type' = 'woman'),
         (select count(*)::int from jsonb_array_elements(r.passengers) e where e->>'type' = 'girl'),
         (select count(*)::int from jsonb_array_elements(r.passengers) e where e->>'type' = 'man'),
         (select count(*)::int from jsonb_array_elements(r.passengers) e where e->>'type' = 'boy'),
         first_name(p.full_name), p.rating_avg, p.rating_count,
         (select case when d.location_at > now() - interval '10 minutes'
                      then approx_km(d.lat, d.lng, r.pickup_lat, r.pickup_lng) end
          from drivers d where d.id = auth.uid()),
         r.created_at
  from rides r join profiles p on p.id = r.rider_id
  where r.status = 'requested' and driver_is_eligible(auth.uid())
  order by r.created_at;
$$;

-- ---------- First name and rating of people you shared a ride with (any status) ----------
create or replace function public.ride_partners(ids uuid[])
returns table (id uuid, first_name text, rating_avg numeric, rating_count int)
language sql stable security definer set search_path = public as $$
  select p.id, first_name(p.full_name), p.rating_avg, p.rating_count
  from profiles p
  where p.id = any(ids)
    and exists (select 1 from rides r
                where (r.rider_id = p.id and r.driver_id = auth.uid())
                   or (r.driver_id = p.id and r.rider_id = auth.uid()));
$$;

-- ---------- Who may call them: signed-in users only ----------
revoke execute on function public.first_name(text) from public;
revoke execute on function public.approx_km(double precision, double precision, double precision, double precision) from public;
revoke execute on function public.ride_offers_for_rider(uuid) from public;
revoke execute on function public.ride_driver(uuid) from public;
revoke execute on function public.open_ride_requests() from public;
revoke execute on function public.ride_partners(uuid[]) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke execute on function public.ride_offers_for_rider(uuid), public.ride_driver(uuid),
             public.open_ride_requests(), public.ride_partners(uuid[]) from anon';
  end if;
end $$;
grant execute on function public.ride_offers_for_rider(uuid) to authenticated;
grant execute on function public.ride_driver(uuid) to authenticated;
grant execute on function public.open_ride_requests() to authenticated;
grant execute on function public.ride_partners(uuid[]) to authenticated;
grant execute on function public.can_see_driver(uuid) to authenticated;
