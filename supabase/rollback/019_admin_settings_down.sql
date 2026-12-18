-- Undo 019_admin_settings.sql: drops the settings functions, puts back the admin rules on pricing_config and its
-- history, the old role list (classic.use, Operations without settings.pricing), the old drivers list (no "low"
-- tab) and admin_watch_list for the Classic screen. The reason / restored_from columns stay (they only add data).
drop function if exists public.admin_settings();
drop function if exists public.admin_update_pricing(jsonb, text, int);
drop function if exists public.admin_pricing_history(int);
drop function if exists public.admin_restore_pricing(int, text, int);
drop function if exists public.admin_apply_pricing(jsonb, text, int, int);
drop function if exists public.pricing_problems(jsonb);
drop function if exists public.pricing_field_permission(text);

create or replace function public.pricing_config_versioning() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.version := old.version + 1;
  new.updated_at := now();
  new.updated_by := auth.uid();
  insert into pricing_config_history (version, settings, changed_by) values (new.version, to_jsonb(new), auth.uid());
  return new;
end $$;

drop policy if exists "admins edit pricing" on public.pricing_config;
create policy "admins edit pricing" on public.pricing_config for update using (is_admin()) with check (is_admin());
drop policy if exists "admins read pricing history" on public.pricing_config_history;
create policy "admins read pricing history" on public.pricing_config_history for select using (is_admin());

create or replace function public.admin_role_permissions(r text) returns text[]
language sql immutable set search_path = public as $$
  select case r
    when 'owner' then array[
      'overview.view', 'live.view', 'rides.view', 'rides.cancel', 'people.view', 'drivers.review', 'drivers.suspend',
      'users.block', 'reveal.driver_docs', 'reveal.contact', 'safety.view', 'safety.manage', 'finance.view',
      'finance.mark_paid', 'analytics.view', 'notifications.send', 'settings.pricing', 'settings.commission',
      'admins.manage', 'audit.view', 'classic.use']
    when 'operations' then array[
      'overview.view', 'live.view', 'rides.view', 'rides.cancel', 'people.view', 'drivers.review', 'drivers.suspend',
      'users.block', 'reveal.driver_docs', 'safety.view', 'analytics.view', 'notifications.send']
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

create or replace function public.admin_watch_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (admin_can('people.view') or admin_can('finance.view')) then raise exception 'Admins only' using errcode = '42501'; end if;
  return jsonb_build_object(
    'low_drivers', case when admin_can('people.view') then coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'full_name', p.full_name, 'rating_avg', p.rating_avg, 'rating_count', p.rating_count) order by p.rating_avg, p.id)
      from profiles p where p.role = 'driver' and coalesce(p.rating_count, 0) >= 3 and p.rating_avg < 3.5), '[]') end,
    'unpaid', case when admin_can('finance.view') then coalesce((select jsonb_agg(x order by x->>'completed_at' desc) from (
        select jsonb_build_object('id', r.id, 'code', r.code, 'fare', r.fare, 'completed_at', r.completed_at,
                                  'rider_name', first_name(rp.full_name), 'driver_name', first_name(dp.full_name)) as x
        from rides r
        join profiles rp on rp.id = r.rider_id
        left join profiles dp on dp.id = r.driver_id
        where r.status = 'completed' and not r.paid
        order by r.completed_at desc nulls last limit 50) s), '[]') end,
    'open_requests', (select count(*) from rides where status = 'requested')::int,
    'online_drivers', (select count(*) from drivers where status = 'approved' and is_online)::int);
end $$;

do $$ declare f text; r text; begin
  foreach f in array array['public.admin_watch_list()', 'public.admin_drivers_list(text, text, int)'] loop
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
