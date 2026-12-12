-- ============================================================================================
-- Tighten who can call database functions directly (found by Supabase's security advisor).
-- Run AFTER schema.sql and migrations 002-006.
--
-- * Nobody who is signed out can call any function in the public schema (the app always signs in).
-- * Signed-in users can call the app's actions, but NOT push() (which would let anyone send
--   notifications to anyone) or log_event() (the audit trail is written only by the database).
-- * Small helper functions get a fixed search_path.
-- ============================================================================================

revoke execute on all functions in schema public from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke execute on all functions in schema public from anon';
    execute 'alter default privileges in schema public revoke execute on functions from anon';
  end if;
end $$;
alter default privileges in schema public revoke execute on functions from public;
grant execute on all functions in schema public to authenticated;
revoke execute on function public.push(uuid[], text, text, jsonb) from authenticated;
revoke execute on function public.log_event(uuid, text, text, numeric, jsonb) from authenticated;

-- Trigger functions run automatically and never need to be called through the API.
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.prorettype = 'trigger'::regtype loop
    execute format('revoke execute on function %s from authenticated', f.sig);
  end loop;
end $$;

alter function public.round_up(numeric, numeric) set search_path = public;
alter function public.in_window(int, text, text) set search_path = public;
alter function public.suggested_fare(double precision, double precision, double precision, double precision) set search_path = public;
alter function public.minimum_offer(numeric) set search_path = public;
alter function public.passengers_ok(jsonb) set search_path = public;
alter function public.id_birth_date(text) set search_path = public;
