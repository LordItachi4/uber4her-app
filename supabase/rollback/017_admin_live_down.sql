-- Undo 017_admin_live.sql: drops the live board, watch list and change signals, puts back the admin read rules
-- on rides, profiles, drivers and ride_offers, and the old admin_mark_paid (any admin, returns the ride row).
drop function if exists public.admin_live_board();
drop function if exists public.admin_watch_list();

drop trigger if exists admin_signal on public.rides;
drop trigger if exists admin_signal on public.ride_offers;
drop trigger if exists admin_signal on public.profiles;
drop trigger if exists admin_signal on public.incidents;
drop trigger if exists admin_signal on public.drivers;
drop function if exists public.admin_signal();
drop table if exists public.admin_signals;

drop policy if exists "admin reads rides" on public.rides;
create policy "admin reads rides" on public.rides for select using (is_admin());
drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles for select using (id = auth.uid() or is_admin());
drop policy if exists "driver reads own" on public.drivers;
create policy "driver reads own" on public.drivers for select using (id = auth.uid() or is_admin());
drop policy if exists "driver sees own offers" on public.ride_offers;
create policy "driver sees own offers" on public.ride_offers for select using (driver_id = auth.uid() or is_admin());

drop function if exists public.admin_mark_paid(uuid);
create function public.admin_mark_paid(ride uuid) returns rides
language plpgsql security definer set search_path = public as $$
declare r rides;
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  update rides set paid = true, paid_at = now() where id = ride and status = 'completed' returning * into r;
  return r;
end $$;
revoke execute on function public.admin_mark_paid(uuid) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke execute on function public.admin_mark_paid(uuid) from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'grant execute on function public.admin_mark_paid(uuid) to authenticated'; end if;
end $$;
