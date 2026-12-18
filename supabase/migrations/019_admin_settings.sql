-- ============================================================================================
-- Task A9: the admin System Settings page (prices, commission and negotiation rules).
-- Run AFTER 018_admin_finance.sql.
--
-- * admin_settings          the live settings, the market right now and what your role may edit.
-- * admin_update_pricing    the ONLY way to change prices from the app: known fields only, per-field permission
--                           (commission_pct needs settings.commission, everything else settings.pricing),
--                           a reason of 10-300 characters, a version check so two admins never overwrite
--                           each other, and value checks done here (not only in the page).
-- * admin_pricing_history   every version: who, when, why, what changed (old -> new).
-- * admin_restore_pricing   copies an earlier version back as a NEW version (history is never rewritten).
-- * The "admins edit pricing" and "admins read pricing history" rules are removed. Everyone signed in still
--   reads the live prices (the apps need them).
-- * Operations gets settings.pricing (prices and the traffic switch, not the commission), as approved in A9.
-- * The "Current admin tools" screen is retired: classic.use is removed, admin_watch_list is dropped and
--   admin_drivers_list gets a "low" tab (approved drivers rated below 3.5 with 3+ ratings).
-- Undo: supabase/rollback/019_admin_settings_down.sql
-- ============================================================================================

-- ---------- Roles (mirror: src/admin/permissions.ts) ----------
create or replace function public.admin_role_permissions(r text) returns text[]
language sql immutable set search_path = public as $$
  select case r
    when 'owner' then array[
      'overview.view', 'live.view', 'rides.view', 'rides.cancel', 'people.view', 'drivers.review', 'drivers.suspend',
      'users.block', 'reveal.driver_docs', 'reveal.contact', 'safety.view', 'safety.manage', 'finance.view',
      'finance.mark_paid', 'analytics.view', 'notifications.send', 'settings.pricing', 'settings.commission',
      'admins.manage', 'audit.view']
    when 'operations' then array[
      'overview.view', 'live.view', 'rides.view', 'rides.cancel', 'people.view', 'drivers.review', 'drivers.suspend',
      'users.block', 'reveal.driver_docs', 'safety.view', 'analytics.view', 'notifications.send', 'settings.pricing']
    when 'safety' then array[
      'overview.view', 'live.view', 'rides.view', 'rides.cancel', 'people.view', 'drivers.suspend', 'reveal.contact',
      'safety.view', 'safety.manage', 'analytics.view']
    when 'finance' then array[
      'overview.view', 'live.view', 'rides.view', 'finance.view', 'finance.mark_paid', 'settings.commission',
      'analytics.view']
    when 'support' then array['overview.view', 'live.view', 'rides.view', 'people.view', 'analytics.view']
    else array[]::text[]
  end;
$$;

-- ---------- History keeps the reason ----------
alter table public.pricing_config_history add column if not exists reason text;
alter table public.pricing_config_history add column if not exists restored_from int;

create or replace function public.pricing_config_versioning() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.version := old.version + 1;
  new.updated_at := now();
  new.updated_by := auth.uid();
  insert into pricing_config_history (version, settings, changed_by, reason, restored_from)
  values (new.version, to_jsonb(new), auth.uid(), nullif(current_setting('app.admin_reason', true), ''),
          nullif(current_setting('app.pricing_restored_from', true), '')::int);
  return new;
end $$;

-- ---------- Admins change prices only through the functions below ----------
drop policy if exists "admins edit pricing" on public.pricing_config;
drop policy if exists "admins read pricing history" on public.pricing_config_history;

-- ---------- Checks (internal) ----------
-- Which permission each editable field needs. Anything not listed (id, version, currency, updated_*) can't be set.
create or replace function public.pricing_field_permission(k text) returns text
language sql immutable set search_path = public as $$
  select case
    when k = 'commission_pct' then 'settings.commission'
    when k in ('base_fare', 'per_km', 'per_min', 'min_fare', 'min_base', 'min_per_km', 'min_per_min', 'round_to',
               'road_factor', 'avg_speed_kmh', 'peak_windows', 'peak_multiplier', 'night_start', 'night_end',
               'night_multiplier', 'weekend_multiplier', 'demand_step', 'demand_cap', 'low_demand_ratio',
               'low_demand_multiplier', 'low_supply_drivers', 'low_supply_multiplier', 'traffic_level',
               'traffic_moderate', 'traffic_heavy', 'min_multiplier', 'max_multiplier', 'max_offer_multiplier',
               'max_counter_multiplier', 'max_counters_per_driver', 'max_offer_changes', 'quote_valid_minutes')
      then 'settings.pricing'
  end;
$$;

-- Problems with a complete settings object (empty = fine). Mirrors CONFIG_LIMITS in src/pricing/engine.ts,
-- plus upper limits that catch typos (N$800 per km) and the N$15 short-trip floor.
create or replace function public.pricing_problems(c jsonb) returns text[]
language plpgsql immutable set search_path = public as $$
declare
  out text[] := '{}';
  lim record;
  v numeric;
  w jsonb;
  hhmm text := '^([01][0-9]|2[0-3]):[0-5][0-9]$';
begin
  for lim in select * from (values
    ('base_fare', 'Base fare', 0, 500, false), ('per_km', 'Price per km', 0, 100, false),
    ('per_min', 'Price per minute', 0, 50, false), ('min_fare', 'Short-trip minimum', 15, 500, false),
    ('min_base', 'Cost floor: fixed part', 0, 500, false), ('min_per_km', 'Cost floor per km', 0, 100, false),
    ('min_per_min', 'Cost floor per minute', 0, 50, false), ('round_to', 'Rounding step', 1, 50, false),
    ('road_factor', 'Road distance factor', 1, 3, false), ('avg_speed_kmh', 'Average city speed', 5, 120, false),
    ('peak_multiplier', 'Peak multiplier', 1, 3, false), ('night_multiplier', 'Night multiplier', 1, 3, false),
    ('weekend_multiplier', 'Weekend multiplier', 1, 3, false), ('demand_step', 'Demand step', 0, 1, false),
    ('demand_cap', 'Highest demand multiplier', 1, 3, false), ('low_demand_ratio', 'Low demand ratio', 0, 10, false),
    ('low_demand_multiplier', 'Low demand multiplier', 0.5, 1, false),
    ('low_supply_drivers', 'Few drivers threshold', 0, 100, true),
    ('low_supply_multiplier', 'Few drivers multiplier', 1, 3, false),
    ('traffic_moderate', 'Moderate traffic factor', 1, 3, false), ('traffic_heavy', 'Heavy traffic factor', 1, 3, false),
    ('min_multiplier', 'Lowest total multiplier', 0.5, 1, false), ('max_multiplier', 'Highest total multiplier', 1, 3, false),
    ('commission_pct', 'Commission', 0, 50, false), ('max_offer_multiplier', 'Highest rider offer', 1, 5, false),
    ('max_counter_multiplier', 'Highest driver counter', 1, 5, false),
    ('max_counters_per_driver', 'Counter-offers per driver', 1, 20, true),
    ('max_offer_changes', 'Offer changes per ride', 0, 20, true),
    ('quote_valid_minutes', 'Price valid for', 1, 120, true)) as t(k, label, lo, hi, whole)
  loop
    if jsonb_typeof(c -> lim.k) is distinct from 'number' then
      out := out || (lim.label || ' must be a number');
      continue;
    end if;
    v := (c ->> lim.k)::numeric;
    if v < lim.lo or v > lim.hi then out := out || format('%s must be between %s and %s', lim.label, lim.lo, lim.hi);
    elsif lim.whole and v <> trunc(v) then out := out || (lim.label || ' must be a whole number');
    end if;
  end loop;
  if jsonb_typeof(c -> 'min_multiplier') = 'number' and jsonb_typeof(c -> 'max_multiplier') = 'number'
     and (c ->> 'min_multiplier')::numeric > (c ->> 'max_multiplier')::numeric then
    out := out || 'The lowest total multiplier cannot be above the highest';
  end if;
  if coalesce(c ->> 'night_start', '') !~ hhmm or coalesce(c ->> 'night_end', '') !~ hhmm then
    out := out || 'Night start and end must be times like 22:00';
  elsif c ->> 'night_start' = c ->> 'night_end' then
    out := out || 'Night start and end cannot be the same time';
  end if;
  if coalesce(c ->> 'traffic_level', '') not in ('none', 'moderate', 'heavy') then
    out := out || 'Traffic must be normal, moderate or heavy';
  end if;
  if jsonb_typeof(c -> 'peak_windows') is distinct from 'array' or jsonb_array_length(c -> 'peak_windows') > 10 then
    out := out || 'Peak hours must be a list of up to 10 windows';
  else
    for w in select * from jsonb_array_elements(c -> 'peak_windows') loop
      if jsonb_typeof(w) <> 'object' or coalesce(w ->> 'start', '') !~ hhmm or coalesce(w ->> 'end', '') !~ hhmm
         or w ->> 'start' >= w ->> 'end' or jsonb_typeof(w -> 'days') is distinct from 'array'
         or jsonb_array_length(w -> 'days') = 0
         or exists (select 1 from jsonb_array_elements(w -> 'days') d
                    where jsonb_typeof(d) <> 'number' or d::text !~ '^[0-6]$') then
        out := out || 'Each peak window needs days (0 = Sunday to 6 = Saturday) and a start before its end, like 06:30-08:30';
        exit;
      end if;
    end loop;
  end if;
  return out;
end $$;

-- Applies a change after every check. Used by admin_update_pricing and admin_restore_pricing (internal).
create or replace function public.admin_apply_pricing(changes jsonb, reason text, expected_version int, restored_from int)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  why text := trim(coalesce(reason, ''));
  c pricing_config;
  cur jsonb;
  merged jsonb;
  k text;
  perm text;
  problems text[];
  diff jsonb;
  n pricing_config;
begin
  if not (admin_can('settings.pricing') or admin_can('settings.commission')) then
    raise exception 'Your role cannot change settings' using errcode = '42501';
  end if;
  if jsonb_typeof(changes) is distinct from 'object' or changes = '{}'::jsonb then raise exception 'Nothing to change'; end if;
  for k in select jsonb_object_keys(changes) loop
    perm := pricing_field_permission(k);
    if perm is null then raise exception 'Unknown setting: %', k; end if;
    if not admin_can(perm) then
      raise exception '%', case when perm = 'settings.commission' then 'Your role cannot change the commission'
                                else 'Your role cannot change prices' end using errcode = '42501';
    end if;
  end loop;
  if length(why) < 10 then raise exception 'Write a reason of at least 10 characters'; end if;
  if length(why) > 300 then raise exception 'Keep the reason under 300 characters'; end if;

  select * into c from pricing_config where id = 1 for update;
  if expected_version is null or c.version <> expected_version then
    raise exception 'Someone else changed the settings a moment ago. Reload to see their change, then try again.';
  end if;
  cur := to_jsonb(c);
  merged := cur || changes;
  problems := pricing_problems(merged);
  if cardinality(problems) > 0 then raise exception '%', array_to_string(problems, '. '); end if;
  diff := audit_diff(cur, merged, array['id', 'version', 'currency', 'updated_at', 'updated_by']);
  if diff = '{}'::jsonb then raise exception 'Nothing changed'; end if;

  n := jsonb_populate_record(c, changes);
  perform set_config('app.admin_reason', why, true); -- saved in the history and the audit log
  perform set_config('app.pricing_restored_from', coalesce(restored_from::text, ''), true);
  update pricing_config set
    base_fare = n.base_fare, per_km = n.per_km, per_min = n.per_min, min_fare = n.min_fare, min_base = n.min_base,
    min_per_km = n.min_per_km, min_per_min = n.min_per_min, round_to = n.round_to, road_factor = n.road_factor,
    avg_speed_kmh = n.avg_speed_kmh, peak_windows = n.peak_windows, peak_multiplier = n.peak_multiplier,
    night_start = n.night_start, night_end = n.night_end, night_multiplier = n.night_multiplier,
    weekend_multiplier = n.weekend_multiplier, demand_step = n.demand_step, demand_cap = n.demand_cap,
    low_demand_ratio = n.low_demand_ratio, low_demand_multiplier = n.low_demand_multiplier,
    low_supply_drivers = n.low_supply_drivers, low_supply_multiplier = n.low_supply_multiplier,
    traffic_level = n.traffic_level, traffic_moderate = n.traffic_moderate, traffic_heavy = n.traffic_heavy,
    min_multiplier = n.min_multiplier, max_multiplier = n.max_multiplier, commission_pct = n.commission_pct,
    max_offer_multiplier = n.max_offer_multiplier, max_counter_multiplier = n.max_counter_multiplier,
    max_counters_per_driver = n.max_counters_per_driver, max_offer_changes = n.max_offer_changes,
    quote_valid_minutes = n.quote_valid_minutes
  where id = 1
  returning * into n;
  perform set_config('app.pricing_restored_from', '', true);
  return jsonb_build_object('version', n.version, 'changes', diff);
end $$;

-- ---------- What the page reads ----------
create or replace function public.admin_settings() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c pricing_config; m record;
begin
  if not (admin_can('settings.pricing') or admin_can('settings.commission')) then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  select * into c from pricing_config where id = 1;
  select * into m from market_now();
  return jsonb_build_object(
    'config', to_jsonb(c) - 'updated_by',
    'updated_by_name', (select first_name(full_name) from profiles where id = c.updated_by),
    'market', jsonb_build_object('open_requests', m.open_requests, 'online_drivers', m.online_drivers),
    'can_edit', jsonb_build_object('pricing', admin_can('settings.pricing'), 'commission', admin_can('settings.commission')));
end $$;

-- changes: only the fields that change, e.g. {"per_km": 9, "traffic_level": "heavy"}.
create or replace function public.admin_update_pricing(changes jsonb, reason text, expected_version int) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  return admin_apply_pricing(changes, reason, expected_version, null);
end $$;

-- 20 per page, newest first. "changes" compares each version with the one before it; "differs_from_live" with now.
create or replace function public.admin_pricing_history(p_page int default 1) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  per int := 20;
  pg int := greatest(coalesce(p_page, 1), 1);
  skip text[] := array['id', 'version', 'currency', 'updated_at', 'updated_by'];
  live jsonb;
  total int;
  out_rows jsonb;
begin
  if not (admin_can('settings.pricing') or admin_can('settings.commission')) then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  select to_jsonb(c) into live from pricing_config c where id = 1;
  select count(*) into total from pricing_config_history;
  select coalesce(jsonb_agg(x order by (x ->> 'version')::int desc), '[]') into out_rows from (
    select jsonb_build_object(
      'version', h.version, 'changed_at', h.changed_at, 'reason', h.reason, 'restored_from', h.restored_from,
      'changed_by_name', (select first_name(full_name) from profiles where id = h.changed_by),
      'is_live', h.version = (live ->> 'version')::int,
      'changes', case when prev.settings is null then '{}'::jsonb else audit_diff(prev.settings, h.settings, skip) end,
      'differs_from_live', audit_diff(live, live || (h.settings - skip), skip)) as x
    from (select * from pricing_config_history order by version desc offset (pg - 1) * per limit per) h
    left join lateral (select settings from pricing_config_history p where p.version < h.version
                       order by p.version desc limit 1) prev on true) s;
  return jsonb_build_object('rows', out_rows, 'total', total, 'page', pg, 'per_page', per);
end $$;

-- Copies version p_version back as a new version. Same checks as a normal change.
create or replace function public.admin_restore_pricing(p_version int, reason text, expected_version int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  old_settings jsonb;
  live jsonb;
  changes jsonb;
begin
  if not (admin_can('settings.pricing') or admin_can('settings.commission')) then
    raise exception 'Your role cannot change settings' using errcode = '42501';
  end if;
  select settings into old_settings from pricing_config_history where version = p_version order by id desc limit 1;
  if old_settings is null then raise exception 'Version not found'; end if;
  select to_jsonb(c) into live from pricing_config c where id = 1;
  -- Only editable fields that differ from now; fields added after that version keep their current value.
  select coalesce(jsonb_object_agg(k, old_settings -> k), '{}'::jsonb) into changes
  from jsonb_object_keys(old_settings) k
  where pricing_field_permission(k) is not null and (old_settings -> k) is distinct from (live -> k);
  if changes = '{}'::jsonb then raise exception 'The live settings already match version %', p_version; end if;
  return admin_apply_pricing(changes, reason, expected_version, p_version);
end $$;

-- ---------- Drivers: a "low" tab replaces the Classic low-ratings list ----------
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
  if p_tab not in ('pending', 'approved', 'suspended', 'online', 'low') then raise exception 'Unknown tab'; end if;
  if length(q) > 80 then raise exception 'Search is too long'; end if;
  -- Treat % and _ typed by the admin as plain characters.
  pat := '%' || replace(replace(replace(coalesce(q, ''), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  plate_pat := '%' || upper(replace(replace(replace(replace(coalesce(q, ''), ' ', ''), '\', '\\'), '%', '\%'), '_', '\_')) || '%';

  with m as (
    select d.*, d as drow, p.full_name, p.blocked, p.rating_avg, p.rating_count
    from drivers d join profiles p on p.id = d.id
    where case p_tab
            when 'online' then d.status = 'approved' and d.is_online and d.location_at > now() - interval '5 minutes'
            when 'low' then d.status = 'approved' and coalesce(p.rating_count, 0) >= 3 and p.rating_avg < 3.5
            else d.status = p_tab end
      and (q is null or p.full_name ilike pat or upper(replace(d.plate, ' ', '')) like plate_pat or d.permit_number ilike pat)
  ),
  page as (
    select m.*, count(*) over () as n,
           row_number() over (order by case when p_tab = 'low' then m.rating_avg end asc,
                                       case when p_tab = 'pending' then m.created_at end asc,
                                       case when p_tab not in ('pending', 'low') then m.created_at end desc, m.id) as ord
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
    'pending', count(*) filter (where d.status = 'pending'),
    'approved', count(*) filter (where d.status = 'approved'),
    'suspended', count(*) filter (where d.status = 'suspended'),
    'online', count(*) filter (where d.status = 'approved' and d.is_online and d.location_at > now() - interval '5 minutes'),
    'low', count(*) filter (where d.status = 'approved' and coalesce(p.rating_count, 0) >= 3 and p.rating_avg < 3.5))
  into counts from drivers d join profiles p on p.id = d.id;

  return jsonb_build_object('rows', out_rows, 'total', total, 'page', pg, 'per_page', per, 'counts', counts);
end $$;

-- ---------- The Classic screen is gone ----------
drop function if exists public.admin_watch_list();

-- ---------- Who may call what ----------
do $$ declare f text; r text; begin
  foreach f in array array['public.pricing_field_permission(text)', 'public.pricing_problems(jsonb)',
                           'public.admin_apply_pricing(jsonb, text, int, int)'] loop
    foreach r in array array['public', 'anon', 'authenticated'] loop
      if r = 'public' or exists (select 1 from pg_roles where rolname = r) then
        execute format('revoke execute on function %s from %s', f, r);
      end if;
    end loop;
  end loop;
  foreach f in array array['public.admin_settings()', 'public.admin_update_pricing(jsonb, text, int)',
                           'public.admin_pricing_history(int)', 'public.admin_restore_pricing(int, text, int)',
                           'public.admin_drivers_list(text, text, int)'] loop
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
