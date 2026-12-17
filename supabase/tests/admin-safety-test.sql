-- Tests for 014_admin_safety.sql: who may list, view, act on and reveal incidents; masking; the status flow;
-- case notes; the audit log; the rules on incidents; the SOS push.
-- Run on a fresh database with schema.sql and ALL migrations (see privacy-test.sql for the commands), then:
--   psql -d p -v ON_ERROR_STOP=1 -f supabase/tests/admin-safety-test.sql
-- The last line is "ALL SAFETY CHECKS PASSED" when everything holds.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
\o /dev/null

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'SAFETY CHECK FAILED: %', what; end if;
  raise notice 'ok: %', what;
end $$;
create function pg_temp.fails(stmt text) returns boolean language plpgsql as $$
begin
  execute stmt;
  return false;
exception when others then
  return true;
end $$;
create function pg_temp.as_user(uid text, aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.uid', uid, false);
  perform set_config('request.jwt.claims', json_build_object('aal', aal)::text, false);
end $$;

-- ---------- People ----------
-- A owner · O operations · Y safety · F finance · S support · B rider · C driver
insert into auth.users values
 ('00000000-0000-0000-0000-00000000000a','a@x','{"full_name":"Ada Owner","phone":"+264810000001"}'),
 ('00000000-0000-0000-0000-000000000001','o@x','{"full_name":"Olga Ops","phone":"+264810000011"}'),
 ('00000000-0000-0000-0000-000000000002','y@x','{"full_name":"Yolanda Safety","phone":"+264810000012"}'),
 ('00000000-0000-0000-0000-00000000000f','f@x','{"full_name":"Fiina Finance","phone":"+264810000006"}'),
 ('00000000-0000-0000-0000-000000000005','s@x','{"full_name":"Saara Support","phone":"+264810000007"}'),
 ('00000000-0000-0000-0000-00000000000b','b@x','{"full_name":"Beata Rider","phone":"+264 81 000 0002"}'),
 ('00000000-0000-0000-0000-00000000000c','c@x','{"full_name":"Clara Driver","phone":"+264 81 000 0003","role":"driver"}');
update profiles set role = 'admin' where id in ('00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-00000000000f','00000000-0000-0000-0000-000000000005');
insert into admin_members (user_id, role) values
 ('00000000-0000-0000-0000-00000000000a','owner'), ('00000000-0000-0000-0000-000000000001','operations'),
 ('00000000-0000-0000-0000-000000000002','safety'), ('00000000-0000-0000-0000-00000000000f','finance'),
 ('00000000-0000-0000-0000-000000000005','support');
insert into drivers (id, car_make, car_colour, plate, permit_number, permit_expiry, prdp_expiry, roadworthy_expiry,
                     insurance_expiry, police_clearance_date, id_number, licence_expiry, selfie_path)
values ('00000000-0000-0000-0000-00000000000c','Toyota Corolla','White','N 1 W','PPT-1','2030-01-01','2030-01-01','2030-01-01',
        '2030-01-01',current_date,'90010100123','2030-01-01','00000000-0000-0000-0000-00000000000c/s.jpg');
insert into push_tokens (token, user_id) values
 ('tok-owner','00000000-0000-0000-0000-00000000000a'), ('tok-ops','00000000-0000-0000-0000-000000000001'),
 ('tok-safety','00000000-0000-0000-0000-000000000002'), ('tok-finance','00000000-0000-0000-0000-00000000000f'),
 ('tok-support','00000000-0000-0000-0000-000000000005');

set session_replication_role = replica; -- a fixture ride, not an app action
insert into rides (id, code, rider_id, driver_id, pickup_area, pickup_text, pickup_lat, pickup_lng, dropoff_area, dropoff_text,
                   payment_method, passengers, trusted_contact_name, trusted_contact_phone, offered_fare, fare, status, created_at)
values ('00000000-0000-0000-0000-000000000101','RSAFE1','00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000c',
        'Klein Windhoek','12 Secret St',-22.57,17.09,'CBD','Post Street Mall','cash','[{"name":"Beata","type":"woman"}]',
        'Mama','+264 81 999 9999',100,100,'in_progress',now() - interval '20 minutes');
set session_replication_role = origin;

grant select, insert, update, delete on all tables in schema public to authenticated;
revoke all on admin_members, admin_audit_log, incident_notes from authenticated;
grant select on admin_members, admin_audit_log to authenticated;
grant usage, select on all sequences in schema public to authenticated;
revoke all on sequence admin_audit_log_id_seq, incident_notes_id_seq from authenticated;
set role authenticated;

-- ---------- The rider presses SOS and files a report, as the app does ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
insert into incidents (ride_id, reporter_id, kind, description, lat, lng, status, outcome, closed_at, assigned_to)
values ('00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-00000000000b','sos','SOS during ride RSAFE1',-22.571,17.091,
        'closed','false_alarm',now(),'00000000-0000-0000-0000-00000000000b');
insert into incidents (ride_id, reporter_id, kind, description)
values ('00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-00000000000b','report','Problem reported after ride RSAFE1');
reset role;
select pg_temp.check((select count(*) = 2 and bool_and(status = 'open' and assigned_to is null and outcome is null and not resolved)
  from incidents), 'a rider can only create an open incident, whatever she sends');
select pg_temp.check((select count(*) = 1 from net.sent where body::text like '%tok-owner%' and body::text like '%tok-safety%'
  and body::text like '%tok-ops%' and body::text not like '%tok-finance%' and body::text not like '%tok-support%'),
  'the SOS push goes to owner, operations and safety only, once');
create temp table ids as
  select (select id from incidents where kind = 'sos') as sos, (select id from incidents where kind = 'report') as rep;
grant select on ids to authenticated;
set role authenticated;
select pg_temp.check((select count(*) = 2 from incidents), 'the rider still sees her own incidents');
update incidents set status = 'closed', outcome = 'safe', closed_at = now() where true;
reset role;
select pg_temp.check((select count(*) = 0 from incidents where status <> 'open'), 'the rider cannot change an incident');
set role authenticated;

-- ---------- Who may look ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select pg_temp.check(pg_temp.fails($$select admin_incidents_list('open', null, null, 1)$$), 'a driver cannot list incidents');
select pg_temp.check((select count(*) = 0 from incidents), 'a driver cannot read someone else''s incidents');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a', 'aal1');
select pg_temp.check(pg_temp.fails($$select admin_incidents_list('open', null, null, 1)$$), 'an owner without MFA cannot list incidents');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000f');
select pg_temp.check(pg_temp.fails($$select admin_incidents_list('open', null, null, 1)$$), 'finance cannot list incidents');
select pg_temp.check((select count(*) = 0 from incidents), 'finance can no longer read incidents directly');
select pg_temp.as_user('00000000-0000-0000-0000-000000000005');
select pg_temp.check(pg_temp.fails($$select admin_incident_detail((select sos from ids))$$), 'support cannot open an incident');

-- ---------- Operations: watch, not act ----------
select pg_temp.as_user('00000000-0000-0000-0000-000000000001');
create temp table l as select admin_incidents_list('open', null, null, 1) as j;
select pg_temp.check((select (j->>'total')::int = 2 and (j->'counts'->>'open')::int = 2 and (j->'counts'->>'closed')::int = 0 from l),
  'operations sees 2 open incidents');
select pg_temp.check((select j->'rows'->0->>'kind' = 'sos' and j->'rows'->0->>'ride_code' = 'RSAFE1'
  and j->'rows'->0->>'reporter_role' = 'rider' from l), 'SOS first, with its booking code');
select pg_temp.check((select (j->>'sos_alert_count')::int = 1 and j->'sos_alerts'->0->>'reporter_name' = 'Beata' from l),
  'the banner has the open SOS');
select pg_temp.check((select j::text not like '%000 0002%' and j::text not like '%999 9999%' from l), 'the list has no phone numbers');
select pg_temp.check((select (admin_incidents_list('open', 'report', null, 1)->>'total')::int) = 1, 'filter by type');
select pg_temp.check((select (admin_incidents_list('all', null, 'rsafe', 1)->>'total')::int) = 2, 'search by booking code');
select pg_temp.check((select (admin_incidents_list('all', null, 'beata', 1)->>'total')::int) = 2, 'search by reporter name');
select pg_temp.check((select (admin_incidents_list('all', null, '%', 1)->>'total')::int) = 0, 'a percent sign is searched as itself');
select pg_temp.check(pg_temp.fails($$select admin_incidents_list('everything', null, null, 1)$$), 'unknown tab refused');
create temp table d as select admin_incident_detail((select sos from ids)) as j;
select pg_temp.check((select (j->>'lat')::float = -22.571 and j->'ride'->>'pickup_text' = '12 Secret St'
  and j->'ride'->'driver'->>'plate' = 'N 1 W' from d), 'the incident page has the location, ride and car');
select pg_temp.check((select j->'reporter'->>'phone_masked' = '+264 81 *** **02'
  and j->'ride'->>'trusted_contact_phone_masked' = '+264 81 *** **99' from d), 'phones are masked');
select pg_temp.check((select j::text not like '%000 0002%' and j::text not like '%000 0003%' and j::text not like '%999 9999%' from d),
  'the incident page has no full phone number');
select pg_temp.check((select jsonb_array_length(j->'handlers') = 0 from d), 'operations gets no list of people to assign');
select pg_temp.check(pg_temp.fails($$select admin_incident_update((select sos from ids), 'take')$$), 'operations cannot take an incident on');
select pg_temp.check(pg_temp.fails($$select admin_incident_add_note((select sos from ids), 'Called her')$$), 'operations cannot add a note');
select pg_temp.check(pg_temp.fails($$select admin_reveal_incident_contact((select sos from ids), 'reporter', 'Need to call her now')$$),
  'operations cannot reveal a phone number');
update incidents set status = 'closed', outcome = 'safe', closed_at = now() where true;
reset role;
select pg_temp.check((select count(*) = 0 from incidents where status <> 'open'), 'an admin cannot update incidents directly');
set role authenticated;

-- ---------- Safety: take on, note, reveal, close, reopen ----------
select pg_temp.as_user('00000000-0000-0000-0000-000000000002');
select pg_temp.check((select jsonb_array_length(admin_incident_detail((select sos from ids))->'handlers') = 2),
  'safety can assign to the 2 people who handle incidents');
select admin_incident_update((select sos from ids), 'take');
select pg_temp.check(pg_temp.fails($$select admin_incident_update((select sos from ids), 'take')$$), 'taking it on twice is refused');
select pg_temp.check(pg_temp.fails($$select admin_incident_update((select sos from ids), 'assign', null, '00000000-0000-0000-0000-00000000000f')$$),
  'it cannot be assigned to finance');
select pg_temp.check((select (admin_incidents_list('mine', null, null, 1)->>'total')::int) = 1, 'it is in her Assigned to me tab');
select pg_temp.check((select (admin_incidents_list('open', null, null, 1)->>'sos_alert_count')::int) = 0,
  'the banner clears once someone has taken the SOS on');
select admin_incident_add_note((select sos from ids), 'Called Beata, she is with the driver at the mall');
select pg_temp.check(pg_temp.fails($$select admin_incident_add_note((select sos from ids), 'ok')$$), 'a very short note is refused');
create temp table r1 as select admin_reveal_incident_contact((select sos from ids), 'trusted_contact', 'Calling her mother back') as v;
select pg_temp.check((select v = '+264 81 999 9999' from r1), 'safety can reveal the trusted contact');
select pg_temp.check(pg_temp.fails($$select admin_reveal_incident_contact((select sos from ids), 'reporter', 'why')$$), 'a reveal needs a reason');
select pg_temp.check(pg_temp.fails($$select admin_incident_update((select sos from ids), 'close', 'All fine now, she is home')$$),
  'closing without an outcome is refused');
select pg_temp.check(pg_temp.fails($$select admin_incident_update((select sos from ids), 'close', 'fine', null, 'safe')$$),
  'closing without a proper note is refused');
select admin_incident_update((select sos from ids), 'close', 'She is home safe, driver was not at fault', null, 'safe');
select pg_temp.check(pg_temp.fails($$select admin_incident_update((select sos from ids), 'assign', null, '00000000-0000-0000-0000-00000000000a')$$),
  'a closed incident cannot be assigned');
reset role;
select pg_temp.check((select status = 'closed' and resolved and outcome = 'safe' and closed_by = '00000000-0000-0000-0000-000000000002'
  and assigned_to = '00000000-0000-0000-0000-000000000002' from incidents where id = (select sos from ids)), 'closed with outcome, resolved in step');
select pg_temp.check((select count(*) = 3 from incident_notes where incident_id = (select sos from ids)), '3 timeline entries');
select pg_temp.check((select count(*) = 1 from admin_audit_log where action = 'incident.update' and target_id = (select sos::text from ids)
  and reason = 'She is home safe, driver was not at fault'), 'closing writes one audit row with the note');
select pg_temp.check((select count(*) = 2 from admin_audit_log where action = 'incident.update' and target_id = (select sos::text from ids)),
  'take on and close each write one audit row');
select pg_temp.check((select count(*) = 1 from admin_audit_log where action = 'incident.note'), 'the note writes one audit row');
select pg_temp.check((select count(*) = 1 from admin_audit_log where action = 'incident.reveal_trusted_contact'
  and reason = 'Calling her mother back' and admin_role = 'safety'), 'the reveal is in the audit log');
select pg_temp.check((select count(*) = 0 from admin_audit_log where changes::text like '%999 9999%' or changes::text like '%000 0002%'
  or changes::text like '%-22.571%'), 'the audit log holds no phone numbers or positions');
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.check(pg_temp.fails($$select admin_incident_update((select sos from ids), 'reopen', 'no')$$), 'reopening needs a reason');
select admin_incident_update((select sos from ids), 'reopen', 'Beata called again, she wants to report the driver');
reset role;
select pg_temp.check((select status = 'in_progress' and not resolved and outcome is null and closed_at is null
  from incidents where id = (select sos from ids)), 'reopened goes back to in progress with her handler');
select pg_temp.check(pg_temp.fails($$update incident_notes set body = 'changed'$$), 'a note cannot be changed, even by the database owner');
select pg_temp.check(pg_temp.fails($$delete from incident_notes$$), 'a note cannot be deleted');
set role authenticated;
select pg_temp.check(pg_temp.fails($$select * from incident_notes$$), 'notes cannot be read directly through the API');

-- ---------- Old flag still works from the SQL editor, and deleting an account still works ----------
reset role;
update incidents set resolved = true where id = (select rep from ids);
select pg_temp.check((select status = 'closed' and outcome = 'other' from incidents where id = (select rep from ids)),
  'setting resolved in the SQL editor closes it');
delete from auth.users where id = '00000000-0000-0000-0000-00000000000b';
delete from profiles where id = '00000000-0000-0000-0000-00000000000b';
select pg_temp.check((select count(*) = 0 from incident_notes), 'deleting the reporter''s account still works');

\o
select 'ALL SAFETY CHECKS PASSED' as result;
