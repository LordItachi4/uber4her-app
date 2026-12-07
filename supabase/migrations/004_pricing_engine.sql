-- ============================================================================================
-- Pricing and negotiation engine
-- Run AFTER schema.sql, 002 and 003 (SQL Editor > New query > paste > Run).
--
-- * public.pricing_config: ONE row of prices and rules, edited by admins in the app. Takes effect
--   immediately; every change is copied to pricing_config_history.
-- * price_quote(): the fare formula (same as src/pricing/engine.ts).
-- * quote_trip(): API endpoint. Prices a trip from two points, stores the quote for 15 minutes.
-- * Booking must use a fresh quote; offers are checked against its minimum and maximum.
-- * make_offer / pass_ride / decline_offer / choose_offer / change_offer: negotiation endpoints.
-- * Agreed fare is locked; propose_fare_change + respond_fare_change change it only if both agree.
-- * negotiation_events: audit trail of every step.
-- Replaces the flat 70% rule from 003.
-- ============================================================================================

-- ---------- Pricing configuration ----------
create table public.pricing_config (
  id int primary key default 1 check (id = 1),
  version int not null default 1,
  currency text not null default 'N$',
  base_fare numeric not null default 20 check (base_fare >= 0),
  per_km numeric not null default 8 check (per_km >= 0),
  per_min numeric not null default 1.5 check (per_min >= 0),
  min_fare numeric not null default 40 check (min_fare > 0),
  min_base numeric not null default 12 check (min_base >= 0),
  min_per_km numeric not null default 5.5 check (min_per_km >= 0),
  min_per_min numeric not null default 0.9 check (min_per_min >= 0),
  round_to numeric not null default 5 check (round_to > 0),
  road_factor numeric not null default 1.3 check (road_factor >= 1),
  avg_speed_kmh numeric not null default 32 check (avg_speed_kmh > 0),
  peak_windows jsonb not null default
    '[{"days":[1,2,3,4,5],"start":"06:30","end":"08:30"},{"days":[1,2,3,4,5],"start":"16:30","end":"18:30"}]',
  peak_multiplier numeric not null default 1.2 check (peak_multiplier >= 1),
  night_start text not null default '22:00',
  night_end text not null default '05:00',
  night_multiplier numeric not null default 1.15 check (night_multiplier >= 1),
  weekend_multiplier numeric not null default 1.05 check (weekend_multiplier >= 1),
  demand_step numeric not null default 0.1 check (demand_step >= 0),
  demand_cap numeric not null default 1.3 check (demand_cap >= 1),
  low_demand_ratio numeric not null default 0.3 check (low_demand_ratio >= 0),
  low_demand_multiplier numeric not null default 0.95 check (low_demand_multiplier between 0.5 and 1),
  low_supply_drivers int not null default 3 check (low_supply_drivers >= 0),
  low_supply_multiplier numeric not null default 1.1 check (low_supply_multiplier >= 1),
  traffic_level text not null default 'none' check (traffic_level in ('none', 'moderate', 'heavy')),
  traffic_moderate numeric not null default 1.25 check (traffic_moderate >= 1),
  traffic_heavy numeric not null default 1.5 check (traffic_heavy >= 1),
  min_multiplier numeric not null default 0.9 check (min_multiplier between 0.5 and 1),
  max_multiplier numeric not null default 1.5 check (max_multiplier between 1 and 3),
  commission_pct numeric not null default 10 check (commission_pct between 0 and 50),
  max_offer_multiplier numeric not null default 3 check (max_offer_multiplier >= 1),
  max_counter_multiplier numeric not null default 2 check (max_counter_multiplier >= 1),
  max_counters_per_driver int not null default 3 check (max_counters_per_driver >= 1),
  max_offer_changes int not null default 5 check (max_offer_changes >= 0),
  quote_valid_minutes int not null default 15 check (quote_valid_minutes between 1 and 120),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles
);
insert into public.pricing_config (id) values (1);

create table public.pricing_config_history (
  id bigserial primary key,
  version int not null,
  settings jsonb not null,
  changed_by uuid,
  changed_at timestamptz not null default now()
);
insert into public.pricing_config_history (version, settings) select version, to_jsonb(c) from pricing_config c;

create or replace function public.pricing_config_versioning() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.version := old.version + 1;
  new.updated_at := now();
  new.updated_by := auth.uid();
  insert into pricing_config_history (version, settings, changed_by) values (new.version, to_jsonb(new), auth.uid());
  return new;
end $$;
create trigger pricing_config_version before update on public.pricing_config
  for each row execute function public.pricing_config_versioning();

alter table public.pricing_config enable row level security;
alter table public.pricing_config_history enable row level security;
create policy "everyone signed in reads pricing" on pricing_config for select using (auth.uid() is not null);
create policy "admins edit pricing" on pricing_config for update using (is_admin()) with check (is_admin());
create policy "admins read pricing history" on pricing_config_history for select using (is_admin());

-- ---------- Formula ----------
create or replace function public.round_up(v numeric, step numeric) returns numeric
language sql immutable as $$ select ceil(round(v / step, 9)) * step $$;

create or replace function public.in_window(m int, s text, e text) returns boolean
language sql immutable as $$
  select case when split_part(s, ':', 1)::int * 60 + split_part(s, ':', 2)::int
                  <= split_part(e, ':', 1)::int * 60 + split_part(e, ':', 2)::int
    then m >= split_part(s, ':', 1)::int * 60 + split_part(s, ':', 2)::int
     and m <  split_part(e, ':', 1)::int * 60 + split_part(e, ':', 2)::int
    else m >= split_part(s, ':', 1)::int * 60 + split_part(s, ':', 2)::int
      or m <  split_part(e, ':', 1)::int * 60 + split_part(e, ':', 2)::int
  end
$$;

-- Fare for a given distance, duration, time and market. Returns the full breakdown as JSON.
-- Mirrors calculateFare() in src/pricing/engine.ts.
create or replace function public.price_quote(km numeric, minutes numeric, at timestamptz,
                                              open_requests int, online_drivers int)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  c pricing_config;
  local_ts timestamp := at at time zone 'Africa/Windhoek';
  dow int := extract(dow from local_ts);
  mins int := extract(hour from local_ts) * 60 + extract(minute from local_ts);
  adj jsonb := '[]';
  time_reason text; time_mult numeric := 0;
  ratio numeric; mult numeric := 1; base numeric; minimum numeric; recommended numeric;
begin
  select * into c from pricing_config where id = 1;

  -- time of day: highest single factor
  if exists (select 1 from jsonb_array_elements(c.peak_windows) w
             where (w->'days') @> to_jsonb(dow) and in_window(mins, w->>'start', w->>'end')) then
    time_reason := 'Peak hours'; time_mult := c.peak_multiplier;
  end if;
  if in_window(mins, c.night_start, c.night_end) and c.night_multiplier > time_mult then
    time_reason := 'Night'; time_mult := c.night_multiplier;
  end if;
  if dow in (0, 6) and c.weekend_multiplier > time_mult then
    time_reason := 'Weekend'; time_mult := c.weekend_multiplier;
  end if;
  if time_reason is not null then
    adj := adj || jsonb_build_object('reason', time_reason, 'multiplier', time_mult);
    mult := mult * time_mult;
  end if;

  -- demand
  ratio := open_requests::numeric / greatest(online_drivers, 1);
  if ratio > 1 then
    adj := adj || jsonb_build_object('reason', 'High demand', 'multiplier', least(c.demand_cap, 1 + c.demand_step * (ratio - 1)));
    mult := mult * least(c.demand_cap, 1 + c.demand_step * (ratio - 1));
  elsif ratio < c.low_demand_ratio and online_drivers >= c.low_supply_drivers then
    adj := adj || jsonb_build_object('reason', 'Low demand', 'multiplier', c.low_demand_multiplier);
    mult := mult * c.low_demand_multiplier;
  end if;

  -- driver availability
  if online_drivers < c.low_supply_drivers then
    adj := adj || jsonb_build_object('reason', 'Few drivers available', 'multiplier', c.low_supply_multiplier);
    mult := mult * c.low_supply_multiplier;
  end if;

  mult := round(least(c.max_multiplier, greatest(c.min_multiplier, mult)), 2);
  base := c.base_fare + km * c.per_km + minutes * c.per_min;
  minimum := round_up(greatest(c.min_fare, c.min_base + km * c.min_per_km + minutes * c.min_per_min), c.round_to);
  recommended := greatest(minimum, round_up(base * mult, c.round_to));

  return jsonb_build_object(
    'distance_km', round(km, 2), 'duration_min', round(minutes, 2), 'base_price', round(base, 2),
    'multiplier', mult, 'adjustments', adj,
    'recommended', recommended, 'minimum', minimum,
    'max_offer', round_up(recommended * c.max_offer_multiplier, c.round_to),
    'max_counter', round_up(recommended * c.max_counter_multiplier, c.round_to),
    'config_version', c.version);
end $$;

-- ---------- Quotes (API: rpc/quote_trip) ----------
create table public.fare_quotes (
  id uuid primary key default gen_random_uuid(),
  rider_id uuid not null references public.profiles on delete cascade,
  pickup_lat double precision not null, pickup_lng double precision not null,
  dropoff_lat double precision not null, dropoff_lng double precision not null,
  distance_km numeric not null, duration_min numeric not null,
  multiplier numeric not null, adjustments jsonb not null,
  recommended numeric not null, minimum numeric not null,
  max_offer numeric not null, max_counter numeric not null,
  config_version int not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
alter table public.fare_quotes enable row level security;
create policy "rider reads own quotes" on fare_quotes for select using (rider_id = auth.uid() or is_admin());

create or replace function public.market_now(out open_requests int, out online_drivers int)
language sql stable security definer set search_path = public as $$
  select (select count(*)::int from rides where status = 'requested' and created_at > now() - interval '15 minutes'),
         (select count(*)::int from drivers d where d.is_online and driver_is_eligible(d.id));
$$;

create or replace function public.quote_trip(pickup_lat double precision, pickup_lng double precision,
                                             dropoff_lat double precision, dropoff_lng double precision)
returns fare_quotes language plpgsql security definer set search_path = public as $$
declare c pricing_config; km numeric; mins numeric; m record; q jsonb; out_row fare_quotes;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if pickup_lat is null or dropoff_lat is null then raise exception 'Choose a pickup and a drop-off'; end if;
  select * into c from pricing_config where id = 1;
  km := round((2 * 6371 * asin(sqrt(
          power(sin(radians(dropoff_lat - pickup_lat) / 2), 2)
          + cos(radians(pickup_lat)) * cos(radians(dropoff_lat)) * power(sin(radians(dropoff_lng - pickup_lng) / 2), 2)
        )) * c.road_factor)::numeric, 2);
  if km < 0.2 then raise exception 'Pickup and drop-off are too close together'; end if;
  if km > 300 then raise exception 'This trip is too long for the service area'; end if;
  mins := round(km / c.avg_speed_kmh * 60
          * case c.traffic_level when 'heavy' then c.traffic_heavy when 'moderate' then c.traffic_moderate else 1 end, 2);
  select * into m from market_now();
  q := price_quote(km, mins, now(), m.open_requests, m.online_drivers);
  insert into fare_quotes (rider_id, pickup_lat, pickup_lng, dropoff_lat, dropoff_lng, distance_km, duration_min,
                           multiplier, adjustments, recommended, minimum, max_offer, max_counter, config_version, expires_at)
  values (auth.uid(), pickup_lat, pickup_lng, dropoff_lat, dropoff_lng, km, mins,
          (q->>'multiplier')::numeric, q->'adjustments', (q->>'recommended')::numeric, (q->>'minimum')::numeric,
          (q->>'max_offer')::numeric, (q->>'max_counter')::numeric, c.version, now() + make_interval(mins => c.quote_valid_minutes))
  returning * into out_row;
  return out_row;
end $$;

-- ---------- Ride, driver and offer columns ----------
alter table public.rides
  add column quote_id uuid references public.fare_quotes,
  add column recommended_fare numeric,
  add column minimum_fare numeric,
  add column max_offer numeric,
  add column max_counter numeric,
  add column distance_km numeric,
  add column duration_min numeric,
  add column price_multiplier numeric,
  add column commission_pct numeric,
  add column driver_earnings numeric,
  add column offer_changes int not null default 0;

alter table public.drivers add column min_fare numeric check (min_fare is null or (min_fare > 0 and min_fare <= 2000));

alter table public.ride_offers drop constraint ride_offers_status_check;
alter table public.ride_offers add constraint ride_offers_status_check
  check (status in ('pending', 'chosen', 'declined', 'withdrawn', 'rejected'));
alter table public.ride_offers add column counter_count int not null default 0;

-- ---------- Audit trail ----------
create table public.negotiation_events (
  id bigserial primary key,
  ride_id uuid not null references public.rides on delete cascade,
  actor_id uuid,
  actor_role text not null check (actor_role in ('rider', 'driver', 'admin', 'system')),
  action text not null check (action in (
    'requested', 'offer_changed', 'driver_accepted', 'driver_countered', 'driver_passed', 'driver_withdrew',
    'rider_declined', 'rider_accepted', 'fare_agreed', 'fare_change_proposed', 'fare_change_accepted',
    'fare_change_rejected', 'cancelled')),
  amount numeric,
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index negotiation_events_ride_idx on public.negotiation_events (ride_id, created_at);
alter table public.negotiation_events enable row level security;
create policy "parties and admins read negotiation history" on negotiation_events for select using (
  is_admin() or actor_id = auth.uid()
  or exists (select 1 from rides r where r.id = negotiation_events.ride_id and (r.rider_id = auth.uid() or r.driver_id = auth.uid()))
);
-- Insert-only, through log_event(). No update or delete policy, so history cannot be edited.

create or replace function public.log_event(ride uuid, role text, action text, amount numeric default null, details jsonb default '{}')
returns void language sql security definer set search_path = public as $$
  insert into negotiation_events (ride_id, actor_id, actor_role, action, amount, details)
  values (ride, auth.uid(), role, action, amount, details);
$$;
revoke execute on function public.log_event(uuid, text, text, numeric, jsonb) from public, authenticated;

-- ---------- Booking uses a fresh quote ----------
drop trigger if exists rides_check_offer on public.rides;

create or replace function public.check_booking_quote() returns trigger
language plpgsql security definer set search_path = public as $$
declare q fare_quotes;
begin
  select * into q from fare_quotes where id = new.quote_id;
  if q.id is null or q.rider_id <> new.rider_id then raise exception 'Get a price for this trip first'; end if;
  if q.expires_at < now() then raise exception 'This price has expired. Please check the price again.'; end if;
  if abs(q.pickup_lat - new.pickup_lat) > 1e-6 or abs(q.pickup_lng - new.pickup_lng) > 1e-6
     or abs(q.dropoff_lat - new.dropoff_lat) > 1e-6 or abs(q.dropoff_lng - new.dropoff_lng) > 1e-6 then
    raise exception 'Pickup or drop-off changed. Please check the price again.';
  end if;
  -- Prices come from the quote, never from the app.
  new.recommended_fare := q.recommended; new.fare_estimate := q.recommended;
  new.minimum_fare := q.minimum; new.max_offer := q.max_offer; new.max_counter := q.max_counter;
  new.distance_km := q.distance_km; new.duration_min := q.duration_min; new.price_multiplier := q.multiplier;
  if new.offered_fare < q.minimum then
    raise exception 'Your offer is too low. The lowest offer for this trip is N$%.', q.minimum::int;
  end if;
  if new.offered_fare > q.max_offer then
    raise exception 'The highest offer for this trip is N$%.', q.max_offer::int;
  end if;
  return new;
end $$;
create trigger rides_check_quote before insert on public.rides
  for each row execute function public.check_booking_quote();

create or replace function public.log_booking() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform log_event(new.id, 'rider', 'requested', new.offered_fare,
    jsonb_build_object('recommended', new.recommended_fare, 'minimum', new.minimum_fare, 'quote_id', new.quote_id));
  return new;
end $$;
create trigger rides_log_booking after insert on public.rides
  for each row execute function public.log_booking();

-- ---------- Agreed fare is locked ----------
create or replace function public.lock_agreed_fare() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.fare is not null and new.fare is distinct from old.fare
     and coalesce(current_setting('app.fare_change', true), 'off') <> 'on' then
    raise exception 'The agreed fare can only change if rider and driver both agree';
  end if;
  return new;
end $$;
create trigger rides_lock_fare before update on public.rides
  for each row execute function public.lock_agreed_fare();

-- ---------- Negotiation endpoints ----------

-- Rider changes her offer while waiting (within limits, a limited number of times).
create or replace function public.change_offer(ride uuid, amount numeric) returns rides
language plpgsql security definer set search_path = public as $$
declare r rides; c pricing_config;
begin
  select * into c from pricing_config where id = 1;
  select * into r from rides where id = ride and rider_id = auth.uid() and status = 'requested' for update;
  if r.id is null then raise exception 'You can change the fare only while looking for a driver'; end if;
  if amount is null or amount <= 0 then raise exception 'Enter your offer in N$'; end if;
  if amount < r.minimum_fare then raise exception 'Your offer is too low. The lowest offer for this trip is N$%.', r.minimum_fare::int; end if;
  if amount > r.max_offer then raise exception 'The highest offer for this trip is N$%.', r.max_offer::int; end if;
  if r.offer_changes >= c.max_offer_changes then raise exception 'You have changed your offer the maximum number of times'; end if;
  update rides set offered_fare = amount, offer_changes = offer_changes + 1 where id = ride returning * into r;
  perform log_event(ride, 'rider', 'offer_changed', amount);
  return r;
end $$;

-- Driver accepts the rider's price (amount = offer) or counters (any other amount).
create or replace function public.make_offer(ride uuid, amount numeric) returns ride_offers
language plpgsql security definer set search_path = public as $$
declare r rides; o ride_offers; c pricing_config; floor_amt numeric; dmin numeric; is_counter boolean;
begin
  select * into c from pricing_config where id = 1;
  if not driver_is_eligible(auth.uid()) then raise exception 'Your account is not approved or a document has expired'; end if;
  if exists (select 1 from rides where driver_id = auth.uid() and status in ('accepted', 'arrived', 'in_progress')) then
    raise exception 'Finish your current ride first';
  end if;
  select * into r from rides where id = ride;
  if r.id is null or r.status <> 'requested' then raise exception 'This ride was already taken or cancelled'; end if;
  select min_fare into dmin from drivers where id = auth.uid();
  floor_amt := greatest(coalesce(r.minimum_fare, 1), coalesce(dmin, 0));
  is_counter := amount is distinct from r.offered_fare;
  select * into o from ride_offers where ride_id = ride and driver_id = auth.uid();

  if not is_counter then
    if r.offered_fare < floor_amt then
      raise exception 'This offer is below your minimum of N$%. Send a counteroffer or pass.', floor_amt::int;
    end if;
  else
    if amount is null or amount <= 0 then raise exception 'Enter your price in N$'; end if;
    if amount < floor_amt then raise exception 'Your price must be at least N$%.', floor_amt::int; end if;
    if r.max_counter is not null and amount > r.max_counter then
      raise exception 'The highest counteroffer for this trip is N$%.', r.max_counter::int;
    end if;
    if coalesce(o.counter_count, 0) >= c.max_counters_per_driver then
      raise exception 'You have sent the maximum number of counteroffers for this ride';
    end if;
  end if;

  insert into ride_offers (ride_id, driver_id, amount, counter_count)
    values (ride, auth.uid(), coalesce(amount, r.offered_fare), case when is_counter then 1 else 0 end)
  on conflict (ride_id, driver_id) do update
    set amount = excluded.amount, status = 'pending', updated_at = now(),
        counter_count = ride_offers.counter_count + case when is_counter then 1 else 0 end
  returning * into o;
  perform log_event(ride, 'driver', case when is_counter then 'driver_countered' else 'driver_accepted' end, o.amount,
                    jsonb_build_object('offer_id', o.id, 'rider_offer', r.offered_fare));
  return o;
end $$;

-- Driver passes on (rejects) a request; it disappears from her list.
create or replace function public.pass_ride(ride uuid) returns ride_offers
language plpgsql security definer set search_path = public as $$
declare r rides; o ride_offers;
begin
  select * into r from rides where id = ride and status = 'requested';
  if r.id is null then raise exception 'This ride is no longer open'; end if;
  if not driver_is_eligible(auth.uid()) then raise exception 'Not allowed'; end if;
  insert into ride_offers (ride_id, driver_id, amount, status) values (ride, auth.uid(), r.offered_fare, 'rejected')
  on conflict (ride_id, driver_id) do update set status = 'rejected', updated_at = now()
  returning * into o;
  perform log_event(ride, 'driver', 'driver_passed', r.offered_fare);
  return o;
end $$;

create or replace function public.withdraw_offer(offer uuid) returns ride_offers
language plpgsql security definer set search_path = public as $$
declare o ride_offers;
begin
  update ride_offers set status = 'withdrawn', updated_at = now()
    where id = offer and driver_id = auth.uid() and status = 'pending' returning * into o;
  if o.id is null then raise exception 'Offer not found'; end if;
  perform log_event(o.ride_id, 'driver', 'driver_withdrew', o.amount);
  return o;
end $$;

-- Rider declines a driver's counteroffer (the driver may counter again, within her limit).
create or replace function public.decline_offer(offer uuid) returns ride_offers
language plpgsql security definer set search_path = public as $$
declare o ride_offers;
begin
  update ride_offers o2 set status = 'declined', updated_at = now()
    from rides r
    where o2.id = offer and o2.status = 'pending' and r.id = o2.ride_id and r.rider_id = auth.uid() and r.status = 'requested'
    returning o2.* into o;
  if o.id is null then raise exception 'Offer not found'; end if;
  perform log_event(o.ride_id, 'rider', 'rider_declined', o.amount, jsonb_build_object('offer_id', o.id, 'driver_id', o.driver_id));
  return o;
end $$;

-- Rider accepts an offer: that driver gets the ride at that price, which is then locked.
create or replace function public.choose_offer(offer uuid) returns rides
language plpgsql security definer set search_path = public as $$
declare o ride_offers; r rides; c pricing_config;
begin
  select * into c from pricing_config where id = 1;
  select * into o from ride_offers where id = offer and status = 'pending';
  if o.id is null then raise exception 'This offer is no longer available'; end if;
  select * into r from rides where id = o.ride_id and rider_id = auth.uid() and status = 'requested' for update;
  if r.id is null then raise exception 'Ride not found or no longer open'; end if;
  if o.amount < coalesce(r.minimum_fare, 0) then raise exception 'This offer is below the minimum fare'; end if;
  if not driver_is_eligible(o.driver_id)
     or exists (select 1 from rides where driver_id = o.driver_id and status in ('accepted', 'arrived', 'in_progress')) then
    update ride_offers set status = 'withdrawn', updated_at = now() where id = o.id;
    raise exception 'That driver is no longer available. Please pick another offer.';
  end if;
  update ride_offers set status = case when id = o.id then 'chosen' else 'declined' end, updated_at = now()
    where ride_id = r.id and status = 'pending';
  update ride_offers set status = 'withdrawn', updated_at = now()
    where driver_id = o.driver_id and status = 'pending' and ride_id <> r.id;
  update rides set driver_id = o.driver_id, fare = o.amount, status = 'accepted', accepted_at = now(),
                   commission_pct = c.commission_pct, driver_earnings = round(o.amount * (1 - c.commission_pct / 100), 2)
    where id = r.id returning * into r;
  perform log_event(r.id, 'rider', 'rider_accepted', o.amount, jsonb_build_object('offer_id', o.id, 'driver_id', o.driver_id));
  perform log_event(r.id, 'system', 'fare_agreed', o.amount,
                    jsonb_build_object('commission_pct', c.commission_pct, 'driver_earnings', r.driver_earnings));
  return r;
end $$;

-- ---------- Changing an agreed fare (both must agree) ----------
create table public.fare_change_requests (
  id uuid primary key default gen_random_uuid(),
  ride_id uuid not null references public.rides on delete cascade,
  proposed_by uuid not null references public.profiles,
  amount numeric not null check (amount > 0),
  reason text not null check (char_length(reason) between 3 and 300),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected', 'cancelled')),
  created_at timestamptz not null default now(),
  responded_at timestamptz
);
alter table public.fare_change_requests enable row level security;
create policy "parties read fare changes" on fare_change_requests for select using (
  is_admin() or exists (select 1 from rides r where r.id = fare_change_requests.ride_id and (r.rider_id = auth.uid() or r.driver_id = auth.uid()))
);

create or replace function public.propose_fare_change(ride uuid, amount numeric, reason text) returns fare_change_requests
language plpgsql security definer set search_path = public as $$
declare r rides; f fare_change_requests; role text;
begin
  select * into r from rides where id = ride and status in ('accepted', 'arrived', 'in_progress');
  if r.id is null then raise exception 'You can propose a new fare only during an active ride'; end if;
  role := case when r.rider_id = auth.uid() then 'rider' when r.driver_id = auth.uid() then 'driver' end;
  if role is null then raise exception 'Not your ride'; end if;
  if amount < coalesce(r.minimum_fare, 1) then raise exception 'The fare cannot be below N$%.', r.minimum_fare::int; end if;
  if amount = r.fare then raise exception 'That is already the agreed fare'; end if;
  if exists (select 1 from fare_change_requests where ride_id = ride and status = 'pending') then
    raise exception 'There is already a fare change waiting for an answer';
  end if;
  insert into fare_change_requests (ride_id, proposed_by, amount, reason) values (ride, auth.uid(), amount, trim(reason)) returning * into f;
  perform log_event(ride, role, 'fare_change_proposed', amount, jsonb_build_object('request_id', f.id, 'from', r.fare, 'reason', f.reason));
  return f;
end $$;

create or replace function public.respond_fare_change(request uuid, accept boolean) returns fare_change_requests
language plpgsql security definer set search_path = public as $$
declare f fare_change_requests; r rides; c pricing_config; role text;
begin
  select * into c from pricing_config where id = 1;
  select * into f from fare_change_requests where id = request and status = 'pending' for update;
  if f.id is null then raise exception 'Request not found'; end if;
  select * into r from rides where id = f.ride_id;
  role := case when r.rider_id = auth.uid() then 'rider' when r.driver_id = auth.uid() then 'driver' end;
  if role is null or f.proposed_by = auth.uid() then raise exception 'Only the other person on this ride can answer'; end if;
  update fare_change_requests set status = case when accept then 'accepted' else 'rejected' end, responded_at = now()
    where id = request returning * into f;
  if accept then
    perform set_config('app.fare_change', 'on', true);
    update rides set fare = f.amount, driver_earnings = round(f.amount * (1 - coalesce(commission_pct, c.commission_pct) / 100), 2)
      where id = r.id;
    perform set_config('app.fare_change', 'off', true);
  end if;
  perform log_event(r.id, role, case when accept then 'fare_change_accepted' else 'fare_change_rejected' end, f.amount,
                    jsonb_build_object('request_id', f.id, 'previous', r.fare));
  return f;
end $$;

-- Cancellations are part of the history too.
create or replace function public.log_cancel() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'cancelled' and old.status <> 'cancelled' then
    perform log_event(new.id, coalesce(new.cancelled_by, 'system'), 'cancelled', null, jsonb_build_object('reason', new.cancel_reason));
  end if;
  return new;
end $$;
create trigger rides_log_cancel after update of status on public.rides
  for each row execute function public.log_cancel();

-- Live updates for the new tables.
alter publication supabase_realtime add table public.pricing_config, public.fare_change_requests;
