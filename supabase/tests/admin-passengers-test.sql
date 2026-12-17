-- Tests for 016_admin_passengers.sql: who may list, view, block and reveal passengers; masking; phone search;
-- the block rules (riders only, not during a ride, cancels a waiting request, stops booking); history and audit.
-- Run on a fresh database with schema.sql and ALL migrations (see privacy-test.sql for the commands), then:
--   psql -d p -v ON_ERROR_STOP=1 -f supabase/tests/admin-passengers-test.sql
-- The last line is "ALL PASSENGERS CHECKS PASSED" when everything holds.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
\o /dev/null

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'PASSENGERS CHECK FAILED: %', what; end if;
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
-- Book a ride the way the app does: get a quote, then insert with it.
create function pg_temp.book(uid text) returns uuid language plpgsql as $$
declare q fare_quotes; rid uuid;
begin
  perform pg_temp.as_user(uid, 'aal1');
  q := quote_trip(-22.57, 17.09, -22.56, 17.08);
  insert into rides (rider_id, pickup_area, pickup_text, pickup_lat, pickup_lng, dropoff_area, dropoff_text, dropoff_lat, dropoff_lng,
                     payment_method, passengers, offered_fare, quote_id)
  values (uid::uuid, 'Klein Windhoek', '1 Test St', -22.57, 17.09, 'CBD', 'Post Street Mall', -22.56, 17.08, 'cash',
          '[{"name":"Test","type":"woman"}]', q.recommended, q.id) returning id into rid;
  return rid;
end $$;

-- ---------- People ----------
-- A owner · O operations · Y safety · F finance · S support · B, D, E riders · C driver
insert into auth.users values
 ('00000000-0000-0000-0000-00000000000a','a@x','{"full_name":"Ada Owner","phone":"+264810000001"}'),
 ('00000000-0000-0000-0000-000000000001','o@x','{"full_name":"Olga Ops","phone":"+264810000011"}'),
 ('00000000-0000-0000-0000-000000000002','y@x','{"full_name":"Yolanda Safety","phone":"+264810000012"}'),
 ('00000000-0000-0000-0000-00000000000f','f@x','{"full_name":"Fiina Finance","phone":"+264810000006"}'),
 ('00000000-0000-0000-0000-000000000005','s@x','{"full_name":"Saara Support","phone":"+264810000007"}'),
 ('00000000-0000-0000-0000-00000000000b','b@x','{"full_name":"Beata Rider","phone":"+264 81 234 5678"}'),
 ('00000000-0000-0000-0000-00000000000d','d@x','{"full_name":"Dina Nangolo","phone":"+264 81 876 5432"}'),
 ('00000000-0000-0000-0000-00000000000e','e@x','{"full_name":"Eva Shilongo","phone":"+264 85 111 2222"}'),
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
insert into push_tokens (token, user_id) values ('tok-rider-d','00000000-0000-0000-0000-00000000000d');
-- Eva joined a month ago and has a low rating; Beata and Dina are new.
update profiles set created_at = now() - interval '30 days', rating_avg = 2.7, rating_count = 4 where id = '00000000-0000-0000-0000-00000000000e';

-- Fixture rides (not app actions): Beata on a trip now, Beata's finished trip last week (rated 2 by Clara).
set session_replication_role = replica;
insert into rides (id, code, rider_id, driver_id, pickup_area, pickup_text, dropoff_area, dropoff_text, payment_method, passengers,
                   offered_fare, fare, status, created_at, completed_at)
values
 ('00000000-0000-0000-0000-000000000101','RLIVE1','00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000c',
  'Klein Windhoek','12 Secret St','CBD','Post Street Mall','cash','[{"name":"Beata","type":"woman"}]',100,100,'in_progress',
  now() - interval '20 minutes', null),
 ('00000000-0000-0000-0000-000000000104','RDONE4','00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000c',
  'Katutura','9 Home St','CBD','Wernhil','eft','[{"name":"Beata","type":"woman"}]',90,90,'completed',
  now() - interval '6 days', now() - interval '6 days' + interval '25 minutes');
insert into ratings (ride_id, rater_id, ratee_id, stars, comment)
values ('00000000-0000-0000-0000-000000000104','00000000-0000-0000-0000-00000000000c','00000000-0000-0000-0000-00000000000b',2,'Late and rude');
insert into incidents (ride_id, reporter_id, kind, description)
values ('00000000-0000-0000-0000-000000000104','00000000-0000-0000-0000-00000000000c','report','Rider was rude');
set session_replication_role = origin;

grant select, insert, update, delete on all tables in schema public to authenticated;
revoke all on admin_members, admin_audit_log, incident_notes, account_actions from authenticated;
grant select on admin_members, admin_audit_log to authenticated;
grant usage, select on all sequences in schema public to authenticated;
revoke all on sequence admin_audit_log_id_seq, account_actions_id_seq from authenticated;
set role authenticated;

-- Dina books a ride the normal way (it will be cancelled by her block).
select pg_temp.book('00000000-0000-0000-0000-00000000000d');
reset role;
create temp table ids as select (select id from rides where rider_id = '00000000-0000-0000-0000-00000000000d') as dina_ride;
grant select on ids to authenticated;
set role authenticated;

-- ---------- Who may see the list ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.check(pg_temp.fails($$select admin_passengers_list()$$), 'a rider cannot list passengers');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a', 'aal1');
select pg_temp.check(pg_temp.fails($$select admin_passengers_list()$$), 'an owner without the authenticator cannot list');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000f');
select pg_temp.check(pg_temp.fails($$select admin_passengers_list()$$), 'finance cannot list passengers');
select pg_temp.check(pg_temp.fails($$select admin_passenger_detail('00000000-0000-0000-0000-00000000000b')$$), 'finance cannot open a profile');

select pg_temp.as_user('00000000-0000-0000-0000-000000000005');
select pg_temp.check((select (j->>'total')::int = 3 and j->'counts' = '{"all":3,"new":2,"low":1,"blocked":0}'
  from admin_passengers_list() j), 'support sees the 3 riders (no drivers or admins) and the tab counts');
select pg_temp.check((select j::text not like '%234 5678%' and j::text not like '%876 5432%' and j::text not like '%111 2222%'
  from admin_passengers_list() j), 'the list holds no full phone number');
select pg_temp.check((select j->'rows'->0->>'full_name' = 'Eva Shilongo' from admin_passengers_list('low') j), 'low rating tab');
select pg_temp.check((select (j->>'total')::int = 2 from admin_passengers_list('new') j), 'new tab');
select pg_temp.check((select (j->>'total')::int = 1 and j->'rows'->0->>'full_name' = 'Dina Nangolo'
  from admin_passengers_list('all', 'nango') j), 'search by name');
select pg_temp.check((select (j->>'total')::int = 1 and j->'rows'->0->>'full_name' = 'Beata Rider'
  from admin_passengers_list('all', '081 234 5678') j), 'search by phone number (local format)');
select pg_temp.check((select (j->>'total')::int = 1 and (j->'rows'->0->>'trips_completed')::int = 1
  from admin_passengers_list('all', '+264812345678') j), 'search by phone number (international format)');
select pg_temp.check(pg_temp.fails($$select admin_passengers_list('all', '5678')$$), 'a few digits are refused (no guessing numbers)');
select pg_temp.check((select (j->>'total')::int = 0 from admin_passengers_list('all', 'Clara') j), 'drivers are not passengers');
select pg_temp.check(pg_temp.fails($$select admin_passengers_list('bogus')$$), 'an unknown tab is refused');

-- ---------- One rider ----------
select pg_temp.check((select j->>'phone_masked' not like '%234 5678%' and (j->>'trips_completed')::int = 1
  and j->'current_ride'->>'code' = 'RLIVE1' and jsonb_array_length(j->'rides') = 2
  and j->'ratings'->0->>'comment' = 'Late and rude' and j->'ratings'->0->>'driver_name' = 'Clara'
  and j->'incidents' = 'null'::jsonb and j::text not like '%234 5678%'
  from admin_passenger_detail('00000000-0000-0000-0000-00000000000b') j), 'profile: masked phone, trips, ratings; support sees no reports');
select pg_temp.check(pg_temp.fails($$select admin_passenger_detail('00000000-0000-0000-0000-00000000000c')$$),
  'a driver has no passenger profile');
select pg_temp.as_user('00000000-0000-0000-0000-000000000002');
select pg_temp.check((select jsonb_array_length(j->'incidents') = 1 and not (j->'incidents'->0->>'by_her')::boolean
  from admin_passenger_detail('00000000-0000-0000-0000-00000000000b') j), 'safety sees the report on her ride');

-- ---------- Block ----------
select pg_temp.as_user('00000000-0000-0000-0000-000000000005');
select pg_temp.check(pg_temp.fails($$select admin_set_blocked('00000000-0000-0000-0000-00000000000d', true, 'Driver reports, repeated abuse')$$),
  'support cannot block');
select pg_temp.as_user('00000000-0000-0000-0000-000000000002');
select pg_temp.check(pg_temp.fails($$select admin_set_blocked('00000000-0000-0000-0000-00000000000d', true, 'Driver reports, repeated abuse')$$),
  'safety cannot block');
select pg_temp.as_user('00000000-0000-0000-0000-000000000001');
select pg_temp.check(pg_temp.fails($$select admin_set_blocked('00000000-0000-0000-0000-00000000000d', true, 'short')$$),
  'blocking needs a reason');
select pg_temp.check(pg_temp.fails($$select admin_set_blocked('00000000-0000-0000-0000-00000000000c', true, 'Driver reports, repeated abuse')$$),
  'a driver cannot be blocked here');
select pg_temp.check(pg_temp.fails($$select admin_set_blocked('00000000-0000-0000-0000-00000000000a', true, 'Trying to lock out the owner')$$),
  'an admin cannot be blocked here');
select pg_temp.check(pg_temp.fails($$select admin_set_blocked('00000000-0000-0000-0000-00000000000b', true, 'Driver reports, repeated abuse')$$),
  'a rider on a trip cannot be blocked');
select pg_temp.check(pg_temp.fails($$select admin_set_blocked('00000000-0000-0000-0000-00000000000d', false, 'Unblocking someone active')$$),
  'unblocking an active rider is refused');
select pg_temp.check(pg_temp.fails($$update profiles set blocked = true where id = '00000000-0000-0000-0000-00000000000d' returning id$$)
  or (select not blocked from profiles where id = '00000000-0000-0000-0000-00000000000d'), 'an admin cannot block by editing the profile');
update profiles set full_name = 'Changed by admin' where id = '00000000-0000-0000-0000-00000000000d';
select pg_temp.check((select full_name = 'Dina Nangolo' from profiles where id = '00000000-0000-0000-0000-00000000000d'),
  'an admin cannot edit someone else''s profile directly');
select pg_temp.check((select (j->>'cancelled_requests')::int = 1
  from admin_set_blocked('00000000-0000-0000-0000-00000000000d', true, '  Three drivers reported abuse this week  ') j),
  'operations blocks Dina; her waiting request is cancelled');
reset role;
select pg_temp.check((select blocked from profiles where id = '00000000-0000-0000-0000-00000000000d'), 'she is blocked');
select pg_temp.check((select status = 'cancelled' and cancelled_by = 'admin' from rides where id = (select dina_ride from ids)),
  'her waiting request was cancelled by the team');
select pg_temp.check((select count(*) = 1 from account_actions where user_id = '00000000-0000-0000-0000-00000000000d'
  and action = 'block' and reason = 'Three drivers reported abuse this week' and admin_id = '00000000-0000-0000-0000-000000000001'),
  'one history row with the reason and who');
select pg_temp.check((select count(*) = 1 from admin_audit_log where action = 'profile.block'
  and target_id = '00000000-0000-0000-0000-00000000000d' and reason = 'Three drivers reported abuse this week'
  and admin_role = 'operations'), 'one audit row for the block');
select pg_temp.check((select count(*) = 1 from admin_audit_log where action = 'ride.cancel' and target_id = (select dina_ride::text from ids)),
  'the cancelled request is in the audit log too');
select pg_temp.check((select count(*) = 1 from net.sent where body::text like '%tok-rider-d%' and body::text not like '%abuse%'),
  'she is told her request was cancelled, without the reason');
set role authenticated;
select pg_temp.check(pg_temp.fails($$select pg_temp.book('00000000-0000-0000-0000-00000000000d')$$), 'a blocked rider cannot book');
select pg_temp.as_user('00000000-0000-0000-0000-000000000001');
select pg_temp.check(pg_temp.fails($$select admin_set_blocked('00000000-0000-0000-0000-00000000000d', true, 'Blocking her a second time')$$),
  'blocking twice is refused');
select pg_temp.check((select (j->'counts'->>'blocked')::int = 1 from admin_passengers_list() j), 'blocked tab count');
select pg_temp.check((select jsonb_array_length(j->'history') = 1 and j->'history'->0->>'by' = 'Olga'
  from admin_passenger_detail('00000000-0000-0000-0000-00000000000d') j), 'the profile shows the history');
select admin_set_blocked('00000000-0000-0000-0000-00000000000d', false, 'Spoke to her, she apologised to the drivers');
select pg_temp.check((select pg_temp.book('00000000-0000-0000-0000-00000000000d') is not null), 'unblocked, she can book again');
reset role;
select pg_temp.check((select count(*) = 2 from account_actions where user_id = '00000000-0000-0000-0000-00000000000d'), 'block and unblock in the history');
select pg_temp.check(pg_temp.fails($$update account_actions set reason = 'edited reason here'$$), 'the history cannot be changed, even by the database owner');
select pg_temp.check(pg_temp.fails($$delete from account_actions$$), 'the history cannot be deleted');
set role authenticated;
select pg_temp.check(pg_temp.fails($$select * from account_actions$$), 'the history cannot be read directly through the API');

-- ---------- Reveal ----------
select pg_temp.as_user('00000000-0000-0000-0000-000000000001');
select pg_temp.check(pg_temp.fails($$select admin_reveal_passenger_phone('00000000-0000-0000-0000-00000000000b', 'Need to call her now')$$),
  'operations cannot reveal a phone');
select pg_temp.as_user('00000000-0000-0000-0000-000000000002');
select pg_temp.check(pg_temp.fails($$select admin_reveal_passenger_phone('00000000-0000-0000-0000-00000000000b', 'short')$$), 'a reveal needs a reason');
select pg_temp.check((select admin_reveal_passenger_phone('00000000-0000-0000-0000-00000000000b', 'Calling about the report')
  = '+264 81 234 5678'), 'safety can reveal her phone');
reset role;
select pg_temp.check((select count(*) = 1 from admin_audit_log where action = 'profile.reveal_phone'
  and reason = 'Calling about the report' and admin_role = 'safety'), 'the reveal is in the audit log');
select pg_temp.check((select count(*) = 0 from admin_audit_log where changes::text like '%234 5678%' or changes::text like '%876 5432%'),
  'the audit log holds no phone numbers');

-- ---------- A rider still edits her own profile; deleting an account still works ----------
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000e', 'aal1');
update profiles set full_name = 'Eva S' where id = '00000000-0000-0000-0000-00000000000e';
reset role;
select pg_temp.check((select full_name = 'Eva S' from profiles where id = '00000000-0000-0000-0000-00000000000e'), 'a rider can still edit her own name');
delete from rides where rider_id = '00000000-0000-0000-0000-00000000000d';
delete from auth.users where id = '00000000-0000-0000-0000-00000000000d';
delete from profiles where id = '00000000-0000-0000-0000-00000000000d';
select pg_temp.check((select count(*) = 0 from account_actions), 'deleting the account removes its history');

\o
select 'ALL PASSENGERS CHECKS PASSED' as result;
