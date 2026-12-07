-- Women-only ride app: database schema for Supabase (free tier).
-- Run this once in the Supabase dashboard: SQL Editor > New query > paste > Run.
-- Then make yourself admin (see the bottom of this file).

-- ============ Tables ============

create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  full_name text not null,
  phone text not null,
  role text not null default 'rider' check (role in ('rider', 'driver', 'admin')),
  blocked boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.drivers (
  id uuid primary key references public.profiles on delete cascade,
  car_make text not null,
  car_colour text not null,
  plate text not null,
  permit_number text not null,
  permit_expiry date not null,
  prdp_expiry date not null,
  roadworthy_expiry date not null,
  insurance_expiry date not null,
  police_clearance_date date not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'suspended')),
  admin_note text,
  is_online boolean not null default false,
  lat double precision,
  lng double precision,
  location_at timestamptz,
  approved_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.rides (
  id uuid primary key default gen_random_uuid(),
  code text not null unique default upper(substr(md5(random()::text), 1, 6)),
  rider_id uuid not null references public.profiles on delete cascade,
  driver_id uuid references public.drivers,
  pickup_area text,
  pickup_text text not null,
  pickup_lat double precision,
  pickup_lng double precision,
  dropoff_area text,
  dropoff_text text not null,
  dropoff_lat double precision,
  dropoff_lng double precision,
  scheduled_at timestamptz,
  payment_method text not null check (payment_method in ('cash', 'eft', 'ewallet')),
  -- [{ "name": "Anna", "type": "woman" | "girl" | "man" | "boy" }]
  passengers jsonb not null,
  trusted_contact_name text,
  trusted_contact_phone text,
  notes text,
  status text not null default 'requested'
    check (status in ('requested', 'accepted', 'arrived', 'in_progress', 'completed', 'cancelled')),
  cancelled_by text check (cancelled_by in ('rider', 'driver', 'admin')),
  cancel_reason text,
  fare_estimate numeric(8, 2),             -- suggested fare from distance (guide only)
  offered_fare numeric(8, 2) not null check (offered_fare > 0), -- what the rider offers; she can raise it
  fare numeric(8, 2),                      -- agreed fare, set when she picks a driver's offer
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  constraint passengers_valid check (
    jsonb_typeof(passengers) = 'array'
    and jsonb_array_length(passengers) between 1 and 4
  )
);

-- Drivers respond to a request with a price: the rider's price or a counter-offer.
create table public.ride_offers (
  id uuid primary key default gen_random_uuid(),
  ride_id uuid not null references public.rides on delete cascade,
  driver_id uuid not null references public.drivers on delete cascade,
  amount numeric(8, 2) not null check (amount > 0),
  status text not null default 'pending' check (status in ('pending', 'chosen', 'declined', 'withdrawn')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (ride_id, driver_id)
);

create table public.push_tokens (
  token text primary key,
  user_id uuid not null references public.profiles on delete cascade,
  updated_at timestamptz not null default now()
);

create table public.incidents (
  id uuid primary key default gen_random_uuid(),
  ride_id uuid references public.rides on delete set null,
  reporter_id uuid not null references public.profiles on delete cascade,
  kind text not null check (kind in ('sos', 'report')),
  description text,
  lat double precision,
  lng double precision,
  resolved boolean not null default false,
  created_at timestamptz not null default now()
);

create index rides_status_idx on public.rides (status);
create index rides_rider_idx on public.rides (rider_id);
create index rides_driver_idx on public.rides (driver_id);

-- ============ Helpers ============

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'admin');
$$;

-- True for admins in the app, and for you in the Supabase SQL editor (no app user there).
create or replace function public.is_privileged() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is null or is_admin();
$$;

-- A driver may take rides only if approved AND every document is still valid today.
create or replace function public.driver_is_eligible(uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from drivers d join profiles p on p.id = d.id
    where d.id = uid and d.status = 'approved' and not p.blocked
      and d.permit_expiry >= current_date
      and d.prdp_expiry >= current_date
      and d.roadworthy_expiry >= current_date
      and d.insurance_expiry >= current_date
  );
$$;

-- Ride must have at least one adult woman; men and boys are only those the booker listed.
create or replace function public.passengers_ok(p jsonb) returns boolean
language sql immutable as $$
  select jsonb_typeof(p) = 'array'
    and jsonb_array_length(p) between 1 and 4
    and exists (select 1 from jsonb_array_elements(p) e where e->>'type' = 'woman')
    and not exists (
      select 1 from jsonb_array_elements(p) e
      where coalesce(trim(e->>'name'), '') = ''
         or e->>'type' not in ('woman', 'girl', 'man', 'boy')
    );
$$;

alter table public.rides add constraint passengers_rules check (public.passengers_ok(passengers));

-- New sign-ups get a profile. Nobody can make themselves admin from the app.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, full_name, phone, role)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', ''),
    coalesce(new.raw_user_meta_data->>'phone', ''),
    case when new.raw_user_meta_data->>'role' = 'driver' then 'driver' else 'rider' end
  );
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Drivers cannot approve themselves or change their own status.
create or replace function public.guard_driver_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not is_privileged() then
    if new.status is distinct from old.status
       or new.approved_at is distinct from old.approved_at
       or new.admin_note is distinct from old.admin_note then
      raise exception 'Only an admin can change driver approval';
    end if;
    -- Changing any document sends the driver back to review.
    if (new.permit_number, new.permit_expiry, new.prdp_expiry, new.roadworthy_expiry,
        new.insurance_expiry, new.police_clearance_date, new.plate)
       is distinct from
       (old.permit_number, old.permit_expiry, old.prdp_expiry, old.roadworthy_expiry,
        old.insurance_expiry, old.police_clearance_date, old.plate) then
      new.status := 'pending';
      new.approved_at := null;
      new.is_online := false;
    end if;
    if new.is_online and not driver_is_eligible(new.id) then
      raise exception 'You can go online only once approved and with valid documents';
    end if;
  else
    if new.status = 'approved' and old.status <> 'approved' then
      if new.permit_expiry < current_date or new.prdp_expiry < current_date
         or new.roadworthy_expiry < current_date or new.insurance_expiry < current_date then
        raise exception 'Cannot approve: a document has expired';
      end if;
      new.approved_at := now();
    end if;
    if new.status <> 'approved' then new.is_online := false; end if;
  end if;
  return new;
end $$;

create trigger drivers_guard before update on public.drivers
  for each row execute function public.guard_driver_update();

-- Profiles: users can edit their name and phone, not role or blocked.
create or replace function public.guard_profile_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not is_privileged() and (new.role is distinct from old.role or new.blocked is distinct from old.blocked) then
    raise exception 'Only an admin can change role or blocked status';
  end if;
  return new;
end $$;

create trigger profiles_guard before update on public.profiles
  for each row execute function public.guard_profile_update();

-- ============ Ride actions (the app calls these; direct updates are not allowed) ============

-- Driver offers to take a ride for an amount (the rider's offer or her own counter-offer).
create or replace function public.make_offer(ride uuid, amount numeric) returns ride_offers
language plpgsql security definer set search_path = public as $$
declare r rides; o ride_offers;
begin
  if not driver_is_eligible(auth.uid()) then
    raise exception 'Your account is not approved or a document has expired';
  end if;
  if exists (select 1 from rides where driver_id = auth.uid() and status in ('accepted', 'arrived', 'in_progress')) then
    raise exception 'Finish your current ride first';
  end if;
  select * into r from rides where id = ride;
  if r.id is null or r.status <> 'requested' then raise exception 'This ride was already taken or cancelled'; end if;
  if amount is null or amount <= 0 or amount > 5000 then raise exception 'Enter a fare between N$1 and N$5000'; end if;
  insert into ride_offers (ride_id, driver_id, amount) values (ride, auth.uid(), amount)
    on conflict (ride_id, driver_id) do update set amount = excluded.amount, status = 'pending', updated_at = now()
    returning * into o;
  return o;
end $$;

create or replace function public.withdraw_offer(offer uuid) returns ride_offers
language plpgsql security definer set search_path = public as $$
declare o ride_offers;
begin
  update ride_offers set status = 'withdrawn', updated_at = now()
    where id = offer and driver_id = auth.uid() and status = 'pending' returning * into o;
  if o.id is null then raise exception 'Offer not found'; end if;
  return o;
end $$;

-- Rider raises (or lowers) what she offers while still looking for a driver.
create or replace function public.change_offer(ride uuid, amount numeric) returns rides
language plpgsql security definer set search_path = public as $$
declare r rides;
begin
  if amount is null or amount <= 0 or amount > 5000 then raise exception 'Enter a fare between N$1 and N$5000'; end if;
  update rides set offered_fare = amount
    where id = ride and rider_id = auth.uid() and status = 'requested' returning * into r;
  if r.id is null then raise exception 'You can change the fare only while looking for a driver'; end if;
  return r;
end $$;

-- Rider picks a driver's offer: that driver gets the ride at that price.
create or replace function public.choose_offer(offer uuid) returns rides
language plpgsql security definer set search_path = public as $$
declare o ride_offers; r rides;
begin
  select * into o from ride_offers where id = offer and status = 'pending';
  if o.id is null then raise exception 'This offer is no longer available'; end if;
  select * into r from rides where id = o.ride_id and rider_id = auth.uid() and status = 'requested';
  if r.id is null then raise exception 'Ride not found or no longer open'; end if;
  if not driver_is_eligible(o.driver_id)
     or exists (select 1 from rides where driver_id = o.driver_id and status in ('accepted', 'arrived', 'in_progress')) then
    update ride_offers set status = 'withdrawn', updated_at = now() where id = o.id;
    raise exception 'That driver is no longer available. Please pick another offer.';
  end if;
  update ride_offers set status = case when id = o.id then 'chosen' else 'declined' end, updated_at = now()
    where ride_id = r.id and status = 'pending';
  -- The driver's other pending offers lapse, since she now has a ride.
  update ride_offers set status = 'withdrawn', updated_at = now()
    where driver_id = o.driver_id and status = 'pending' and ride_id <> r.id;
  update rides set driver_id = o.driver_id, fare = o.amount, status = 'accepted', accepted_at = now()
    where id = r.id returning * into r;
  return r;
end $$;

create or replace function public.advance_ride(ride uuid, new_status text, final_fare numeric default null) returns rides
language plpgsql security definer set search_path = public as $$
declare r rides;
begin
  select * into r from rides where id = ride and driver_id = auth.uid();
  if r.id is null then raise exception 'Not your ride'; end if;
  if not (
    (r.status = 'accepted' and new_status = 'arrived') or
    (r.status = 'arrived' and new_status = 'in_progress') or
    (r.status = 'in_progress' and new_status = 'completed')
  ) then raise exception 'Cannot go from % to %', r.status, new_status; end if;
  update rides set
    status = new_status,
    started_at = case when new_status = 'in_progress' then now() else started_at end,
    completed_at = case when new_status = 'completed' then now() else completed_at end,
    fare = coalesce(fare, final_fare)
  where id = ride returning * into r;
  return r;
end $$;

-- Rider cancels, or driver refuses (e.g. a passenger not listed on the booking).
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

-- ============ Row level security ============

alter table public.profiles enable row level security;
alter table public.drivers enable row level security;
alter table public.rides enable row level security;
alter table public.incidents enable row level security;
alter table public.ride_offers enable row level security;
alter table public.push_tokens enable row level security;

-- profiles
create policy "own profile" on profiles for select using (id = auth.uid() or is_admin());
create policy "see people on my rides" on profiles for select using (
  exists (select 1 from rides r where (r.rider_id = profiles.id and r.driver_id = auth.uid())
                                   or (r.driver_id = profiles.id and r.rider_id = auth.uid()))
);
create policy "eligible drivers see open ride requesters" on profiles for select using (
  driver_is_eligible(auth.uid())
  and exists (select 1 from rides r where r.rider_id = profiles.id and r.status = 'requested')
);
create policy "rider sees drivers who made her offers" on profiles for select using (
  exists (select 1 from ride_offers o join rides r on r.id = o.ride_id
          where o.driver_id = profiles.id and r.rider_id = auth.uid() and r.status = 'requested')
);
create policy "edit own profile" on profiles for update using (id = auth.uid() or is_admin());

-- drivers
create policy "driver reads own" on drivers for select using (id = auth.uid() or is_admin());
create policy "rider sees her driver" on drivers for select using (
  exists (select 1 from rides r where r.driver_id = drivers.id and r.rider_id = auth.uid()
          and r.status in ('accepted', 'arrived', 'in_progress', 'completed'))
);
create policy "rider sees drivers who made her offers" on drivers for select using (
  exists (select 1 from ride_offers o join rides r on r.id = o.ride_id
          where o.driver_id = drivers.id and r.rider_id = auth.uid() and r.status = 'requested')
);
create policy "driver applies" on drivers for insert with check (
  id = auth.uid() and status = 'pending'
  and exists (select 1 from profiles where id = auth.uid() and role = 'driver')
);
create policy "driver or admin updates" on drivers for update using (id = auth.uid() or is_admin());

-- rides
create policy "rider reads own rides" on rides for select using (rider_id = auth.uid());
create policy "driver reads open and own rides" on rides for select using (
  driver_id = auth.uid() or (status = 'requested' and driver_is_eligible(auth.uid()))
);
create policy "admin reads rides" on rides for select using (is_admin());
create policy "rider books" on rides for insert with check (
  rider_id = auth.uid() and status = 'requested' and driver_id is null and fare is null
  and exists (select 1 from profiles where id = auth.uid() and role = 'rider' and not blocked)
);

-- ride offers (changed only through make_offer / withdraw_offer / choose_offer)
create policy "rider sees offers on her rides" on ride_offers for select using (
  exists (select 1 from rides r where r.id = ride_offers.ride_id and r.rider_id = auth.uid())
);
create policy "driver sees own offers" on ride_offers for select using (driver_id = auth.uid() or is_admin());

-- push tokens: each person manages her own phone's token
create policy "own push tokens" on push_tokens for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- incidents
create policy "report on own ride" on incidents for insert with check (reporter_id = auth.uid());
create policy "read own reports" on incidents for select using (reporter_id = auth.uid() or is_admin());
create policy "admin resolves" on incidents for update using (is_admin());

-- ============ Realtime ============
alter publication supabase_realtime add table public.rides, public.drivers, public.incidents, public.ride_offers;

-- ============ Phone notifications (free: Expo push service, sent from the database) ============
-- Uses Supabase's built-in pg_net extension to call Expo's push API. If a phone has no token
-- (e.g. web preview), nothing is sent. A failed send never blocks a booking.
create extension if not exists pg_net;

create or replace function public.push(users uuid[], title text, body text, data jsonb default '{}') returns void
language plpgsql security definer set search_path = public as $$
declare msgs jsonb;
begin
  select jsonb_agg(jsonb_build_object('to', t.token, 'title', title, 'body', body, 'data', data, 'sound', 'default', 'channelId', 'rides'))
    into msgs from push_tokens t where t.user_id = any(users);
  if msgs is null then return; end if;
  perform net.http_post(
    url := 'https://exp.host/--/api/v2/push/send',
    body := msgs,
    headers := '{"Content-Type": "application/json", "Accept": "application/json"}'::jsonb
  );
exception when others then
  raise warning 'push failed: %', sqlerrm;
end $$;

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

create trigger rides_notify after insert or update on public.rides
  for each row execute function public.notify_ride_change();

create or replace function public.notify_offer() returns trigger
language plpgsql security definer set search_path = public as $$
declare r rides; who text;
begin
  if new.status <> 'pending' then return new; end if;
  select * into r from rides where id = new.ride_id;
  select full_name into who from profiles where id = new.driver_id;
  perform push(array[r.rider_id], 'New offer for your ride',
    case when new.amount = r.offered_fare then format('%s will take it for your price, N$%s', who, new.amount::int)
         else format('%s offers N$%s', who, new.amount::int) end,
    jsonb_build_object('ride', r.id, 'screen', 'ride'));
  return new;
end $$;

create trigger offers_notify after insert or update of amount, status on public.ride_offers
  for each row execute function public.notify_offer();

create or replace function public.notify_sos() returns trigger
language plpgsql security definer set search_path = public as $$
declare who text;
begin
  if new.kind = 'sos' then
    select full_name into who from profiles where id = new.reporter_id;
    perform push(array(select id from profiles where role = 'admin'), 'SOS', format('%s needs help. Open the app now.', who),
      jsonb_build_object('screen', 'admin'));
  end if;
  return new;
end $$;

create trigger incidents_notify after insert on public.incidents
  for each row execute function public.notify_sos();

-- ============ Make yourself admin ============
-- 1. Sign up in the app with your own email.
-- 2. Run:  update public.profiles set role = 'admin' where id = (select id from auth.users where email = 'YOUR_EMAIL');
