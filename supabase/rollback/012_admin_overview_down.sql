-- Undo 012_admin_overview.sql. Read-only functions only: no data is lost.
drop function if exists public.admin_overview(timestamptz, timestamptz);
drop function if exists public.admin_ride_series(timestamptz, timestamptz);
drop function if exists public.admin_recent_activity(int);
drop function if exists public.admin_live_map();
