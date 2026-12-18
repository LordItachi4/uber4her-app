-- Undo 022_admin_analytics.sql: removes the Analytics & Reports functions and the rides(created_at) index.
-- Nothing else changed in 022, so no data or rules need restoring.
drop function if exists public.admin_analytics_export(text, timestamptz, timestamptz);
drop function if exists public.admin_analytics_people(timestamptz, timestamptz);
drop function if exists public.admin_analytics_pricing(timestamptz, timestamptz);
drop function if exists public.admin_analytics_service(timestamptz, timestamptz);
drop function if exists public.admin_analytics_demand(timestamptz, timestamptz);
drop function if exists public.admin_analytics_minutes(double precision[]);
drop function if exists public.admin_analytics_places(timestamptz, timestamptz, text);
drop function if exists public.admin_analytics_area(text);
drop function if exists public.admin_analytics_period(timestamptz, timestamptz);
drop index if exists public.rides_created_at_idx;
