-- ============================================================================================
-- Let signed-in users reach the tables. Newer Supabase projects no longer grant this by default,
-- so without it every query from the app fails with "permission denied" (the app then spins
-- forever after sign-in). Row level security policies still decide which rows each person can
-- see or change. Signed-out visitors (anon) get nothing.
-- Run AFTER schema.sql and migrations 002-007.
-- ============================================================================================

grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant usage, select on sequences to authenticated;
