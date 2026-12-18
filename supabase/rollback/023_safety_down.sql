-- Undo 023_safety.sql. Emergency contacts, share links and the safety log are deleted with their tables.
-- SOS incidents and reports already made stay (they belong to the team's case history).
drop function if exists public.raise_sos(uuid, double precision, double precision, numeric);
drop function if exists public.sos_update(uuid, text);
drop function if exists public.report_incident(uuid, text, text);
drop function if exists public.create_trip_share(uuid);
drop function if exists public.revoke_trip_share(uuid);
drop function if exists public.my_trip_shares(uuid);
drop function if exists public.trip_share_view(text);
drop function if exists public.share_token_hash(text);
drop function if exists public.my_ride_role(uuid);
drop table if exists public.trip_shares;
drop table if exists public.safety_events;
drop function if exists public.safety_events_append_only();
drop table if exists public.emergency_contacts;
drop function if exists public.emergency_contacts_limit();

-- Reporter messages become plain notes so the old kind rule can come back.
update public.incident_notes set kind = 'note', body = 'Reporter: ' || body where kind = 'reporter';
alter table public.incident_notes drop constraint if exists incident_notes_kind_check;
alter table public.incident_notes add constraint incident_notes_kind_check check (kind in ('note', 'status', 'assign'));
alter table public.incidents drop constraint if exists incidents_category_check;
alter table public.incidents drop column if exists category;
alter table public.incidents drop column if exists location_accuracy;

-- The insert rule as it was before 023.
drop policy if exists "report on own ride" on public.incidents;
create policy "report on own ride" on public.incidents for insert with check (reporter_id = auth.uid());
