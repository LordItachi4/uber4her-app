-- Undo 024_driver_online.sql. The phone's direct writes of is_online and position work again;
-- the online sessions log is deleted with its table.
drop trigger if exists zz_driver_online_guard on public.drivers;
drop trigger if exists driver_online_log on public.drivers;
drop function if exists public.driver_go_online(double precision, double precision, numeric);
drop function if exists public.driver_go_offline();
drop function if exists public.driver_update_location(double precision, double precision, numeric);
drop function if exists public.driver_online_today();
drop function if exists public.guard_driver_online();
drop function if exists public.log_driver_online();
drop function if exists public.driver_on_ride(uuid);
drop function if exists public.straight_km(double precision, double precision, double precision, double precision);
drop function if exists public.in_namibia(double precision, double precision);
drop table if exists public.driver_online_sessions;
alter table public.drivers drop column if exists went_online_at;
alter table public.drivers drop column if exists location_accuracy;
