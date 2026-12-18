-- Tests for 012_admin_overview.sql: correct figures, role limits, refusals, empty periods.
-- Run on a fresh database with schema.sql and ALL migrations (see privacy-test.sql for the commands), then:
--   psql -d p -v ON_ERROR_STOP=1 -f supabase/tests/admin-overview-test.sql
-- The last line is "ALL OVERVIEW CHECKS PASSED" when everything holds.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
\o /dev/null

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'OVERVIEW CHECK FAILED: %', what; end if;
  raise notice 'ok: %', what;
end $$;
create function pg_temp.fails(stmt text) returns boolean language plpgsql as $$
begin
  execute stmt;
  return false;
exception when others then
  return true;
end $$;

-- ---------- People ----------
-- A owner · F finance · S support · B and D riders · C approved driver (online) · E pending driver
insert into auth.users values
 ('00000000-0000-0000-0000-00000000000a','a@x','{"full_name":"Ada Owner","phone":"+264810000001"}'),
 ('00000000-0000-0000-0000-00000000000f','f@x','{"full_name":"Fiina Finance","phone":"+264810000006"}'),
 ('00000000-0000-0000-0000-000000000005','s@x','{"full_name":"Saara Support","phone":"+264810000007"}'),
 ('00000000-0000-0000-0000-00000000000b','b@x','{"full_name":"Beata Rider","phone":"+264810000002"}'),
 ('00000000-0000-0000-0000-00000000000d','d@x','{"full_name":"Dina Rider","phone":"+264810000004"}'),
 ('00000000-0000-0000-0000-00000000000c','c@x','{"full_name":"Clara Driver","phone":"+264810000003","role":"driver"}'),
 ('00000000-0000-0000-0000-00000000000e','e@x','{"full_name":"Emma Driver","phone":"+264810000005","role":"driver"}');
update profiles set role = 'admin' where id in ('00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000f',
  '00000000-0000-0000-0000-000000000005');
insert into admin_members (user_id, role) values
 ('00000000-0000-0000-0000-00000000000a','owner'),
 ('00000000-0000-0000-0000-00000000000f','finance'),
 ('00000000-0000-0000-0000-000000000005','support');
insert into drivers (id, car_make, car_colour, plate, permit_number, permit_expiry, prdp_expiry, roadworthy_expiry,
                     insurance_expiry, police_clearance_date, id_number, licence_expiry, selfie_path)
values
 ('00000000-0000-0000-0000-00000000000c','Toyota Corolla','White','N 1 W','PPT-1','2030-01-01','2030-01-01','2030-01-01','2030-01-01',
  current_date,'90010100123','2030-01-01','00000000-0000-0000-0000-00000000000c/s.jpg'),
 ('00000000-0000-0000-0000-00000000000e','Honda Fit','Blue','N 2 W','PPT-2','2030-01-01','2030-01-01','2030-01-01','2030-01-01',
  current_date,'91020200234','2030-01-01','00000000-0000-0000-0000-00000000000e/s.jpg');
update drivers set status = 'approved', is_online = true, lat = -22.56, lng = 17.08, location_at = now()
where id = '00000000-0000-0000-0000-00000000000c';

-- ---------- Rides (triggers off: these are fixtures, not app actions) ----------
-- The test period is 10-16 Dec 2026, Windhoek time (UTC+2).
set session_replication_role = replica;
insert into rides (id, code, rider_id, driver_id, pickup_area, pickup_text, pickup_lat, pickup_lng, dropoff_area, dropoff_text,
                   payment_method, passengers, trusted_contact_phone, offered_fare, fare, driver_earnings, paid, status,
                   created_at, completed_at) values
 ('00000000-0000-0000-0000-000000000101','R00001','00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000c',
  'Klein Windhoek','12 Secret St',-22.57,17.09,'CBD','x','cash','[{"name":"Beata","type":"woman"}]','+264819999999',100,100,90,true,'completed',
  '2026-12-11 10:00+02','2026-12-11 10:30+02'),
 ('00000000-0000-0000-0000-000000000102','R00002','00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000c',
  'Olympia','x',-22.58,17.08,'Eros','x','cash','[{"name":"Beata","type":"woman"}]',null,60,60,54,false,'completed',
  '2026-12-12 09:00+02','2026-12-12 09:40+02'),
 ('00000000-0000-0000-0000-000000000103','R00003','00000000-0000-0000-0000-00000000000d',null,
  'Katutura','x',-22.52,17.05,'CBD','x','cash','[{"name":"Dina","type":"woman"}]',null,50,null,null,false,'cancelled',
  '2026-12-12 20:00+02',null),
 ('00000000-0000-0000-0000-000000000104','R00004','00000000-0000-0000-0000-00000000000d',null,
  'Pioneers Park','x',-22.60,17.06,'CBD','x','cash','[{"name":"Dina","type":"woman"}]',null,45,null,null,false,'requested',
  '2026-12-16 23:30+02',null),
 ('00000000-0000-0000-0000-000000000105','R00005','00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000c',
  'CBD','x',-22.56,17.08,'Eros','x','cash','[{"name":"Beata","type":"woman"}]',null,50,50,45,true,'completed',
  '2026-12-09 23:50+02','2026-12-10 00:20+02'),
 ('00000000-0000-0000-0000-000000000106','R00006','00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000c',
  'Eros','x',-22.55,17.10,'CBD','x','cash','[{"name":"Beata","type":"woman"}]',null,70,70,63,false,'accepted',
  now(),null);
insert into negotiation_events (ride_id, actor_id, actor_role, action, created_at)
values ('00000000-0000-0000-0000-000000000103','00000000-0000-0000-0000-00000000000d','rider','cancelled','2026-12-12 20:05+02');
insert into incidents (reporter_id, kind, description, created_at)
values ('00000000-0000-0000-0000-00000000000b', 'sos', 'Help', now() - interval '5 minutes');
set session_replication_role = origin;

grant select, insert, update, delete on all tables in schema public to authenticated;
revoke all on admin_members, admin_audit_log from authenticated;
grant select on admin_members, admin_audit_log to authenticated;
grant usage, select on all sequences in schema public to authenticated;
revoke all on sequence admin_audit_log_id_seq from authenticated;
set role authenticated;

-- ---------- Owner with MFA ----------
set request.uid = '00000000-0000-0000-0000-00000000000a';
set request.jwt.claims = '{"aal":"aal2"}';
create temp table o as select admin_overview('2026-12-10 00:00+02', '2026-12-17 00:00+02') as j;
select pg_temp.check((select (j->>'total_rides')::int = 4 and (j->>'completed_rides')::int = 2 and (j->>'cancelled_rides')::int = 1
  and (j->>'open_rides')::int = 1 from o), 'ride counts for rides requested in the period');
select pg_temp.check((select (j->>'active_rides')::int from o) = 2, 'active rides right now');
select pg_temp.check((select (j->>'online_drivers')::int = 1 and (j->>'approved_drivers')::int = 1 from o), 'online and approved drivers');
select pg_temp.check((select (j->>'registered_passengers')::int = 2 and (j->>'pending_verifications')::int = 1 from o), 'passengers and pending drivers');
select pg_temp.check((select (j->>'trip_value')::numeric = 210 and (j->>'commission_owed')::numeric = 21 from o),
  'trip value and commission count rides completed in the period');
select pg_temp.check((select (j->>'paid_trips')::int = 2 and (j->>'unpaid_trips')::int = 1 from o), 'paid and unpaid trips');
select pg_temp.check((select (j->>'open_sos')::int from o) = 1, 'open SOS');
select pg_temp.check((select j::text not like '%+2648%' and j::text not like '%Secret%' from o), 'no phone numbers or addresses in the overview');

select pg_temp.check((select count(*) from admin_ride_series('2026-12-10 00:00+02', '2026-12-17 00:00+02')) = 7, 'seven daily buckets');
select pg_temp.check((select requested = 2 and completed = 1 and cancelled = 1
  from admin_ride_series('2026-12-10 00:00+02', '2026-12-17 00:00+02') where bucket = '2026-12-12 00:00+02'), '12 Dec bucket');
select pg_temp.check((select trip_value = 50 and commission_owed = 5
  from admin_ride_series('2026-12-10 00:00+02', '2026-12-17 00:00+02') where bucket = '2026-12-10 00:00+02'),
  'money is counted on the day the trip was completed');
select pg_temp.check((select sum(requested) = 4 and sum(trip_value) = 210 from admin_ride_series('2026-12-10 00:00+02', '2026-12-17 00:00+02')),
  'series adds up to the overview');
select pg_temp.check((select count(*) from admin_ride_series('2026-12-12 00:00+02', '2026-12-13 00:00+02')) = 24, 'one day gives 24 hourly buckets');
select pg_temp.check((select requested from admin_ride_series('2026-12-12 00:00+02', '2026-12-13 00:00+02') where bucket = '2026-12-12 20:00+02') = 1,
  'hourly bucket in Windhoek time');

select pg_temp.check((select count(*) from admin_recent_activity(50) where kind = 'incident.sos') = 1, 'activity shows SOS to the owner');
select pg_temp.check((select count(*) from admin_recent_activity(50) where kind = 'ride.cancelled' and title = 'Ride R00003 cancelled') = 1,
  'activity shows a cancellation');
select pg_temp.check((select count(*) from admin_recent_activity(3)) = 3, 'activity respects the limit');
select pg_temp.check((select bool_and(coalesce(title, '') || coalesce(detail, '') not like '%+264%' and coalesce(detail, '') not like '%Secret%')
  from admin_recent_activity(100)), 'no phone numbers or street addresses in activity');

select pg_temp.check((select jsonb_array_length(admin_live_map() -> 'drivers')) = 1, 'live map: one online driver');
select pg_temp.check((select (admin_live_map() -> 'drivers' -> 0 ->> 'on_trip')::boolean), 'live map: driver is on a trip');
select pg_temp.check((select jsonb_array_length(admin_live_map() -> 'pickups')) = 2, 'live map: requested and accepted pickups');
select pg_temp.check((select admin_live_map()::text not like '%Clara Driver%' and admin_live_map()::text like '%Clara%'), 'live map: first names only');
-- Since 020, the audit log is read through admin_audit_list.
select pg_temp.check((select (admin_audit_list(p_action => 'live_map.view') ->> 'total')::int = 1), 'live map read is logged once, not on every refresh');

-- Empty period: zeros, never errors or nulls.
create temp table e as select admin_overview('2020-01-01 00:00+02', '2020-01-08 00:00+02') as j;
select pg_temp.check((select (j->>'total_rides')::int = 0 and (j->>'trip_value')::numeric = 0 and (j->>'commission_owed')::numeric = 0 from e),
  'empty period gives zeros');
select pg_temp.check((select bool_and(requested = 0 and trip_value = 0) from admin_ride_series('2020-01-01 00:00+02', '2020-01-08 00:00+02')),
  'empty series gives zero buckets');
select pg_temp.check(pg_temp.fails($$select admin_overview('2026-12-17', '2026-12-10')$$), 'backwards period refused');
select pg_temp.check(pg_temp.fails($$select admin_overview('2020-01-01', '2026-01-01')$$), 'period over 400 days refused');

-- ---------- Finance: money yes, people and safety no ----------
set request.uid = '00000000-0000-0000-0000-00000000000f';
select pg_temp.check((select j ? 'trip_value' and not j ? 'registered_passengers' and not j ? 'open_sos'
  from (select admin_overview('2026-12-10 00:00+02', '2026-12-17 00:00+02') j) x), 'finance sees money, not people or SOS');
select pg_temp.check((select count(*) from admin_recent_activity(50) where kind like 'incident.%' or kind like 'driver.%' or kind like 'admin.%') = 0,
  'finance activity has no incidents, driver checks or admin actions');

-- ---------- Support: no money ----------
set request.uid = '00000000-0000-0000-0000-000000000005';
select pg_temp.check((select not j ? 'trip_value' and j ? 'registered_passengers'
  from (select admin_overview('2026-12-10 00:00+02', '2026-12-17 00:00+02') j) x), 'support sees people, not money');
select pg_temp.check((select bool_and(trip_value is null) from admin_ride_series('2026-12-10 00:00+02', '2026-12-17 00:00+02')),
  'support gets no money in the series');
select pg_temp.check((select count(*) from admin_recent_activity(50) where kind like 'incident.%') = 0, 'support activity has no incidents');

-- ---------- Refused ----------
set request.uid = '00000000-0000-0000-0000-00000000000a';
set request.jwt.claims = '{"aal":"aal1"}';
select pg_temp.check(pg_temp.fails($$select admin_overview(now() - interval '1 day', now())$$), 'owner without MFA refused (overview)');
select pg_temp.check(pg_temp.fails($$select admin_live_map()$$), 'owner without MFA refused (live map)');
set request.jwt.claims = '{"aal":"aal2"}';
set request.uid = '00000000-0000-0000-0000-00000000000b';
select pg_temp.check(pg_temp.fails($$select admin_overview(now() - interval '1 day', now())$$), 'rider refused (overview)');
select pg_temp.check(pg_temp.fails($$select * from admin_ride_series(now() - interval '1 day', now())$$), 'rider refused (series)');
select pg_temp.check(pg_temp.fails($$select * from admin_recent_activity(5)$$), 'rider refused (activity)');
select pg_temp.check(pg_temp.fails($$select admin_live_map()$$), 'rider refused (live map)');
set request.uid = '00000000-0000-0000-0000-00000000000c';
select pg_temp.check(pg_temp.fails($$select admin_overview(now() - interval '1 day', now())$$), 'driver refused (overview)');

\o
\echo ALL OVERVIEW CHECKS PASSED
