-- Undo 010_privacy.sql: restores the read rules from schema.sql and 005, removes the new functions.
-- Only for an emergency: it brings back the privacy problems 010 fixes (audit S-01 to S-03).
-- The app version that uses the new functions stops working after this; roll the app back too.
-- The pickup_street column is kept so no data is lost (drop it by hand if needed).

drop function if exists public.ride_offers_for_rider(uuid);
drop function if exists public.ride_driver(uuid);
drop function if exists public.open_ride_requests();
drop function if exists public.ride_partners(uuid[]);
drop function if exists public.approx_km(double precision, double precision, double precision, double precision);
drop function if exists public.first_name(text);

drop policy if exists "driver reads own rides" on public.rides;
create policy "driver reads open and own rides" on public.rides for select using (
  driver_id = auth.uid() or (status = 'requested' and driver_is_eligible(auth.uid()))
);

drop policy if exists "see the other person during an active ride" on public.profiles;
create policy "see people on my rides" on public.profiles for select using (
  exists (select 1 from rides r where (r.rider_id = profiles.id and r.driver_id = auth.uid())
                                   or (r.driver_id = profiles.id and r.rider_id = auth.uid()))
);
create policy "eligible drivers see open ride requesters" on public.profiles for select using (
  driver_is_eligible(auth.uid())
  and exists (select 1 from rides r where r.rider_id = profiles.id and r.status = 'requested')
);
create policy "rider sees drivers who made her offers" on public.profiles for select using (
  exists (select 1 from ride_offers o join rides r on r.id = o.ride_id
          where o.driver_id = profiles.id and r.rider_id = auth.uid() and r.status = 'requested')
);

create policy "rider sees her driver" on public.drivers for select using (
  exists (select 1 from rides r where r.driver_id = drivers.id and r.rider_id = auth.uid()
          and r.status in ('accepted', 'arrived', 'in_progress', 'completed'))
);
create policy "rider sees drivers who made her offers" on public.drivers for select using (
  exists (select 1 from ride_offers o join rides r on r.id = o.ride_id
          where o.driver_id = drivers.id and r.rider_id = auth.uid() and r.status = 'requested')
);

create or replace function public.can_see_driver(driver uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select driver = auth.uid()
      or is_admin()
      or exists (select 1 from rides r where r.driver_id = driver and r.rider_id = auth.uid())
      or exists (select 1 from ride_offers o join rides r on r.id = o.ride_id
                 where o.driver_id = driver and r.rider_id = auth.uid() and r.status = 'requested');
$$;
