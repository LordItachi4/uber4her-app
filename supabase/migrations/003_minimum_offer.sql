-- Minimum offer: a rider cannot offer less than 70% of the suggested fare
-- (e.g. at least N$70 when the suggested fare is N$100).
-- Run AFTER schema.sql and 002: SQL Editor > New query > paste > Run.
--
-- The suggested fare is worked out here on the server from the pickup and drop-off points,
-- with the same numbers as src/lib/fares.ts, so the app cannot send a lower one to get around the limit.
-- If you change prices, change them in BOTH places.

create or replace function public.suggested_fare(lat1 double precision, lng1 double precision,
                                                lat2 double precision, lng2 double precision)
returns numeric language sql immutable as $$
  select case when lat1 is null or lng1 is null or lat2 is null or lng2 is null then null else
    ceil(greatest(
      50,                                           -- minimum fare (N$)
      25 + 9 * 1.3 * 2 * 6371 * asin(sqrt(          -- base N$25 + N$9/km, road factor 1.3
        power(sin(radians(lat2 - lat1) / 2), 2)
        + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)
      ))
    ) / 5) * 5                                      -- round up to N$5
  end;
$$;

-- Lowest offer allowed for a suggested fare: 70%, rounded up to a whole N$.
create or replace function public.minimum_offer(suggested numeric) returns numeric
language sql immutable as $$
  select case when suggested is null then 1 else ceil(suggested * 0.70) end;
$$;

-- On booking: replace whatever estimate the app sent with the server's own, then check the offer.
create or replace function public.check_offer_on_booking() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.fare_estimate := suggested_fare(new.pickup_lat, new.pickup_lng, new.dropoff_lat, new.dropoff_lng);
  if new.offered_fare < minimum_offer(new.fare_estimate) then
    raise exception 'The lowest offer for this trip is N$% (70%% of the suggested N$%)',
      minimum_offer(new.fare_estimate), new.fare_estimate::int;
  end if;
  return new;
end $$;

create trigger rides_check_offer before insert on public.rides
  for each row execute function public.check_offer_on_booking();

-- Changing the offer while waiting follows the same rule.
create or replace function public.change_offer(ride uuid, amount numeric) returns rides
language plpgsql security definer set search_path = public as $$
declare r rides;
begin
  if amount is null or amount <= 0 or amount > 5000 then raise exception 'Enter a fare between N$1 and N$5000'; end if;
  select * into r from rides where id = ride and rider_id = auth.uid() and status = 'requested';
  if r.id is null then raise exception 'You can change the fare only while looking for a driver'; end if;
  if amount < minimum_offer(r.fare_estimate) then
    raise exception 'The lowest offer for this trip is N$% (70%% of the suggested N$%)',
      minimum_offer(r.fare_estimate), r.fare_estimate::int;
  end if;
  update rides set offered_fare = amount where id = ride returning * into r;
  return r;
end $$;
