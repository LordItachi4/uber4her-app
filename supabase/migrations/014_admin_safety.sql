-- ============================================================================================
-- Task A4: the admin Safety & Incidents page.
-- Run AFTER 013_admin_drivers.sql.
--
-- * incidents gain a status (open -> in progress -> closed), who is handling it, and an outcome.
--   The old resolved flag stays in step, so the Overview and older app versions keep working.
-- * incident_notes: the case timeline (notes, status changes, assignments). Nobody can edit or delete a note.
-- * admin_incidents_list      tabs, filters, search and pages (safety.view). Also the open SOS alerts for the banner.
-- * admin_incident_detail     one incident with its ride, people (phones masked), map points and timeline (safety.view).
-- * admin_incident_update     take on, assign, close with an outcome, reopen (safety.manage). Logged.
-- * admin_incident_add_note   add a case note (safety.manage). Logged.
-- * admin_reveal_incident_contact  a full phone number with a reason (reveal.contact). Logged every time.
-- * Admins can no longer update incidents directly, and only admins who may see safety can read them.
-- * The SOS push goes to active admins whose role can see safety.
-- Undo: supabase/rollback/014_admin_safety_down.sql
-- ============================================================================================

-- ---------- Incident columns ----------
alter table public.incidents
  add column if not exists status text not null default 'open',
  add column if not exists assigned_to uuid references public.profiles on delete set null,
  add column if not exists outcome text,
  add column if not exists closed_at timestamptz,
  add column if not exists closed_by uuid references public.profiles on delete set null,
  add column if not exists updated_at timestamptz not null default now();

-- Incidents already marked resolved become closed (outcome "other", as nobody recorded one).
update public.incidents set status = 'closed', outcome = 'other', closed_at = coalesce(closed_at, created_at)
where resolved and status <> 'closed';

alter table public.incidents drop constraint if exists incidents_status_check;
alter table public.incidents add constraint incidents_status_check check (status in ('open', 'in_progress', 'closed'));
alter table public.incidents drop constraint if exists incidents_outcome_check;
alter table public.incidents add constraint incidents_outcome_check
  check (outcome in ('safe', 'police', 'driver_suspended', 'false_alarm', 'other'));
alter table public.incidents drop constraint if exists incidents_closed_check;
alter table public.incidents add constraint incidents_closed_check
  check ((status = 'closed') = (outcome is not null and closed_at is not null));

create index if not exists incidents_status_idx on public.incidents (status, created_at desc);
create index if not exists incidents_assigned_idx on public.incidents (assigned_to) where status <> 'closed';

-- Keeps resolved in step with status, and makes sure a rider or driver can only create a fresh, open incident
-- (the app's insert rule checks only reporter_id).
create or replace function public.incidents_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' and not is_privileged() then
    new.status := 'open';
    new.assigned_to := null;
    new.outcome := null;
    new.closed_at := null;
    new.closed_by := null;
    new.created_at := now();
  end if;
  -- A change made only to the old flag (for example in the SQL editor) moves the status with it.
  if tg_op = 'UPDATE' and new.resolved is distinct from old.resolved and new.status = old.status then
    if new.resolved then
      new.status := 'closed';
      new.outcome := coalesce(new.outcome, 'other');
      new.closed_at := coalesce(new.closed_at, now());
    else
      new.status := case when new.assigned_to is null then 'open' else 'in_progress' end;
      new.outcome := null;
      new.closed_at := null;
      new.closed_by := null;
    end if;
  end if;
  new.resolved := new.status = 'closed';
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists incidents_guard on public.incidents;
create trigger incidents_guard before insert or update on public.incidents
  for each row execute function public.incidents_guard();

-- ---------- Case notes ----------
create table if not exists public.incident_notes (
  id bigserial primary key,
  incident_id uuid not null references public.incidents on delete cascade,
  author_id uuid references public.profiles on delete set null,
  kind text not null check (kind in ('note', 'status', 'assign')),
  body text not null,
  created_at timestamptz not null default now()
);
create index if not exists incident_notes_incident_idx on public.incident_notes (incident_id, created_at);
alter table public.incident_notes enable row level security;
-- No rules = nobody reads or writes it through the API. Only the admin_incident_* functions below do.
revoke all on public.incident_notes from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on public.incident_notes from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on public.incident_notes from authenticated';
    execute 'revoke all on sequence public.incident_notes_id_seq from authenticated';
  end if;
end $$;

-- Notes cannot be changed or deleted. Only when the whole incident goes (its reporter's account is deleted)
-- do its notes go with it.
create or replace function public.incident_notes_append_only() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then return old; end if; -- removed together with its incident
  raise exception 'Case notes cannot be changed or deleted';
end $$;
drop trigger if exists incident_notes_append_only on public.incident_notes;
create trigger incident_notes_append_only before update or delete on public.incident_notes
  for each row execute function public.incident_notes_append_only();

-- ---------- Internal helpers ----------
-- Active admins whose role may handle incidents (for Assign, and to check an assignee).
create or replace function public.safety_handlers() returns table (id uuid, full_name text)
language sql stable security definer set search_path = public as $$
  select p.id, p.full_name from admin_members m join profiles p on p.id = m.user_id
  where m.active and p.role = 'admin' and not p.blocked and 'safety.manage' = any (admin_role_permissions(m.role))
  order by p.full_name;
$$;

create or replace function public.incident_outcome_label(o text) returns text
language sql immutable set search_path = public as $$
  select case o when 'safe' then 'Rider or driver safe' when 'police' then 'Police involved'
                when 'driver_suspended' then 'Driver suspended' when 'false_alarm' then 'False alarm'
                when 'other' then 'Other' else o end;
$$;

-- ---------- List ----------
-- p_tab: open (not closed) | mine (assigned to me, not closed) | closed | all. p_kind: null | sos | report.
-- Search matches the booking code or the reporter's name. 25 per page.
-- Open: SOS first, then not yet taken on, then newest. Others: newest first.
create or replace function public.admin_incidents_list(p_tab text default 'open', p_kind text default null,
                                                       p_search text default null, p_page int default 1)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  per int := 25;
  pg int := greatest(coalesce(p_page, 1), 1);
  q text := nullif(trim(coalesce(p_search, '')), '');
  pat text;
  me uuid := auth.uid();
  total int;
  out_rows jsonb;
  counts jsonb;
  alerts jsonb;
begin
  if not admin_can('safety.view') then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_tab not in ('open', 'mine', 'closed', 'all') then raise exception 'Unknown tab'; end if;
  if p_kind is not null and p_kind not in ('sos', 'report') then raise exception 'Unknown type'; end if;
  if length(q) > 80 then raise exception 'Search is too long'; end if;
  pat := '%' || replace(replace(replace(coalesce(q, ''), '\', '\\'), '%', '\%'), '_', '\_') || '%';

  with m as (
    select i.*, p.full_name as reporter_name, p.role as reporter_role, r.code as ride_code, a.full_name as assigned_name
    from incidents i
    join profiles p on p.id = i.reporter_id
    left join rides r on r.id = i.ride_id
    left join profiles a on a.id = i.assigned_to
    where case p_tab
            when 'open' then i.status <> 'closed'
            when 'mine' then i.status <> 'closed' and i.assigned_to = me
            when 'closed' then i.status = 'closed'
            else true end
      and (p_kind is null or i.kind = p_kind)
      and (q is null or p.full_name ilike pat or r.code ilike pat)
  ),
  page as (
    select m.*, count(*) over () as n,
           row_number() over (order by
             case when p_tab = 'open' then (m.kind = 'sos') end desc nulls last,
             case when p_tab = 'open' then (m.status = 'open') end desc nulls last,
             m.created_at desc, m.id) as ord
    from m
  )
  select coalesce(max(n), 0)::int,
         coalesce(jsonb_agg(jsonb_build_object(
             'id', id, 'kind', kind, 'status', status, 'created_at', created_at, 'updated_at', updated_at,
             'reporter_name', reporter_name, 'reporter_role', reporter_role, 'ride_code', ride_code,
             'assigned_to', assigned_to, 'assigned_name', assigned_name, 'outcome', outcome,
             'has_location', lat is not null and lng is not null,
             'description', left(description, 140)) order by ord)
           filter (where ord > (pg - 1) * per and ord <= pg * per), '[]')
  into total, out_rows
  from page;

  select jsonb_build_object(
    'open', count(*) filter (where status <> 'closed'),
    'mine', count(*) filter (where status <> 'closed' and assigned_to = me),
    'closed', count(*) filter (where status = 'closed'),
    'all', count(*))
  into counts from incidents where p_kind is null or kind = p_kind;

  -- SOS nobody has taken on yet, newest first: the red banner on every admin page.
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'reporter_name', first_name(a.full_name), 'created_at', a.created_at)
                            order by a.created_at desc), '[]')
  into alerts
  from (select i.id, i.created_at, p.full_name from incidents i join profiles p on p.id = i.reporter_id
        where i.kind = 'sos' and i.status = 'open' order by i.created_at desc limit 5) a;

  return jsonb_build_object('rows', out_rows, 'total', total, 'page', pg, 'per_page', per, 'counts', counts,
                            'sos_alerts', alerts,
                            'sos_alert_count', (select count(*) from incidents where kind = 'sos' and status = 'open'));
end $$;

-- ---------- One incident ----------
create or replace function public.admin_incident_detail(p_incident uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare i incidents; rep profiles; r rides; rider profiles; drv profiles; car drivers; asg profiles;
begin
  if not admin_can('safety.view') then raise exception 'Admins only' using errcode = '42501'; end if;
  select * into i from incidents where id = p_incident;
  if not found then raise exception 'Incident not found'; end if;
  select * into rep from profiles where id = i.reporter_id;
  select * into asg from profiles where id = i.assigned_to;
  if i.ride_id is not null then
    select * into r from rides where id = i.ride_id;
    select * into rider from profiles where id = r.rider_id;
    select * into drv from profiles where id = r.driver_id;
    select * into car from drivers where id = r.driver_id;
  end if;
  return jsonb_build_object(
    'id', i.id, 'kind', i.kind, 'status', i.status, 'description', i.description,
    'lat', i.lat, 'lng', i.lng, 'created_at', i.created_at, 'updated_at', i.updated_at,
    'outcome', i.outcome, 'closed_at', i.closed_at,
    'assigned_to', i.assigned_to, 'assigned_name', asg.full_name,
    'reporter', jsonb_build_object('id', rep.id, 'name', rep.full_name, 'role', rep.role, 'phone_masked', mask_phone(rep.phone)),
    'ride', case when r.id is null then null else jsonb_build_object(
      'id', r.id, 'code', r.code, 'status', r.status,
      'pickup_text', r.pickup_text, 'pickup_lat', r.pickup_lat, 'pickup_lng', r.pickup_lng,
      'dropoff_text', r.dropoff_text, 'dropoff_lat', r.dropoff_lat, 'dropoff_lng', r.dropoff_lng,
      'created_at', r.created_at, 'accepted_at', r.accepted_at, 'started_at', r.started_at, 'completed_at', r.completed_at,
      'passenger_count', jsonb_array_length(r.passengers),
      'rider', jsonb_build_object('id', rider.id, 'name', rider.full_name, 'phone_masked', mask_phone(rider.phone)),
      'driver', case when drv.id is null then null else jsonb_build_object(
        'id', drv.id, 'name', drv.full_name, 'phone_masked', mask_phone(drv.phone),
        'car', trim(coalesce(car.car_colour, '') || ' ' || coalesce(car.car_make, '')), 'plate', car.plate) end,
      'trusted_contact_name', r.trusted_contact_name,
      'trusted_contact_phone_masked', mask_phone(r.trusted_contact_phone)) end,
    'timeline', coalesce((select jsonb_agg(jsonb_build_object(
        'at', n.created_at, 'kind', n.kind, 'body', n.body, 'by', coalesce(first_name(a.full_name), 'Admin'))
        order by n.created_at desc, n.id desc)
      from incident_notes n left join profiles a on a.id = n.author_id where n.incident_id = i.id), '[]'),
    'handlers', case when admin_can('safety.manage')
      then coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'name', h.full_name)) from safety_handlers() h), '[]')
      else '[]'::jsonb end);
end $$;

-- ---------- Take on, assign, close, reopen ----------
-- p_action: take (assign to me) | assign (p_assignee) | close (p_outcome + note of 10+) | reopen (note of 10+).
create or replace function public.admin_incident_update(p_incident uuid, p_action text, p_note text default null,
                                                        p_assignee uuid default null, p_outcome text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  i incidents;
  why text := nullif(trim(coalesce(p_note, '')), '');
  who uuid;
  who_name text;
  line text;
  k text := 'status';
begin
  if p_action not in ('take', 'assign', 'close', 'reopen') then raise exception 'Unknown action'; end if;
  if not admin_can('safety.manage') then raise exception 'Your role cannot do this' using errcode = '42501'; end if;
  if length(why) > 1000 then raise exception 'Keep the note under 1000 characters'; end if;
  select * into i from incidents where id = p_incident for update;
  if not found then raise exception 'Incident not found'; end if;

  if p_action in ('take', 'assign') then
    if i.status = 'closed' then raise exception 'This incident is closed. Reopen it first'; end if;
    who := case when p_action = 'take' then auth.uid() else p_assignee end;
    select h.full_name into who_name from safety_handlers() h where h.id = who;
    if who_name is null then raise exception 'That person cannot handle incidents'; end if;
    if i.assigned_to is not distinct from who then raise exception '% is already handling this', first_name(who_name); end if;
    line := case when p_action = 'take' then format('%s took this on', first_name(who_name))
                 else format('Assigned to %s', first_name(who_name)) end;
    k := 'assign';
    perform set_config('app.admin_reason', coalesce(why, line), true);
    update incidents set assigned_to = who, status = 'in_progress' where id = i.id;
  elsif p_action = 'close' then
    if i.status = 'closed' then raise exception 'This incident is already closed'; end if;
    if p_outcome is null or p_outcome not in ('safe', 'police', 'driver_suspended', 'false_alarm', 'other') then
      raise exception 'Choose an outcome';
    end if;
    if coalesce(length(why), 0) < 10 then raise exception 'Write a note of at least 10 characters'; end if;
    line := format('Closed: %s', incident_outcome_label(p_outcome));
    perform set_config('app.admin_reason', why, true);
    update incidents set status = 'closed', outcome = p_outcome, closed_at = now(), closed_by = auth.uid() where id = i.id;
  else -- reopen
    if i.status <> 'closed' then raise exception 'This incident is not closed'; end if;
    if coalesce(length(why), 0) < 10 then raise exception 'Write a reason of at least 10 characters'; end if;
    line := 'Reopened';
    perform set_config('app.admin_reason', why, true);
    update incidents set status = case when assigned_to is null then 'open' else 'in_progress' end,
                         outcome = null, closed_at = null, closed_by = null where id = i.id;
  end if;
  perform set_config('app.admin_reason', '', true);

  insert into incident_notes (incident_id, author_id, kind, body)
  values (i.id, auth.uid(), k, case when why is null then line else line || ': ' || why end);
  return (select jsonb_build_object('id', id, 'status', status, 'assigned_to', assigned_to, 'outcome', outcome)
          from incidents where id = i.id);
end $$;

-- ---------- Case note ----------
create or replace function public.admin_incident_add_note(p_incident uuid, p_note text) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare why text := trim(coalesce(p_note, '')); nid bigint;
begin
  if not admin_can('safety.manage') then raise exception 'Your role cannot do this' using errcode = '42501'; end if;
  if length(why) < 3 then raise exception 'Write a note of at least 3 characters'; end if;
  if length(why) > 1000 then raise exception 'Keep the note under 1000 characters'; end if;
  if not exists (select 1 from incidents where id = p_incident) then raise exception 'Incident not found'; end if;
  insert into incident_notes (incident_id, author_id, kind, body) values (p_incident, auth.uid(), 'note', why)
  returning id into nid;
  -- The note itself stays in the case file; the audit log records that it was added.
  perform write_admin_audit('incident.note', 'incident', p_incident::text, jsonb_build_object('note_id', nid));
  return jsonb_build_object('id', nid);
end $$;

-- ---------- Reveal a phone number ----------
-- p_who: reporter | rider | driver | trusted_contact
create or replace function public.admin_reveal_incident_contact(p_incident uuid, p_who text, p_reason text) returns text
language plpgsql volatile security definer set search_path = public as $$
declare i incidents; v text; why text := trim(coalesce(p_reason, ''));
begin
  if p_who not in ('reporter', 'rider', 'driver', 'trusted_contact') then raise exception 'Unknown contact'; end if;
  if not (admin_can('safety.view') and admin_can('reveal.contact')) then
    raise exception 'Your role cannot see this' using errcode = '42501';
  end if;
  if length(why) < 10 then raise exception 'Write a reason of at least 10 characters'; end if;
  if length(why) > 500 then raise exception 'Keep the reason under 500 characters'; end if;
  select * into i from incidents where id = p_incident;
  if not found then raise exception 'Incident not found'; end if;
  v := case p_who
         when 'reporter' then (select phone from profiles where id = i.reporter_id)
         when 'rider' then (select p.phone from rides r join profiles p on p.id = r.rider_id where r.id = i.ride_id)
         when 'driver' then (select p.phone from rides r join profiles p on p.id = r.driver_id where r.id = i.ride_id)
         else (select trusted_contact_phone from rides where id = i.ride_id) end;
  perform set_config('app.admin_reason', why, true);
  perform write_admin_audit('incident.reveal_' || p_who, 'incident', p_incident::text, '{}');
  perform set_config('app.admin_reason', '', true);
  return v;
end $$;

-- ---------- Rules on incidents ----------
-- Riders and drivers keep creating incidents and reading their own. Admins no longer update the table directly,
-- and only admins who may see safety can read it (this also limits the live updates the dashboard receives).
drop policy if exists "admin resolves" on public.incidents;
drop policy if exists "read own reports" on public.incidents;
create policy "read own reports" on public.incidents for select
  using (reporter_id = auth.uid() or admin_can('safety.view'));

-- ---------- SOS push: only to admins who can act on it ----------
create or replace function public.notify_sos() returns trigger
language plpgsql security definer set search_path = public as $$
declare who text;
begin
  if new.kind = 'sos' then
    select full_name into who from profiles where id = new.reporter_id;
    perform push(array(
        select m.user_id from admin_members m join profiles p on p.id = m.user_id
        where m.active and p.role = 'admin' and not p.blocked and 'safety.view' = any (admin_role_permissions(m.role))),
      'SOS', format('%s needs help. Open the admin dashboard now.', coalesce(who, 'Someone')), '{}'::jsonb);
  end if;
  return new;
end $$;

-- ---------- Who may call what ----------
do $$ declare f text; r text; begin
  -- Internal helpers and trigger functions: nobody calls them through the API.
  foreach f in array array['public.safety_handlers()', 'public.incident_outcome_label(text)',
                           'public.incidents_guard()', 'public.incident_notes_append_only()', 'public.notify_sos()'] loop
    foreach r in array array['public', 'anon', 'authenticated'] loop
      if r = 'public' or exists (select 1 from pg_roles where rolname = r) then
        execute format('revoke execute on function %s from %s', f, r);
      end if;
    end loop;
  end loop;
  foreach f in array array['public.admin_incidents_list(text, text, text, int)', 'public.admin_incident_detail(uuid)',
                           'public.admin_incident_update(uuid, text, text, uuid, text)',
                           'public.admin_incident_add_note(uuid, text)',
                           'public.admin_reveal_incident_contact(uuid, text, text)'] loop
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
