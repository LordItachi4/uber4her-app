-- Tests for 017_admin_live.sql: the live board (who may see it, which drivers and rides are in which list, no
-- phone numbers), the watch list, admin_mark_paid (with the note added in 018), the change signals, and that admins no longer read raw rows.
-- Run on a fresh database with schema.sql and ALL migrations (see privacy-test.sql for the commands), then:
--   psql -d p -v ON_ERROR_STOP=1 -f supabase/tests/admin-live-test.sql
-- The last line is "ALL LIVE CHECKS PASSED" when everything holds.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
\o /dev/null

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'LIVE CHECK FAILED: %', what; end if;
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
create function pg_temp.book(uid text) returns uuid language plpgsql as $$
declare q fare_quotes; rid uuid;
begin
  perform pg_temp.as_user(uid, 'aal1');
  q := quote_trip(-22.57, 17.09, -22.56, 17.08);
  insert into rides (rider_id, pickup_area, pickup_street, pickup_text, pickup_lat, pickup_lng, dropoff_area, dropoff_text,
                     dropoff_lat, dropoff_lng, payment_method, passengers, offered_fare, quote_id, trusted_contact_name, trusted_contact_phone)
  values (uid::uuid, 'Klein Windhoek', 'Nelson Mandela Ave', '7 Hidden St', -22.57, 17.09, 'CBD', 'Post Street Mall', -22.56, 17.08,
          'cash', '[{"name":"Test","type":"woman"}]', q.recommended, q.id, 'Mum', '+264 81 555 4444') returning id into rid;
  return rid;
end $$;

-- ---------- People ----------
-- A owner · O operations · Y safety · F finance · S support · B, D, E riders · C, G, H, I drivers
insert into auth.users values
 ('00000000-0000-0000-0000-00000000000a','a@x','{"full_name":"Ada Owner","phone":"+264810000001"}'),
 ('00000000-0000-0000-0000-000000000001','o@x','{"full_name":"Olga Ops","phone":"+264810000011"}'),
 ('00000000-0000-0000-0000-000000000002','y@x','{"full_name":"Yolanda Safety","phone":"+264810000012"}'),
 ('00000000-0000-0000-0000-00000000000f','f@x','{"full_name":"Fiina Finance","phone":"+264810000006"}'),
 ('00000000-0000-0000-0000-000000000005','s@x','{"full_name":"Saara Support","phone":"+264810000007"}'),
 ('00000000-0000-0000-0000-00000000000b','b@x','{"full_name":"Beata Rider","phone":"+264 81 234 5678"}'),
 ('00000000-0000-0000-0000-00000000000d','d@x','{"full_name":"Dina Nangolo","phone":"+264 81 876 5432"}'),
 ('00000000-0000-0000-0000-00000000000e','e@x','{"full_name":"Eva Shilongo","phone":"+264 85 111 2222"}'),
 ('00000000-0000-0000-0000-00000000000c','c@x','{"full_name":"Clara Driver","phone":"+264 81 000 0003","role":"driver"}'),
 ('00000000-0000-0000-0000-000000000006','g@x','{"full_name":"Gerda Slow","phone":"+264 81 000 0016","role":"driver"}'),
 ('00000000-0000-0000-0000-000000000007','h@x','{"full_name":"Hanna Gone","phone":"+264 81 000 0017","role":"driver"}'),
 ('00000000-0000-0000-0000-000000000008','i@x','{"full_name":"Ilse New","phone":"+264 81 000 0018","role":"driver"}');
update profiles set role = 'admin' where id in ('00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-00000000000f','00000000-0000-0000-0000-000000000005');
insert into admin_members (user_id, role) values
 ('00000000-0000-0000-0000-00000000000a','owner'), ('00000000-0000-0000-0000-000000000001','operations'),
 ('00000000-0000-0000-0000-000000000002','safety'), ('00000000-0000-0000-0000-00000000000f','finance'),
 ('00000000-0000-0000-0000-000000000005','support');
-- Clara: approved, online, on a trip. Gerda: online, last position 5 minutes ago (stale). Hanna: online but not
-- heard from for 20 minutes (left off the map). Ilse: applied, not approved. Gerda has a low rating.
set session_replication_role = replica;
insert into drivers (id, car_make, car_colour, plate, permit_number, permit_expiry, prdp_expiry, roadworthy_expiry,
                     insurance_expiry, police_clearance_date, id_number, licence_expiry, status, is_online, lat, lng, location_at)
select v.id::uuid, 'Toyota Corolla', 'White', v.plate, 'PPT-' || v.plate, '2030-01-01', '2030-01-01', '2030-01-01', '2030-01-01',
       current_date, '9001010012' || substr(v.plate, 3, 1), '2030-01-01', v.status, v.online, v.lat, v.lng, now() - v.age
from (values
  ('00000000-0000-0000-0000-00000000000c', 'N 1 W', 'approved', true, -22.57, 17.08, interval '20 seconds'),
  ('00000000-0000-0000-0000-000000000006', 'N 2 W', 'approved', true, -22.58, 17.07, interval '5 minutes'),
  ('00000000-0000-0000-0000-000000000007', 'N 3 W', 'approved', true, -22.59, 17.06, interval '20 minutes'),
  ('00000000-0000-0000-0000-000000000008', 'N 4 W', 'pending', false, null, null, null)) as v(id, plate, status, online, lat, lng, age);
update profiles set rating_avg = 3.1, rating_count = 5 where id = '00000000-0000-0000-0000-000000000006';
-- Beata on a trip with Clara now; Eva booked for two hours from now; a finished trip Clara has not marked paid.
insert into rides (id, code, rider_id, driver_id, pickup_area, pickup_text, pickup_lat, pickup_lng, dropoff_area, dropoff_text,
                   payment_method, passengers, offered_fare, fare, status, created_at, accepted_at, started_at, completed_at, paid,
                   scheduled_at, trusted_contact_phone)
values
 ('00000000-0000-0000-0000-000000000101','RLIVE1','00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000c',
  'Klein Windhoek','12 Secret St',-22.57,17.09,'CBD','Post Street Mall','cash','[{"name":"Beata","type":"woman"}]',100,100,'in_progress',
  now() - interval '30 minutes', now() - interval '25 minutes', now() - interval '12 minutes', null, false, null, '+264 81 999 0001'),
 ('00000000-0000-0000-0000-000000000102','RLATER','00000000-0000-0000-0000-00000000000e',null,
  'Olympia','3 Quiet St',-22.6,17.09,'CBD','Wernhil','eft','[{"name":"Eva","type":"woman"}]',90,null,'requested',
  now() - interval '1 hour', null, null, null, false, now() + interval '2 hours', null),
 ('00000000-0000-0000-0000-000000000104','RDONE4','00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000c',
  'Katutura','9 Home St',null,null,'CBD','Wernhil','eft','[{"name":"Beata","type":"woman"}]',90,90,'completed',
  now() - interval '2 days', now() - interval '2 days', now() - interval '2 days', now() - interval '2 days' + interval '25 minutes', false, null, null);
set session_replication_role = origin;

grant select, insert, update, delete on all tables in schema public to authenticated;
revoke all on admin_members, admin_audit_log, incident_notes, account_actions, admin_signals from authenticated;
grant select on admin_members, admin_audit_log, admin_signals to authenticated;
grant usage, select on all sequences in schema public to authenticated;
revoke all on sequence admin_audit_log_id_seq, account_actions_id_seq from authenticated;
set role authenticated;

-- Dina books a ride the normal way; it has been waiting 7 minutes.
select pg_temp.book('00000000-0000-0000-0000-00000000000d');
reset role;
update rides set created_at = now() - interval '7 minutes' where rider_id = '00000000-0000-0000-0000-00000000000d';
set role authenticated;

-- ---------- Who may see the board ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.check(pg_temp.fails($$select admin_live_board()$$), 'a rider cannot open the board');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select pg_temp.check(pg_temp.fails($$select admin_live_board()$$), 'a driver cannot open the board');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a', 'aal1');
select pg_temp.check(pg_temp.fails($$select admin_live_board()$$), 'an owner without the authenticator cannot open the board');

-- ---------- What the board holds (Support: the least-privileged role) ----------
select pg_temp.as_user('00000000-0000-0000-0000-000000000005');
create temp table b as select admin_live_board() as j;
select pg_temp.check((select jsonb_array_length(j->'drivers') = 2 from b), 'two drivers on the map (the one not heard from for 20 minutes is left off)');
select pg_temp.check((select x->>'first_name' = 'Clara' and x->>'ride_code' = 'RLIVE1' and x->>'ride_status' = 'in_progress'
  and not (x->>'stale')::boolean from b, jsonb_array_elements(j->'drivers') x where x->>'id' = '00000000-0000-0000-0000-00000000000c'),
  'Clara is shown on her trip');
select pg_temp.check((select (x->>'stale')::boolean and x->>'ride_code' is null
  from b, jsonb_array_elements(j->'drivers') x where x->>'id' = '00000000-0000-0000-0000-000000000006'),
  'Gerda is free and marked as not heard from');
select pg_temp.check((select jsonb_array_length(j->'waiting') = 1 from b), 'one request waiting (the one booked for later is not)');
select pg_temp.check((select x->>'rider_name' = 'Dina' and x->>'pickup_street' = 'Nelson Mandela Ave' and (x->>'offers')::int = 0
  and (x->>'waiting_since')::timestamptz < now() - interval '6 minutes' from b, jsonb_array_elements(j->'waiting') x),
  'the waiting request shows her first name, street, wait time and no offers');
select pg_temp.check((select jsonb_array_length(j->'under_way') = 1 from b), 'one ride under way');
select pg_temp.check((select x->>'code' = 'RLIVE1' and x->>'driver_name' = 'Clara' and x->>'lat' is null
  and (x->>'since')::timestamptz between now() - interval '13 minutes' and now() - interval '11 minutes'
  from b, jsonb_array_elements(j->'under_way') x), 'the trip under way shows names and time since the start, and no pickup point');
select pg_temp.check((select j::text !~ '(234 5678|876 5432|111 2222|555 4444|999 0001|Hidden|Secret|900101001|Driver|Rider|Nangolo)' from b),
  'no phone numbers, house addresses, ID numbers or surnames on the board');
select admin_live_board();
reset role;
select pg_temp.check((select count(*) = 1 from admin_audit_log where action = 'live_map.view' and admin_role = 'support'),
  'opening the board is logged once, not on every refresh');
set role authenticated;
-- An offer arrives (fixture).
reset role;
insert into ride_offers (ride_id, driver_id, amount) select id, '00000000-0000-0000-0000-000000000006', offered_fare
  from rides where rider_id = '00000000-0000-0000-0000-00000000000d';
set role authenticated;
select pg_temp.check((select (x->>'offers')::int = 1 from jsonb_array_elements(admin_live_board()->'waiting') x), 'offers are counted');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000f');
select pg_temp.check((select jsonb_array_length(admin_live_board()->'drivers') = 2), 'finance sees the board too (live.view)');

-- ---------- Watch list ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.check(pg_temp.fails($$select admin_watch_list()$$), 'a rider cannot read the watch list');
select pg_temp.as_user('00000000-0000-0000-0000-000000000005');
select pg_temp.check((select jsonb_array_length(j->'low_drivers') = 1 and j->'low_drivers'->0->>'full_name' = 'Gerda Slow'
  and j->'unpaid' = 'null'::jsonb and (j->>'open_requests')::int = 2 and (j->>'online_drivers')::int = 3
  from admin_watch_list() j), 'support sees low-rated drivers and counts, not unpaid trips');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000f');
select pg_temp.check((select j->'low_drivers' = 'null'::jsonb and jsonb_array_length(j->'unpaid') = 1
  and j->'unpaid'->0->>'code' = 'RDONE4' and j::text !~ '(234 5678|000 0003)' from admin_watch_list() j),
  'finance sees unpaid trips (no phone numbers), not driver ratings');

-- ---------- Mark paid ----------
select pg_temp.as_user('00000000-0000-0000-0000-000000000005');
select pg_temp.check(pg_temp.fails($$select admin_mark_paid('00000000-0000-0000-0000-000000000104', 'Driver confirmed cash by phone')$$), 'support cannot mark a trip paid');
select pg_temp.as_user('00000000-0000-0000-0000-000000000001');
select pg_temp.check(pg_temp.fails($$select admin_mark_paid('00000000-0000-0000-0000-000000000104', 'Driver confirmed cash by phone')$$), 'operations cannot mark a trip paid');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000f');
select pg_temp.check((select j = '{"id": "00000000-0000-0000-0000-000000000104", "paid": true}'::jsonb
  from admin_mark_paid('00000000-0000-0000-0000-000000000104', 'Driver confirmed cash by phone') j), 'finance marks it paid and gets back only the id');
select pg_temp.check(pg_temp.fails($$select admin_mark_paid('00000000-0000-0000-0000-000000000104', 'Driver confirmed cash by phone')$$), 'marking it paid twice is refused');
select pg_temp.check(pg_temp.fails($$select admin_mark_paid('00000000-0000-0000-0000-000000000101', 'Driver confirmed cash by phone')$$), 'a trip under way cannot be marked paid');
reset role;
select pg_temp.check((select count(*) = 1 from admin_audit_log where target_id = '00000000-0000-0000-0000-000000000104'
  and admin_role = 'finance'), 'marking paid is in the audit log');
set role authenticated;

-- ---------- Admins no longer read raw rows ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.check((select count(*) from rides) = 0 and (select count(*) from drivers) = 0 and (select count(*) from ride_offers) = 0
  and (select count(*) from profiles) = 1, 'the owner reads no raw rides, drivers or offers, and only her own profile');
select pg_temp.as_user('00000000-0000-0000-0000-000000000002');
select pg_temp.check((select count(*) from rides) = 0 and (select count(*) from profiles) = 1, 'safety reads no raw rows either');
-- Riders and drivers keep their access.
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b', 'aal1');
select pg_temp.check((select count(*) from rides) = 2, 'a rider reads her own rides');
select pg_temp.check((select count(*) from profiles) = 2, 'a rider on a trip reads her own profile and her driver''s');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c', 'aal1');
select pg_temp.check((select count(*) from drivers) = 1 and (select count(*) from rides where driver_id = '00000000-0000-0000-0000-00000000000c') = 2,
  'a driver reads her own row and her rides');
select pg_temp.as_user('00000000-0000-0000-0000-000000000006', 'aal1');
select pg_temp.check((select count(*) from ride_offers) = 1, 'a driver reads her own offer');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d', 'aal1');
select pg_temp.check((select count(*) from ride_offers) = 1, 'a rider reads offers on her ride');

-- ---------- Change signals ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b', 'aal1');
select pg_temp.check((select count(*) from admin_signals) = 0, 'a rider cannot read the signals');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a', 'aal1');
select pg_temp.check((select count(*) from admin_signals) = 0, 'an owner without the authenticator cannot read the signals');
select pg_temp.as_user('00000000-0000-0000-0000-000000000005');
select pg_temp.check((select count(*) from admin_signals) = 5, 'support reads the 5 signals');
select pg_temp.check(pg_temp.fails($$update admin_signals set changed_at = now() returning topic$$), 'the app cannot write a signal');
select pg_temp.check(not has_function_privilege('authenticated', 'admin_signal()', 'execute'), 'the app cannot call the signal function');
reset role;
create temp table t0 as select topic, changed_at from admin_signals;
select pg_sleep(0.02);
update drivers set lat = lat + 0.001, location_at = now() where id = '00000000-0000-0000-0000-00000000000c';
select pg_temp.check((select s.changed_at = t0.changed_at from admin_signals s join t0 using (topic) where topic = 'drivers'),
  'a driver position update does not fire a signal');
update drivers set is_online = false where id = '00000000-0000-0000-0000-000000000006';
select pg_temp.check((select s.changed_at > t0.changed_at from admin_signals s join t0 using (topic) where topic = 'drivers'),
  'a driver going offline fires the drivers signal');
update rides set notes = 'x' where id = '00000000-0000-0000-0000-000000000101';
select pg_temp.check((select s.changed_at > t0.changed_at from admin_signals s join t0 using (topic) where topic = 'rides'),
  'a ride change fires the rides signal');
select pg_temp.check((select s.changed_at = t0.changed_at from admin_signals s join t0 using (topic) where topic = 'incidents'),
  'other signals stay as they were');
select pg_temp.check(exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'admin_signals'),
  'signals are published for realtime');

\o
select 'ALL LIVE CHECKS PASSED' as result;
