-- Tests for 024_driver_online.sql (Task D3): going online with every reason at once, going offline,
-- checked location updates, online sessions, and the guard against the phone writing these itself.
-- Run on a fresh database with schema.sql and ALL migrations (see privacy-test.sql for the commands), then:
--   psql -d p -v ON_ERROR_STOP=1 -f supabase/tests/driver-online-test.sql
-- The last line is "ALL D3 DRIVER ONLINE CHECKS PASSED" when everything holds.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
\o /dev/null

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'D3 ONLINE CHECK FAILED: %', what; end if;
  raise notice 'ok: %', what;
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
-- The live API runs as 'authenticated'; the local shim gives that role no table rights by default.
grant select, insert, update on public.drivers, public.profiles to authenticated;
grant select on public.rides to authenticated;

-- ---------- People ----------
-- C approved driver · E driver with an expired document, blocked · P pending driver · B rider
insert into auth.users values
 ('00000000-0000-0000-0000-00000000000b','b@x','{"full_name":"Beata Rider","phone":"+264 81 000 0002"}'),
 ('00000000-0000-0000-0000-00000000000c','c@x','{"full_name":"Clara Driver","phone":"+264 81 000 0003","role":"driver"}'),
 ('00000000-0000-0000-0000-00000000000e','e@x','{"full_name":"Emma Driver","phone":"+264 81 000 0005","role":"driver"}'),
 ('00000000-0000-0000-0000-00000000000f','f@x','{"full_name":"Pia Pending","phone":"+264 81 000 0006","role":"driver"}');
insert into drivers (id, car_make, car_colour, plate, permit_number, permit_expiry, prdp_expiry, roadworthy_expiry,
                     insurance_expiry, police_clearance_date, id_number, licence_expiry, selfie_path)
values ('00000000-0000-0000-0000-00000000000c','Toyota Corolla','White','N 1 W','PPT-1','2030-01-01','2030-01-01','2030-01-01',
        '2030-01-01',current_date,'90010100123','2030-01-01','00000000-0000-0000-0000-00000000000c/s.jpg'),
       ('00000000-0000-0000-0000-00000000000e','VW Polo','Red','N 2 W','PPT-2','2030-01-01','2030-01-01','2030-01-01',
        '2020-12-02',current_date,'90010100124','2030-01-01','00000000-0000-0000-0000-00000000000e/s.jpg'),
       ('00000000-0000-0000-0000-00000000000f','Kia Picanto','Blue','N 3 W','PPT-3','2030-01-01','2030-01-01','2030-01-01',
        '2030-01-01',current_date,'90010100125','2030-01-01','00000000-0000-0000-0000-00000000000f/s.jpg');
set session_replication_role = replica; -- fixture approval, not an admin action
update drivers set status = 'approved' where id in ('00000000-0000-0000-0000-00000000000c','00000000-0000-0000-0000-00000000000e');
update profiles set blocked = true where id = '00000000-0000-0000-0000-00000000000e';
set session_replication_role = origin;

-- ---------- Going online ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000e');
set role authenticated;
select pg_temp.check(
  (r->>'online')::boolean = false
  and (select array_agg(x->>'check' order by x->>'check') from jsonb_array_elements(r->'failed') x) = array['account','documents','location'],
  'refusal lists every failed check at once (account, documents, location)')
from (select driver_go_online(-33.9, 18.4, 10) r) t;
select pg_temp.check((select x->>'message' from jsonb_array_elements(r->'failed') x where x->>'check' = 'documents') like 'Insurance expired 2 Dec 2020%',
  'documents reason names the expired document and date')
from (select driver_go_online(-22.56, 17.07, 10) r) t;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000f');
select pg_temp.check((driver_go_online(-22.56, 17.07, 10)->'failed'->0->>'check') = 'approved', 'pending driver refused: approved');

select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select pg_temp.check((driver_go_online(-22.56, 17.07, 500)->'failed'->0->>'message') like 'Your location is only accurate to 500 m%', 'poor accuracy refused');
select pg_temp.check((driver_go_online(null, null, null)->'failed'->0->>'check') = 'location', 'no location refused');
select pg_temp.check((select not is_online from drivers where id = '00000000-0000-0000-0000-00000000000c'), 'still offline after refusals');

-- The phone can no longer set itself online or write its own position.
select pg_temp.check(pg_temp.error_of($$update drivers set is_online = true where id = '00000000-0000-0000-0000-00000000000c'$$)
  = 'Please update the app to go online', 'direct is_online = true refused');
select pg_temp.check(pg_temp.error_of($$update drivers set lat = -22.5, lng = 17.1, location_at = now() where id = '00000000-0000-0000-0000-00000000000c'$$)
  = 'Please update the app to share your location', 'direct position write refused');
select pg_temp.check(pg_temp.error_of($$update drivers set min_fare = 40 where id = '00000000-0000-0000-0000-00000000000c'$$) is null,
  'other own-row updates (minimum fare) still work');

select pg_temp.check((driver_go_online(-22.56, 17.07, 12)->>'online')::boolean, 'eligible driver goes online');
reset role;
select pg_temp.check((select is_online and lat = -22.56 and location_accuracy = 12 and went_online_at is not null
  from drivers where id = '00000000-0000-0000-0000-00000000000c'), 'online with position, accuracy and start time saved');
select pg_temp.check((select count(*) = 1 from driver_online_sessions where driver_id = '00000000-0000-0000-0000-00000000000c' and ended_at is null),
  'one open session');
set role authenticated;
select pg_temp.check(pg_temp.error_of('select count(*) from driver_online_sessions') like 'permission denied%', 'sessions not readable directly');

-- ---------- Location updates ----------
select pg_temp.check(driver_update_location(-22.561, 17.071, 8)->>'reason' = 'too_soon', 'second save within 5 s skipped');
reset role;
update drivers set location_at = now() - interval '10 seconds' where id = '00000000-0000-0000-0000-00000000000c';
set role authenticated;
select pg_temp.check(pg_temp.error_of('select driver_update_location(-33.9, 18.4, 8)') = 'This location is outside Namibia', 'outside Namibia refused');
select pg_temp.check(driver_update_location(-22.0, 17.07, 8)->>'reason' = 'jump', '60 km in 10 s refused as a jump');
select pg_temp.check((driver_update_location(-22.5615, 17.0705, 8)->>'saved')::boolean, 'normal move saved');
reset role;
select pg_temp.check((select lat = -22.5615 from drivers where id = '00000000-0000-0000-0000-00000000000c'), 'saved position stored');
update drivers set location_at = now() - interval '1 hour' where id = '00000000-0000-0000-0000-00000000000c';
set role authenticated;
select pg_temp.check((driver_update_location(-22.0, 17.07, 8)->>'saved')::boolean, '60 km after an hour is allowed');

-- ---------- Going offline ----------
reset role;
set session_replication_role = replica;
insert into rides (id, code, rider_id, driver_id, pickup_area, pickup_text, pickup_lat, pickup_lng, dropoff_area, dropoff_text,
                   payment_method, passengers, offered_fare, fare, status)
values ('00000000-0000-0000-0000-000000000101','RLIVE1','00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000c',
        'Klein Windhoek','12 St',-22.57,17.09,'CBD','Mall','cash','[{"name":"Beata","type":"woman"}]',100,100,'in_progress');
set session_replication_role = origin;
set role authenticated;
select pg_temp.check(pg_temp.error_of('select driver_go_offline()') = 'Finish or cancel your current ride before going offline',
  'going offline during a ride refused');
reset role;
update rides set status = 'completed' where id = '00000000-0000-0000-0000-000000000101';
set role authenticated;
select driver_go_offline();
reset role;
select pg_temp.check((select not is_online and lat is null and lng is null and location_at is null and went_online_at is null
  from drivers where id = '00000000-0000-0000-0000-00000000000c'), 'offline wipes position');
select pg_temp.check((select ended_at is not null and end_reason = 'driver' from driver_online_sessions
  where driver_id = '00000000-0000-0000-0000-00000000000c' order by started_at desc limit 1), 'session closed with reason driver');
set role authenticated;
select pg_temp.check(pg_temp.error_of('select driver_update_location(-22.56, 17.07, 8)') = 'You are offline. Go online to share your location.',
  'update while offline refused');
select pg_temp.check(pg_temp.error_of($$update drivers set lat = -22.5 where id = '00000000-0000-0000-0000-00000000000c'$$)
  = 'Please update the app to share your location', 'direct position write refused while offline');

-- Old phones can still go offline directly, and their position is wiped too.
select driver_go_online(-22.56, 17.07, 12);
select pg_temp.check(pg_temp.error_of($$update drivers set is_online = false where id = '00000000-0000-0000-0000-00000000000c'$$) is null,
  'direct offline still allowed');
reset role;
select pg_temp.check((select not is_online and lat is null from drivers where id = '00000000-0000-0000-0000-00000000000c'),
  'direct offline wipes position');

-- ---------- The server takes her offline ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
set role authenticated;
select driver_go_online(-22.56, 17.07, 12);
reset role;
set session_replication_role = replica;
update drivers set insurance_expiry = current_date - 1, location_at = now() - interval '10 seconds' where id = '00000000-0000-0000-0000-00000000000c';
set session_replication_role = origin;
set role authenticated;
select pg_temp.check(driver_update_location(-22.5601, 17.0701, 8)->>'reason' = 'not_eligible', 'expired document noticed on the next update');
reset role;
select pg_temp.check((select not is_online and lat is null from drivers where id = '00000000-0000-0000-0000-00000000000c'), 'taken offline');
select pg_temp.check((select end_reason = 'not_eligible' from driver_online_sessions
  where driver_id = '00000000-0000-0000-0000-00000000000c' order by started_at desc limit 1), 'session reason not_eligible');

-- A paused account: the team's change ends the session as paused.
select pg_temp.as_user(null);
update drivers set insurance_expiry = '2030-01-01', status = 'approved' where id = '00000000-0000-0000-0000-00000000000c';
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
set role authenticated;
select driver_go_online(-22.56, 17.07, 12);
reset role;
select pg_temp.as_user(null);
update drivers set status = 'suspended' where id = '00000000-0000-0000-0000-00000000000c';
select pg_temp.check((select end_reason = 'paused' from driver_online_sessions
  where driver_id = '00000000-0000-0000-0000-00000000000c' order by started_at desc limit 1), 'suspension ends the session as paused');
select pg_temp.check((select count(*) = 0 from driver_online_sessions where ended_at is null), 'no session left open');

-- ---------- Time online today ----------
insert into driver_online_sessions (driver_id, started_at, ended_at, end_reason)
values ('00000000-0000-0000-0000-00000000000e', now() - interval '50 minutes', now() - interval '20 minutes', 'driver');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000e');
set role authenticated;
select pg_temp.check(driver_online_today() between 29 and 31 or extract(hour from now() at time zone 'Africa/Windhoek') < 1,
  'minutes online today counted');
select pg_temp.check(pg_temp.error_of('select in_namibia(-22.5, 17.0)') like 'permission denied%', 'internal helpers not callable');
reset role;
\o
select 'ALL D3 DRIVER ONLINE CHECKS PASSED';
