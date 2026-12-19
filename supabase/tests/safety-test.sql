-- Tests for 023_safety.sql (Task D2): SOS that reports its real result, duplicate presses, SOS updates,
-- reports and their limit, emergency contacts, trip share links, the public share view, the narrowed
-- incidents insert rule, and the safety event log.
-- Run on a fresh database with schema.sql and ALL migrations (see privacy-test.sql for the commands), then:
--   psql -d p -v ON_ERROR_STOP=1 -f supabase/tests/safety-test.sql
-- The last line is "ALL D2 SAFETY CHECKS PASSED" when everything holds.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
\o /dev/null

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'D2 SAFETY CHECK FAILED: %', what; end if;
  raise notice 'ok: %', what;
end $$;
create function pg_temp.fails(stmt text) returns boolean language plpgsql as $$
begin
  execute stmt;
  return false;
exception when others then
  return true;
end $$;
create function pg_temp.error_of(stmt text) returns text language plpgsql as $$
begin
  execute stmt;
  return null;
exception when others then
  return sqlerrm;
end $$;
create function pg_temp.as_user(uid text) returns void language plpgsql as $$
begin
  perform set_config('request.uid', coalesce(uid, ''), false);
  perform set_config('request.jwt.claims', json_build_object('aal', 'aal2')::text, false);
end $$;

-- ---------- People ----------
-- Y safety admin · B rider · C driver · D another rider (outsider) · E another driver
insert into auth.users values
 ('00000000-0000-0000-0000-000000000002','y@x','{"full_name":"Yolanda Safety","phone":"+264810000012"}'),
 ('00000000-0000-0000-0000-00000000000b','b@x','{"full_name":"Beata Rider","phone":"+264 81 000 0002"}'),
 ('00000000-0000-0000-0000-00000000000c','c@x','{"full_name":"Clara Driver","phone":"+264 81 000 0003","role":"driver"}'),
 ('00000000-0000-0000-0000-00000000000d','d@x','{"full_name":"Dina Outsider","phone":"+264 81 000 0004"}'),
 ('00000000-0000-0000-0000-00000000000e','e@x','{"full_name":"Emma Driver","phone":"+264 81 000 0005","role":"driver"}');
update profiles set role = 'admin' where id = '00000000-0000-0000-0000-000000000002';
insert into admin_members (user_id, role) values ('00000000-0000-0000-0000-000000000002','safety');
insert into drivers (id, car_make, car_colour, plate, permit_number, permit_expiry, prdp_expiry, roadworthy_expiry,
                     insurance_expiry, police_clearance_date, id_number, licence_expiry, selfie_path, lat, lng, location_at)
values ('00000000-0000-0000-0000-00000000000c','Toyota Corolla','White','N 1 W','PPT-1','2030-01-01','2030-01-01','2030-01-01',
        '2030-01-01',current_date,'90010100123','2030-01-01','00000000-0000-0000-0000-00000000000c/s.jpg', -22.56, 17.07, now());
insert into push_tokens (token, user_id) values ('tok-safety','00000000-0000-0000-0000-000000000002'),
  ('tok-rider','00000000-0000-0000-0000-00000000000b');

set session_replication_role = replica; -- fixture rides, not app actions
insert into rides (id, code, rider_id, driver_id, pickup_area, pickup_text, pickup_lat, pickup_lng, dropoff_area, dropoff_text,
                   payment_method, passengers, offered_fare, fare, status, created_at)
values
 ('00000000-0000-0000-0000-000000000101','RLIVE1','00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000c',
  'Klein Windhoek','12 Secret St',-22.57,17.09,'CBD','Post Street Mall','cash','[{"name":"Beata","type":"woman"}]',100,100,'in_progress',now() - interval '20 minutes'),
 ('00000000-0000-0000-0000-000000000102','ROPEN2','00000000-0000-0000-0000-00000000000b',null,
  'Olympia','3 Hidden Rd',-22.6,17.08,'CBD','Post Street Mall','cash','[{"name":"Beata","type":"woman"}]',90,null,'requested',now());
set session_replication_role = origin;

-- As on Supabase: signed-in users get table grants by default; the migration's revokes are put back on top.
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
revoke all on admin_members, admin_audit_log, incident_notes, safety_events, trip_shares from authenticated;
revoke all on sequence admin_audit_log_id_seq, incident_notes_id_seq, safety_events_id_seq from authenticated;
set role authenticated;

-- ---------- SOS ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
create temp table s1 as select raise_sos('00000000-0000-0000-0000-000000000101', -22.561, 17.071, 12) as j;
select pg_temp.check((select (j->>'id') is not null and (j->>'repeat')::boolean = false from s1), 'the driver''s SOS returns its incident id');
create temp table s2 as select raise_sos('00000000-0000-0000-0000-000000000101', null, null, null) as j;
select pg_temp.check((select s2.j->>'id' = s1.j->>'id' and (s2.j->>'repeat')::boolean from s1, s2),
  'a second press within 60 seconds returns the same incident');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
create temp table s3 as select raise_sos('00000000-0000-0000-0000-000000000101', 500, 17.0, null) as j;
select pg_temp.check((select s3.j->>'id' <> s1.j->>'id' from s1, s3), 'the rider''s SOS on the same ride is its own incident');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
select pg_temp.check(pg_temp.error_of($$select raise_sos('00000000-0000-0000-0000-000000000101', 0, 0, null)$$) = 'Not your ride',
  'an outsider cannot raise SOS on someone else''s ride');
create temp table s4 as select raise_sos(null, -22.5, 17.1, null) as j;
select pg_temp.check((select (j->>'id') is not null from s4), 'SOS works without a ride');
select pg_temp.as_user(null);
select pg_temp.check(pg_temp.error_of($$select raise_sos(null, 0, 0, null)$$) = 'Please sign in again', 'SOS needs a signed-in person');

reset role;
grant select on s1, s2, s3, s4 to authenticated;
select pg_temp.check((select count(*) = 3 from incidents where kind = 'sos'), 'three SOS incidents, not four');
select pg_temp.check((select lat = -22.561 and lng = 17.071 and location_accuracy = 12 and status = 'open'
  and description = 'SOS from the driver during ride RLIVE1' from incidents where id = (select (j->>'id')::uuid from s1)),
  'the SOS keeps her location, accuracy and role');
select pg_temp.check((select lat is null and lng is null from incidents where id = (select (j->>'id')::uuid from s3)),
  'an impossible position is dropped, the alert still goes');
select pg_temp.check((select count(*) = 3 from net.sent where body::text like '%tok-safety%' and body::text like '%SOS%'),
  'each new SOS pushes the safety team (not the repeat)');
select pg_temp.check((select count(*) = 4 from safety_events where event in ('sos', 'sos_repeat')), 'every press is logged');

-- ---------- SOS update ----------
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select sos_update((select (j->>'id')::uuid from s1), 'I am safe now');
select pg_temp.check(pg_temp.fails($$select sos_update((select (j->>'id')::uuid from s1), '')$$), 'an empty update is refused');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.check(pg_temp.error_of($$select sos_update((select (j->>'id')::uuid from s1), 'hello')$$) = 'SOS not found',
  'only the person who raised the SOS can update it');
reset role;
select pg_temp.check((select count(*) = 1 from incident_notes where kind = 'reporter' and body = 'I am safe now'),
  'the update is on the case timeline');
select pg_temp.check((select status = 'open' from incidents where id = (select (j->>'id')::uuid from s1)),
  'the case stays open for the team to close');
select pg_temp.check((select count(*) = 1 from net.sent where body::text like '%SOS update%' and body::text like '%Clara: I am safe now%'),
  'the safety team gets the update by push');
update incidents set status = 'closed', outcome = 'safe', closed_at = now() where id = (select (j->>'id')::uuid from s1);
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select pg_temp.check(pg_temp.error_of($$select sos_update((select (j->>'id')::uuid from s1), 'more')$$) = 'The team has already closed this case',
  'a closed case takes no more updates');

-- ---------- Reports ----------
select pg_temp.check(pg_temp.error_of($$select report_incident('00000000-0000-0000-0000-000000000101', 'nonsense', 'Something happened here')$$)
  = 'Choose what the report is about', 'a report needs a known category');
select pg_temp.check(pg_temp.fails($$select report_incident('00000000-0000-0000-0000-000000000101', 'rider_behaviour', 'short')$$),
  'a report needs at least 10 characters');
select report_incident('00000000-0000-0000-0000-000000000101', 'rider_behaviour', 'Rider was rude about the route');
select report_incident(null, 'unsafe_place', 'Dark corner with no lights at the pickup');
select report_incident(null, 'other', 'Third report to test the hourly limit');
select report_incident(null, 'other', 'Fourth report to test the hourly limit');
select report_incident(null, 'other', 'Fifth report to test the hourly limit');
select pg_temp.check(pg_temp.fails($$select report_incident(null, 'other', 'Sixth report should be refused')$$), 'at most 5 reports an hour');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
select pg_temp.check(pg_temp.error_of($$select report_incident('00000000-0000-0000-0000-000000000101', 'other', 'Not my ride at all here')$$)
  = 'Not your ride', 'an outsider cannot report on someone else''s ride');
reset role;
select pg_temp.check((select count(*) = 5 and bool_and(status = 'open') from incidents where kind = 'report'), 'five open reports');
select pg_temp.check((select category = 'rider_behaviour' from incidents where kind = 'report' and ride_id is not null), 'the category is kept');
set role authenticated;

-- ---------- Old phones: direct insert only on her own ride ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
select pg_temp.check(pg_temp.fails($$insert into incidents (ride_id, reporter_id, kind) values
  ('00000000-0000-0000-0000-000000000101', '00000000-0000-0000-0000-00000000000d', 'sos')$$), 'an old-style SOS on someone else''s ride is refused');
insert into incidents (ride_id, reporter_id, kind, description) values (null, '00000000-0000-0000-0000-00000000000d', 'sos', 'SOS');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
insert into incidents (ride_id, reporter_id, kind, description)
  values ('00000000-0000-0000-0000-000000000101', '00000000-0000-0000-0000-00000000000b', 'sos', 'SOS during ride RLIVE1');
select pg_temp.check(true, 'an old-style SOS on her own ride, or with no ride, still works');

-- ---------- Emergency contacts ----------
insert into emergency_contacts (name, phone, relationship) values ('Mama', '+264 81 111 1111', 'Mother');
insert into emergency_contacts (name, phone) values ('Sister', '0812222222');
insert into emergency_contacts (name, phone) values ('Friend', '+27 82 333 4444');
select pg_temp.check(pg_temp.fails($$insert into emergency_contacts (name, phone) values ('Fourth', '0814444444')$$), 'at most 3 contacts');
select pg_temp.check(pg_temp.fails($$insert into emergency_contacts (name, phone) values ('Bad', 'call me')$$), 'a phone must look like a phone number');
select pg_temp.check(pg_temp.fails($$insert into emergency_contacts (owner_id, name, phone) values ('00000000-0000-0000-0000-00000000000d', 'X', '0815555555')$$),
  'she cannot add a contact for someone else');
update emergency_contacts set relationship = 'Mum' where name = 'Mama';
select pg_temp.check((select count(*) = 3 from emergency_contacts), 'she sees her 3 contacts');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
select pg_temp.check((select count(*) = 0 from emergency_contacts), 'nobody else can read them');
update emergency_contacts set phone = '0819999999';
delete from emergency_contacts;
select pg_temp.as_user('00000000-0000-0000-0000-000000000002');
select pg_temp.check((select count(*) = 0 from emergency_contacts), 'an admin cannot read them directly either');
reset role;
select pg_temp.check((select count(*) = 3 and bool_and(phone <> '0819999999') from emergency_contacts), 'and nobody else can change or delete them');
set role authenticated;

-- ---------- Trip share links ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
create temp table t1 as select create_trip_share('00000000-0000-0000-0000-000000000101') as j;
select pg_temp.check((select j->>'token' ~ '^[0-9a-f]{64}$' from t1), 'the rider gets a 64-character link token');
select pg_temp.check(pg_temp.error_of($$select create_trip_share('00000000-0000-0000-0000-000000000102')$$)
  = 'You can share a trip once a driver is on the way', 'no link before a driver is on the way');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
create temp table t2 as select create_trip_share('00000000-0000-0000-0000-000000000101') as j;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
select pg_temp.check(pg_temp.error_of($$select create_trip_share('00000000-0000-0000-0000-000000000101')$$) = 'Not your ride',
  'an outsider cannot share someone else''s trip');
select pg_temp.check(pg_temp.fails($$select * from trip_shares$$), 'links cannot be read directly');
select pg_temp.check((select count(*) = 0 from my_trip_shares('00000000-0000-0000-0000-000000000101')), 'an outsider sees none of the links');

-- The public view, signed out.
select pg_temp.as_user(null);
create temp table v as select * from trip_share_view((select j->>'token' from t1));
select pg_temp.check((select count(*) = 1 and bool_and(status = 'in_progress' and not ended and driver_first_name = 'Clara' and car = 'White Toyota Corolla'
  and plate = 'N 1 W' and pickup_area = 'Klein Windhoek' and lat = -22.56) from v), 'the link shows the live trip without signing in');
select pg_temp.check((select count(*) = 0 from trip_share_view('0000000000000000000000000000000000000000000000000000000000000000')),
  'an unknown token shows nothing');
select pg_temp.check((select count(*) = 0 from trip_share_view('not-a-token')), 'a malformed token shows nothing');
select pg_temp.check(not exists (select 1 from information_schema.columns where table_name = 'v' and column_name in ('phone', 'pickup_text', 'full_name')),
  'the view has no phone, full name or exact address');

-- Revoke.
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select pg_temp.check(pg_temp.error_of($$select revoke_trip_share((select (j->>'id')::uuid from t1))$$) = 'Link not found',
  'only the person who made a link can revoke it');
select revoke_trip_share((select (j->>'id')::uuid from t2));
select pg_temp.as_user(null);
select pg_temp.check((select count(*) = 0 from trip_share_view((select j->>'token' from t2))), 'a revoked link shows nothing');

-- Trip ends: the link says so and stops showing a position.
reset role;
update rides set status = 'completed', completed_at = now() where id = '00000000-0000-0000-0000-000000000101';
set role authenticated;
select pg_temp.check((select bool_and(ended and lat is null and lng is null) and count(*) = 1 from trip_share_view((select j->>'token' from t1))),
  'after the trip, the link shows only that it ended');
-- 12 hours later the link is gone.
reset role;
update trip_shares set expires_at = now() - interval '1 second';
set role authenticated;
select pg_temp.check((select count(*) = 0 from trip_share_view((select j->>'token' from t1))), 'an expired link shows nothing');
reset role;
select pg_temp.check((select count(*) = 2 and bool_and(token_hash ~ '^[0-9a-f]{64}$') from trip_shares), 'only token hashes are stored');
select pg_temp.check((select count(*) = 0 from trip_shares t, t1 where t.token_hash = t1.j->>'token'), 'the token itself is never stored');

-- 5 links per ride at most.
update rides set status = 'in_progress', completed_at = null where id = '00000000-0000-0000-0000-000000000101';
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select create_trip_share('00000000-0000-0000-0000-000000000101');
select create_trip_share('00000000-0000-0000-0000-000000000101');
select create_trip_share('00000000-0000-0000-0000-000000000101');
select create_trip_share('00000000-0000-0000-0000-000000000101');
select pg_temp.check(pg_temp.fails($$select create_trip_share('00000000-0000-0000-0000-000000000101')$$), 'at most 5 links per trip');
select pg_temp.check((select count(*) = 5 from my_trip_shares('00000000-0000-0000-0000-000000000101')), 'she can list her 5 links');

-- ---------- The log ----------
select pg_temp.check(pg_temp.fails($$select * from safety_events$$), 'the safety log cannot be read through the API');
reset role;
select pg_temp.check(pg_temp.fails($$update safety_events set event = 'sos'$$), 'the safety log cannot be changed');
select pg_temp.check(pg_temp.fails($$delete from safety_events$$), 'the safety log cannot be deleted');
select pg_temp.check((select count(*) filter (where event = 'report') = 5 and count(*) filter (where event = 'share_created') = 6
  and count(*) filter (where event = 'share_revoked') = 1 and count(*) filter (where event = 'sos_update') = 1 from safety_events),
  'reports, links and updates are all logged');

-- ---------- Deleting an account still works ----------
delete from auth.users where id = '00000000-0000-0000-0000-00000000000b';
delete from profiles where id = '00000000-0000-0000-0000-00000000000b';
select pg_temp.check((select count(*) = 0 from emergency_contacts), 'deleting an account deletes her contacts');

\o
select 'ALL D2 SAFETY CHECKS PASSED' as result;
