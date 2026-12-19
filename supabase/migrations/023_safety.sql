-- ============================================================================================
-- Task D2: Safety for drivers and riders (also closes audit Task 2.2, "truthful SOS").
-- Run AFTER 022_admin_analytics.sql.
--
-- * emergency_contacts         up to 3 per person; only the owner reads or changes them.
-- * raise_sos(ride, lat, lng, accuracy)
--                              creates the SOS incident for a ride she belongs to (or no ride) and returns its
--                              id, so the phone only says "received" when it really was. A second press within
--                              60 seconds returns the same incident. The A4 trigger (notify_sos) pushes safety admins.
-- * sos_update(incident, message)
--                              "I am safe now" or a short message, added to her own open SOS case timeline.
-- * report_incident(ride, category, details)
--                              a non-emergency report on her own ride; at most 5 an hour.
-- * trip_shares, create_trip_share(ride), revoke_trip_share(share), trip_share_view(token)
--                              a private link to a live trip. The token is random and stored only as a hash.
--                              The link ends with the trip, after 12 hours, or when revoked. The view works
--                              without signing in and shows no phone numbers, full names or exact addresses.
-- * safety_events              append-only log of SOS, safe messages, share links and reports. No API reads.
-- * incidents insert rule      narrowed to her own ride (audit S-17). Kept, so SOS from phones that have not
--                              updated yet still reaches the team.
-- Undo: supabase/rollback/023_safety_down.sql
-- ============================================================================================

-- ---------- Emergency contacts ----------
create table if not exists public.emergency_contacts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles on delete cascade default auth.uid(),
  name text not null check (char_length(trim(name)) between 1 and 60),
  phone text not null check (phone ~ '^\+?[0-9][0-9 ]{6,18}[0-9]$'),
  relationship text check (relationship is null or char_length(relationship) <= 40),
  created_at timestamptz not null default now()
);
create index if not exists emergency_contacts_owner_idx on public.emergency_contacts (owner_id);
alter table public.emergency_contacts enable row level security;
drop policy if exists "own emergency contacts" on public.emergency_contacts;
create policy "own emergency contacts" on public.emergency_contacts for all
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- At most 3 each.
create or replace function public.emergency_contacts_limit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from emergency_contacts where owner_id = new.owner_id and id <> new.id) >= 3 then
    raise exception 'You can save up to 3 emergency contacts';
  end if;
  return new;
end $$;
drop trigger if exists emergency_contacts_limit on public.emergency_contacts;
create trigger emergency_contacts_limit before insert or update on public.emergency_contacts
  for each row execute function public.emergency_contacts_limit();

revoke all on public.emergency_contacts from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on public.emergency_contacts from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'grant select, insert, update, delete on public.emergency_contacts to authenticated';
  end if;
end $$;

-- ---------- Safety event log (append only, no API reads) ----------
create table if not exists public.safety_events (
  id bigserial primary key,
  user_id uuid references public.profiles on delete set null,
  role text,
  event text not null check (event in ('sos', 'sos_repeat', 'sos_update', 'report', 'share_created', 'share_revoked')),
  ride_id uuid references public.rides on delete set null,
  incident_id uuid references public.incidents on delete set null,
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists safety_events_user_idx on public.safety_events (user_id, created_at desc);
alter table public.safety_events enable row level security;
-- No rules = nobody reads or writes it through the API; only the functions below write it.

-- Only an account, ride or incident being deleted may touch a row: it clears that link and nothing else.
create or replace function public.safety_events_append_only() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE'
     and (new.id, new.role, new.event, new.details, new.created_at) is not distinct from (old.id, old.role, old.event, old.details, old.created_at)
     and (new.user_id is null or new.user_id = old.user_id)
     and (new.ride_id is null or new.ride_id = old.ride_id)
     and (new.incident_id is null or new.incident_id = old.incident_id) then
    return new;
  end if;
  raise exception 'Safety events cannot be changed or deleted';
end $$;
drop trigger if exists safety_events_append_only on public.safety_events;
create trigger safety_events_append_only before update or delete on public.safety_events
  for each row execute function public.safety_events_append_only();

revoke all on public.safety_events from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on public.safety_events from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on public.safety_events from authenticated';
    execute 'revoke all on sequence public.safety_events_id_seq from authenticated';
  end if;
end $$;

-- ---------- Incidents: a category for reports, and a "reporter" note kind ----------
alter table public.incidents add column if not exists category text;
alter table public.incidents drop constraint if exists incidents_category_check;
alter table public.incidents add constraint incidents_category_check check (category is null or category in
  ('rider_behaviour', 'driver_behaviour', 'unsafe_place', 'harassment', 'vehicle_damage', 'payment', 'other'));
alter table public.incidents add column if not exists location_accuracy numeric;

alter table public.incident_notes drop constraint if exists incident_notes_kind_check;
alter table public.incident_notes add constraint incident_notes_kind_check check (kind in ('note', 'status', 'assign', 'reporter'));

-- Old phones still insert incidents directly. Allow that only for a ride she belongs to (or no ride).
drop policy if exists "report on own ride" on public.incidents;
create policy "report on own ride" on public.incidents for insert with check (
  reporter_id = auth.uid()
  and (ride_id is null or exists (select 1 from rides r where r.id = ride_id and auth.uid() in (r.rider_id, r.driver_id)))
);

-- Her role on a ride: 'rider', 'driver' or null.
create or replace function public.my_ride_role(p_ride uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when r.rider_id = auth.uid() then 'rider' when r.driver_id = auth.uid() then 'driver' end
  from rides r where r.id = p_ride;
$$;

-- ---------- SOS ----------
create or replace function public.raise_sos(p_ride uuid default null, p_lat double precision default null,
  p_lng double precision default null, p_accuracy numeric default null) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare me uuid := auth.uid(); v_role text; r rides; i incidents; v_lat double precision := p_lat; v_lng double precision := p_lng;
begin
  if me is null then raise exception 'Please sign in again'; end if;
  if p_ride is not null then
    v_role := my_ride_role(p_ride);
    if v_role is null then raise exception 'Not your ride'; end if;
    select * into r from rides where id = p_ride;
  else
    select p.role into v_role from profiles p where p.id = me;
  end if;
  -- A position outside the world is dropped, not refused: the alert matters more than the point.
  if v_lat is null or v_lng is null or v_lat not between -90 and 90 or v_lng not between -180 and 180 then
    v_lat := null; v_lng := null;
  end if;

  -- A second press within 60 seconds (for the same ride) is the same emergency.
  select * into i from incidents
  where reporter_id = me and kind = 'sos' and status <> 'closed'
    and ride_id is not distinct from p_ride and created_at > now() - interval '60 seconds'
  order by created_at desc limit 1;
  if i.id is not null then
    if v_lat is not null then
      update incidents set lat = coalesce(incidents.lat, v_lat), lng = coalesce(incidents.lng, v_lng),
                           updated_at = now() where id = i.id;
    end if;
    insert into safety_events (user_id, role, event, ride_id, incident_id, details)
      values (me, v_role, 'sos_repeat', p_ride, i.id, jsonb_build_object('lat', v_lat, 'lng', v_lng, 'accuracy', p_accuracy));
    return jsonb_build_object('id', i.id, 'created_at', i.created_at, 'repeat', true);
  end if;

  insert into incidents (ride_id, reporter_id, kind, description, lat, lng, location_accuracy)
  values (p_ride, me, 'sos',
          case when r.id is not null then format('SOS from the %s during ride %s', v_role, r.code) else 'SOS' end,
          v_lat, v_lng, p_accuracy)
  returning * into i;
  insert into safety_events (user_id, role, event, ride_id, incident_id, details)
    values (me, v_role, 'sos', p_ride, i.id, jsonb_build_object('lat', v_lat, 'lng', v_lng, 'accuracy', p_accuracy));
  return jsonb_build_object('id', i.id, 'created_at', i.created_at, 'repeat', false);
end $$;

-- "I am safe now" or a short message on her own open SOS. The team closes the case, not her.
create or replace function public.sos_update(p_incident uuid, p_message text) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare me uuid := auth.uid(); i incidents; msg text := trim(coalesce(p_message, '')); who text;
begin
  select * into i from incidents where id = p_incident and reporter_id = me and kind = 'sos';
  if i.id is null then raise exception 'SOS not found'; end if;
  if i.status = 'closed' then raise exception 'The team has already closed this case'; end if;
  if char_length(msg) not between 1 and 300 then raise exception 'Write a message of up to 300 characters'; end if;
  if (select count(*) from incident_notes where incident_id = i.id and kind = 'reporter') >= 10 then
    raise exception 'Too many messages on this case. Call the police if you need help.';
  end if;
  insert into incident_notes (incident_id, author_id, kind, body) values (i.id, me, 'reporter', msg);
  update incidents set updated_at = now() where id = i.id;
  insert into safety_events (user_id, event, ride_id, incident_id, details)
    values (me, 'sos_update', i.ride_id, i.id, jsonb_build_object('message', msg));
  -- Tell the safety team straight away.
  select full_name into who from profiles where id = me;
  perform push(array(
      select m.user_id from admin_members m join profiles p on p.id = m.user_id
      where m.active and p.role = 'admin' and not p.blocked and 'safety.view' = any (admin_role_permissions(m.role))),
    'SOS update', format('%s: %s', coalesce(first_name(who), 'Someone'), left(msg, 120)), '{}'::jsonb);
  return jsonb_build_object('id', i.id);
end $$;

-- ---------- Non-emergency report ----------
create or replace function public.report_incident(p_ride uuid, p_category text, p_details text) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare me uuid := auth.uid(); v_role text; i incidents; d text := trim(coalesce(p_details, ''));
begin
  if me is null then raise exception 'Please sign in again'; end if;
  if p_category is null or p_category not in
     ('rider_behaviour', 'driver_behaviour', 'unsafe_place', 'harassment', 'vehicle_damage', 'payment', 'other') then
    raise exception 'Choose what the report is about';
  end if;
  if char_length(d) not between 10 and 1000 then raise exception 'Describe what happened in 10 to 1000 characters'; end if;
  if p_ride is not null then
    v_role := my_ride_role(p_ride);
    if v_role is null then raise exception 'Not your ride'; end if;
  end if;
  if (select count(*) from incidents where reporter_id = me and kind = 'report' and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'You have sent 5 reports in the last hour. Please wait, or call the police in an emergency.';
  end if;
  insert into incidents (ride_id, reporter_id, kind, category, description)
  values (p_ride, me, 'report', p_category, d) returning * into i;
  insert into safety_events (user_id, role, event, ride_id, incident_id, details)
    values (me, v_role, 'report', p_ride, i.id, jsonb_build_object('category', p_category));
  return jsonb_build_object('id', i.id, 'created_at', i.created_at);
end $$;

-- ---------- Trip share links ----------
create table if not exists public.trip_shares (
  id uuid primary key default gen_random_uuid(),
  ride_id uuid not null references public.rides on delete cascade,
  created_by uuid not null references public.profiles on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);
create index if not exists trip_shares_ride_idx on public.trip_shares (ride_id);
alter table public.trip_shares enable row level security;
-- No rules: links are made, listed and read only through the functions below.
revoke all on public.trip_shares from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on public.trip_shares from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'revoke all on public.trip_shares from authenticated'; end if;
end $$;

create or replace function public.share_token_hash(token text) returns text
language sql immutable set search_path = public as $$
  select encode(sha256(convert_to(token, 'UTF8')), 'hex');
$$;

-- Makes a link for her own active ride. The token is returned once and never stored.
create or replace function public.create_trip_share(p_ride uuid) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare me uuid := auth.uid(); v_role text; r rides; tok text; s trip_shares;
begin
  v_role := my_ride_role(p_ride);
  if v_role is null then raise exception 'Not your ride'; end if;
  select * into r from rides where id = p_ride;
  if r.status not in ('accepted', 'arrived', 'in_progress') then
    raise exception 'You can share a trip once a driver is on the way';
  end if;
  if (select count(*) from trip_shares where ride_id = p_ride and created_by = me) >= 5 then
    raise exception 'You have made 5 links for this trip. Send one you already made.';
  end if;
  -- 64 hex characters from two random UUIDs (about 244 random bits).
  tok := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into trip_shares (ride_id, created_by, token_hash, expires_at)
  values (p_ride, me, share_token_hash(tok), now() + interval '12 hours') returning * into s;
  insert into safety_events (user_id, role, event, ride_id, details)
    values (me, v_role, 'share_created', p_ride, jsonb_build_object('share_id', s.id));
  return jsonb_build_object('id', s.id, 'token', tok, 'expires_at', s.expires_at);
end $$;

create or replace function public.revoke_trip_share(p_share uuid) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare me uuid := auth.uid(); s trip_shares;
begin
  update trip_shares set revoked_at = now() where id = p_share and created_by = me and revoked_at is null returning * into s;
  if s.id is null then raise exception 'Link not found'; end if;
  insert into safety_events (user_id, event, ride_id, details)
    values (me, 'share_revoked', s.ride_id, jsonb_build_object('share_id', s.id));
  return jsonb_build_object('id', s.id, 'revoked_at', s.revoked_at);
end $$;

-- Her links for a ride (no tokens: they are not stored).
create or replace function public.my_trip_shares(p_ride uuid) returns table (id uuid, created_at timestamptz, expires_at timestamptz, revoked_at timestamptz)
language sql stable security definer set search_path = public as $$
  select s.id, s.created_at, s.expires_at, s.revoked_at from trip_shares s
  where s.ride_id = p_ride and s.created_by = auth.uid() order by s.created_at desc;
$$;

-- The public view of a shared trip. Works without signing in. Returns no row when the link is unknown,
-- revoked, past 12 hours, or the trip is over (then only the final status, so the viewer knows it ended).
create or replace function public.trip_share_view(p_token text)
returns table (status text, ended boolean, driver_first_name text, car text, plate text,
               pickup_area text, dropoff_area text, lat double precision, lng double precision,
               location_at timestamptz, updated_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.status,
         r.status not in ('accepted', 'arrived', 'in_progress'),
         first_name(p.full_name),
         trim(coalesce(d.car_colour, '') || ' ' || coalesce(d.car_make, '')),
         d.plate,
         r.pickup_area, r.dropoff_area,
         case when r.status in ('accepted', 'arrived', 'in_progress') then d.lat end,
         case when r.status in ('accepted', 'arrived', 'in_progress') then d.lng end,
         case when r.status in ('accepted', 'arrived', 'in_progress') then d.location_at end,
         now()
  from trip_shares s
  join rides r on r.id = s.ride_id
  left join drivers d on d.id = r.driver_id
  left join profiles p on p.id = r.driver_id
  where p_token ~ '^[0-9a-f]{64}$'
    and s.token_hash = share_token_hash(p_token)
    and s.revoked_at is null
    and s.expires_at > now();
$$;

-- ---------- Who may call what ----------
do $$ declare f text; r text; begin
  -- Internal helpers and triggers: nobody calls them through the API.
  foreach f in array array['public.emergency_contacts_limit()', 'public.safety_events_append_only()',
                           'public.my_ride_role(uuid)', 'public.share_token_hash(text)'] loop
    foreach r in array array['public', 'anon', 'authenticated'] loop
      if r = 'public' or exists (select 1 from pg_roles where rolname = r) then
        execute format('revoke execute on function %s from %s', f, r);
      end if;
    end loop;
  end loop;
  -- Signed-in people only.
  foreach f in array array['public.raise_sos(uuid, double precision, double precision, numeric)',
                           'public.sos_update(uuid, text)', 'public.report_incident(uuid, text, text)',
                           'public.create_trip_share(uuid)', 'public.revoke_trip_share(uuid)',
                           'public.my_trip_shares(uuid)'] loop
    foreach r in array array['public', 'anon'] loop
      if r = 'public' or exists (select 1 from pg_roles where rolname = r) then
        execute format('revoke execute on function %s from %s', f, r);
      end if;
    end loop;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then
      execute format('grant execute on function %s to authenticated', f);
    end if;
  end loop;
  -- The shared-trip page: anyone with the link.
  execute 'revoke execute on function public.trip_share_view(text) from public';
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('grant execute on function public.trip_share_view(text) to %s', r);
    end if;
  end loop;
end $$;
