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
  pickup_text text not null,
  pickup_lat double precision,
  pickup_lng double precision,
  dropoff_text text not null,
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
  fare numeric(8, 2),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  constraint passengers_valid check (
    jsonb_typeof(passengers) = 'array'
    and jsonb_array_length(passengers) between 1 and 4
  )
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

create or replace function public.accept_ride(ride uuid) returns rides
language plpgsql security definer set search_path = public as $$
declare r rides;
begin
  if not driver_is_eligible(auth.uid()) then
    raise exception 'Your account is not approved or a document has expired';
  end if;
  if exists (select 1 from rides where driver_id = auth.uid() and status in ('accepted', 'arrived', 'in_progress')) then
    raise exception 'Finish your current ride first';
  end if;
  update rides set driver_id = auth.uid(), status = 'accepted', accepted_at = now()
    where id = ride and status = 'requested' returning * into r;
  if r.id is null then raise exception 'This ride was already taken or cancelled'; end if;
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
    fare = coalesce(final_fare, fare)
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
create policy "edit own profile" on profiles for update using (id = auth.uid() or is_admin());

-- drivers
create policy "driver reads own" on drivers for select using (id = auth.uid() or is_admin());
create policy "rider sees her driver" on drivers for select using (
  exists (select 1 from rides r where r.driver_id = drivers.id and r.rider_id = auth.uid()
          and r.status in ('accepted', 'arrived', 'in_progress', 'completed'))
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
  rider_id = auth.uid() and status = 'requested' and driver_id is null
  and exists (select 1 from profiles where id = auth.uid() and role = 'rider' and not blocked)
);

-- incidents
create policy "report on own ride" on incidents for insert with check (reporter_id = auth.uid());
create policy "read own reports" on incidents for select using (reporter_id = auth.uid() or is_admin());
create policy "admin resolves" on incidents for update using (is_admin());

-- ============ Realtime ============
alter publication supabase_realtime add table public.rides, public.drivers, public.incidents;

-- ============ Make yourself admin ============
-- 1. Sign up in the app with your own email.
-- 2. Run:  update public.profiles set role = 'admin' where id = (select id from auth.users where email = 'YOUR_EMAIL');
