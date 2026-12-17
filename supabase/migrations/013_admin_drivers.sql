-- ============================================================================================
-- Task A3: the admin Drivers page.
-- Run AFTER 012_admin_overview.sql.
--
-- * admin_drivers_list     search, tabs and pages of drivers (people.view). ID numbers and phones masked.
-- * admin_driver_detail    one driver, her document checks and review history (people.view). Masked.
-- * admin_set_driver_status approve / send back to review (drivers.review) or suspend (drivers.suspend),
--                           with a reason that goes into driver_reviews and the audit log.
-- * admin_reveal_driver    the full ID number (reveal.driver_docs) or phone (reveal.contact), with a
--                           reason; every reveal is written to the audit log.
-- * Admins can no longer update the drivers table directly: these logged functions are the only way.
--   Drivers keep updating their own row from the app.
--
-- The approval rules themselves (selfie, age 21+, valid licence and documents, recent police clearance)
-- stay in the existing triggers on drivers, so no page can skip them.
-- Undo: supabase/rollback/013_admin_drivers_down.sql
-- ============================================================================================

-- ---------- Masking helpers (internal) ----------
-- 88042300512 -> 880423*****
create or replace function public.mask_id_number(v text) returns text
language sql immutable set search_path = public as $$
  select case when v is null or v = '' then null else left(v, 6) || repeat('*', greatest(length(v) - 6, 0)) end;
$$;

-- +264 81 000 0002 -> +264 81 *** **02 (country and network code and the last 2 digits stay)
create or replace function public.mask_phone(v text) returns text
language sql immutable set search_path = public as $$
  select case when v is null or v = '' then null
              when length(v) <= 9 then regexp_replace(v, '[0-9]', '*', 'g')
              else left(v, 7) || regexp_replace(substr(v, 8, length(v) - 9), '[0-9]', '*', 'g') || right(v, 2) end;
$$;

-- Why a driver cannot be approved right now (empty = she can). Mirrors src/lib/driverChecks.ts and the
-- triggers in 004-006, which still have the final say.
create or replace function public.driver_approval_problems(d public.drivers) returns text[]
language sql stable set search_path = public as $$
  select array_remove(array[
    case when d.selfie_path is null then 'No selfie yet' end,
    case when id_birth_date(d.id_number) is null then 'ID number missing or not valid'
         when id_birth_date(d.id_number) > current_date - interval '21 years' then 'Under 21 (from her ID number)' end,
    case when d.licence_expiry is null or d.licence_expiry < current_date then 'Driver''s licence missing or expired' end,
    case when d.permit_expiry < current_date then 'Permit expired' end,
    case when d.prdp_expiry < current_date then 'PrDP expired' end,
    case when d.roadworthy_expiry < current_date then 'Roadworthy expired' end,
    case when d.insurance_expiry < current_date then 'Insurance expired' end,
    case when d.police_clearance_date < current_date - interval '6 months' then 'Police clearance older than 6 months' end
  ], null);
$$;

-- ---------- List ----------
-- p_tab: pending | approved | suspended | online. p_page from 1; 25 per page.
-- Search matches name, number plate (spaces ignored) or permit number.
create or replace function public.admin_drivers_list(p_tab text default 'pending', p_search text default null, p_page int default 1)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  per int := 25;
  pg int := greatest(coalesce(p_page, 1), 1);
  q text := nullif(trim(coalesce(p_search, '')), '');
  pat text;
  plate_pat text;
  total int;
  out_rows jsonb;
  counts jsonb;
begin
  if not admin_can('people.view') then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_tab not in ('pending', 'approved', 'suspended', 'online') then raise exception 'Unknown tab'; end if;
  if length(q) > 80 then raise exception 'Search is too long'; end if;
  -- Treat % and _ typed by the admin as plain characters.
  pat := '%' || replace(replace(replace(coalesce(q, ''), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  plate_pat := '%' || upper(replace(replace(replace(replace(coalesce(q, ''), ' ', ''), '\', '\\'), '%', '\%'), '_', '\_')) || '%';

  with m as (
    select d.*, d as drow, p.full_name, p.blocked, p.rating_avg, p.rating_count
    from drivers d join profiles p on p.id = d.id
    where case p_tab
            when 'online' then d.status = 'approved' and d.is_online and d.location_at > now() - interval '5 minutes'
            else d.status = p_tab end
      and (q is null or p.full_name ilike pat or upper(replace(d.plate, ' ', '')) like plate_pat or d.permit_number ilike pat)
  ),
  page as (
    select m.*, count(*) over () as n,
           row_number() over (order by case when p_tab = 'pending' then m.created_at end asc,
                                       case when p_tab <> 'pending' then m.created_at end desc, m.id) as ord
    from m
  )
  select coalesce(max(n), 0)::int,
         coalesce(jsonb_agg(jsonb_build_object(
             'id', id, 'full_name', full_name, 'car_make', car_make, 'car_colour', car_colour, 'plate', plate,
             'status', status, 'is_online', coalesce(is_online and location_at > now() - interval '5 minutes', false),
             'blocked', blocked, 'selfie_path', selfie_path, 'rating_avg', rating_avg, 'rating_count', rating_count,
             'problems', to_jsonb(driver_approval_problems(drow)),
             'applied_at', created_at) order by ord)
           filter (where ord > (pg - 1) * per and ord <= pg * per), '[]')
  into total, out_rows
  from page;

  select jsonb_build_object(
    'pending', count(*) filter (where status = 'pending'),
    'approved', count(*) filter (where status = 'approved'),
    'suspended', count(*) filter (where status = 'suspended'),
    'online', count(*) filter (where status = 'approved' and is_online and location_at > now() - interval '5 minutes'))
  into counts from drivers;

  return jsonb_build_object('rows', out_rows, 'total', total, 'page', pg, 'per_page', per, 'counts', counts);
end $$;

-- ---------- One driver ----------
create or replace function public.admin_driver_detail(p_driver uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d drivers; p profiles; born date; r jsonb;
begin
  if not admin_can('people.view') then raise exception 'Admins only' using errcode = '42501'; end if;
  select * into d from drivers where id = p_driver;
  if not found then raise exception 'Driver not found'; end if;
  select * into p from profiles where id = p_driver;
  born := id_birth_date(d.id_number);
  r := jsonb_build_object(
    'id', d.id, 'full_name', p.full_name, 'status', d.status, 'blocked', p.blocked,
    'is_online', coalesce(d.is_online and d.location_at > now() - interval '5 minutes', false),
    'car_make', d.car_make, 'car_colour', d.car_colour, 'plate', d.plate, 'permit_number', d.permit_number,
    'selfie_path', d.selfie_path, 'selfie_at', d.selfie_at,
    'id_number_masked', mask_id_number(d.id_number), 'phone_masked', mask_phone(p.phone),
    'age', case when born is null then null else extract(year from age(current_date, born))::int end,
    'documents', jsonb_build_array(
      jsonb_build_object('key', 'licence', 'label', 'Driver''s licence', 'date', d.licence_expiry, 'kind', 'expiry',
                         'ok', d.licence_expiry is not null and d.licence_expiry >= current_date),
      jsonb_build_object('key', 'permit', 'label', 'Operating permit', 'date', d.permit_expiry, 'kind', 'expiry', 'ok', d.permit_expiry >= current_date),
      jsonb_build_object('key', 'prdp', 'label', 'PrDP', 'date', d.prdp_expiry, 'kind', 'expiry', 'ok', d.prdp_expiry >= current_date),
      jsonb_build_object('key', 'roadworthy', 'label', 'Roadworthy', 'date', d.roadworthy_expiry, 'kind', 'expiry', 'ok', d.roadworthy_expiry >= current_date),
      jsonb_build_object('key', 'insurance', 'label', 'Insurance', 'date', d.insurance_expiry, 'kind', 'expiry', 'ok', d.insurance_expiry >= current_date),
      jsonb_build_object('key', 'clearance', 'label', 'Police clearance', 'date', d.police_clearance_date, 'kind', 'issued',
                         'ok', d.police_clearance_date >= current_date - interval '6 months')),
    'problems', to_jsonb(driver_approval_problems(d)),
    'trips_completed', (select count(*) from rides where driver_id = d.id and status = 'completed'),
    'rating_avg', p.rating_avg, 'rating_count', p.rating_count,
    'applied_at', d.created_at, 'approved_at', d.approved_at,
    'reviews', coalesce((select jsonb_agg(jsonb_build_object(
        'at', v.created_at, 'status', v.status, 'note', v.note,
        'by', case when v.reviewed_by is null then 'System'
                   when v.reviewed_by = d.id then 'The driver'
                   else coalesce(first_name(rp.full_name), 'Admin') end) order by v.created_at desc, v.id desc)
      from driver_reviews v left join profiles rp on rp.id = v.reviewed_by where v.driver_id = d.id), '[]'));
  return r;
end $$;

-- ---------- Change status ----------
-- approved / pending need drivers.review; suspended needs drivers.suspend. A reason is required.
create or replace function public.admin_set_driver_status(p_driver uuid, p_status text, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare cur text; why text := trim(coalesce(p_reason, ''));
begin
  if p_status not in ('approved', 'pending', 'suspended') then raise exception 'Unknown status'; end if;
  if not admin_can(case when p_status = 'suspended' then 'drivers.suspend' else 'drivers.review' end) then
    raise exception 'Your role cannot do this' using errcode = '42501';
  end if;
  if length(why) < 10 then raise exception 'Write a reason of at least 10 characters'; end if;
  if length(why) > 500 then raise exception 'Keep the reason under 500 characters'; end if;
  select status into cur from drivers where id = p_driver for update;
  if not found then raise exception 'Driver not found'; end if;
  if cur = p_status then raise exception 'This driver is already %', case p_status when 'pending' then 'waiting for review' else p_status end; end if;

  -- The audit trigger on drivers picks the reason up from here; driver_reviews gets it as admin_note.
  perform set_config('app.admin_reason', why, true);
  update drivers set status = p_status, admin_note = why where id = p_driver;
  perform set_config('app.admin_reason', '', true);
  return jsonb_build_object('id', p_driver, 'status', p_status);
end $$;

-- ---------- Reveal ----------
create or replace function public.admin_reveal_driver(p_driver uuid, p_field text, p_reason text) returns text
language plpgsql volatile security definer set search_path = public as $$
declare v text; why text := trim(coalesce(p_reason, ''));
begin
  if p_field not in ('id_number', 'phone') then raise exception 'Unknown field'; end if;
  if not admin_can(case when p_field = 'id_number' then 'reveal.driver_docs' else 'reveal.contact' end) then
    raise exception 'Your role cannot see this' using errcode = '42501';
  end if;
  if length(why) < 10 then raise exception 'Write a reason of at least 10 characters'; end if;
  if length(why) > 500 then raise exception 'Keep the reason under 500 characters'; end if;
  if p_field = 'id_number' then select d.id_number into v from drivers d where d.id = p_driver;
  else select p.phone into v from drivers d join profiles p on p.id = d.id where d.id = p_driver; end if;
  if not found then raise exception 'Driver not found'; end if;
  perform set_config('app.admin_reason', why, true);
  perform write_admin_audit('driver.reveal_' || p_field, 'driver', p_driver::text, '{}');
  perform set_config('app.admin_reason', '', true);
  return v;
end $$;

-- ---------- Admins no longer edit drivers directly ----------
drop policy if exists "driver or admin updates" on public.drivers;
drop policy if exists "driver updates own" on public.drivers;
create policy "driver updates own" on public.drivers for update using (id = auth.uid()) with check (id = auth.uid());

-- ---------- Who may call what ----------
do $$ declare f text; r text; begin
  -- Internal helpers: nobody calls them through the API.
  foreach f in array array['public.mask_id_number(text)', 'public.mask_phone(text)', 'public.driver_approval_problems(public.drivers)'] loop
    foreach r in array array['public', 'anon', 'authenticated'] loop
      if r = 'public' or exists (select 1 from pg_roles where rolname = r) then
        execute format('revoke execute on function %s from %s', f, r);
      end if;
    end loop;
  end loop;
  foreach f in array array['public.admin_drivers_list(text, text, int)', 'public.admin_driver_detail(uuid)',
                           'public.admin_set_driver_status(uuid, text, text)', 'public.admin_reveal_driver(uuid, text, text)'] loop
    foreach r in array array['public', 'anon'] loop
      if r = 'public' or exists (select 1 from pg_roles where rolname = r) then
        execute format('revoke execute on function %s from %s', f, r);
      end if;
    end loop;
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
