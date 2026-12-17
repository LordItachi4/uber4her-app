-- Tests for 015_admin_rides.sql: who may list, open, cancel and reveal rides; what the list shows;
-- filters and search; commission only for finance; the cancel rules and the audit log.
-- Run on a fresh database with schema.sql and ALL migrations (see privacy-test.sql for the commands), then:
--   psql -d p -v ON_ERROR_STOP=1 -f supabase/tests/admin-rides-test.sql
-- The last line is "ALL RIDES CHECKS PASSED" when everything holds.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
\o /dev/null

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'RIDES CHECK FAILED: %', what; end if;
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
-- A owner · O operations · Y safety · F finance · S support · B rider · C driver · D another rider
insert into auth.users values
 ('00000000-0000-0000-0000-00000000000a','a@x','{"full_name":"Ada Owner","phone":"+264810000001"}'),
 ('00000000-0000-0000-0000-000000000001','o@x','{"full_name":"Olga Ops","phone":"+264810000011"}'),
 ('00000000-0000-0000-0000-000000000002','y@x','{"full_name":"Yolanda Safety","phone":"+264810000012"}'),
 ('00000000-0000-0000-0000-00000000000f','f@x','{"full_name":"Fiina Finance","phone":"+264810000006"}'),
 ('00000000-0000-0000-0000-000000000005','s@x','{"full_name":"Saara Support","phone":"+264810000007"}'),
 ('00000000-0000-0000-0000-00000000000b','b@x','{"full_name":"Beata Rider","phone":"+264 81 000 0002"}'),
 ('00000000-0000-0000-0000-00000000000d','d@x','{"full_name":"Dina Nangolo","phone":"+264 81 000 0004"}'),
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
insert into push_tokens (token, user_id) values ('tok-rider-b','00000000-0000-0000-0000-00000000000b'),
 ('tok-rider-d','00000000-0000-0000-0000-00000000000d'), ('tok-driver-c','00000000-0000-0000-0000-00000000000c');

-- Fixture rides (not app actions): one in progress, one looking for a driver, one booked for tomorrow,
-- one finished last week (EFT, with commission and a rating), one cancelled 40 days ago.
set session_replication_role = replica;
insert into rides (id, code, rider_id, driver_id, pickup_area, pickup_text, pickup_lat, pickup_lng, dropoff_area, dropoff_text,
                   dropoff_lat, dropoff_lng, payment_method, passengers, trusted_contact_name, trusted_contact_phone,
                   offered_fare, fare, status, created_at, scheduled_at, completed_at, commission_pct, driver_earnings)
values
 ('00000000-0000-0000-0000-000000000101','RLIVE1','00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000c',
  'Klein Windhoek','12 Secret St',-22.57,17.09,'CBD','Post Street Mall',-22.56,17.08,'cash',
  '[{"name":"Beata","type":"woman"},{"name":"Tom","type":"boy"}]','Mama','+264 81 999 9999',100,100,'in_progress',
  now() - interval '20 minutes', null, null, null, null),
 ('00000000-0000-0000-0000-000000000102','RWAIT2','00000000-0000-0000-0000-00000000000d',null,
  'Olympia','7 Hidden Rd',-22.60,17.09,'Eros','Eros Airport',-22.61,17.08,'ewallet','[{"name":"Dina","type":"woman"}]',
  null,null,60,null,'requested', now() - interval '3 minutes', null, null, null, null),
 ('00000000-0000-0000-0000-000000000103','RSCHD3','00000000-0000-0000-0000-00000000000b',null,
  'Ludwigsdorf','1 Private Ln',-22.58,17.10,'Hosea Kutako','Airport',-22.48,17.47,'cash','[{"name":"Beata","type":"woman"}]',
  null,null,400,null,'requested', now() - interval '1 hour', now() + interval '1 day', null, null, null),
 ('00000000-0000-0000-0000-000000000104','RDONE4','00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000c',
  'Katutura','9 Home St',-22.53,17.05,'CBD','Wernhil',-22.56,17.08,'eft','[{"name":"Beata","type":"woman"}]',
  null,null,90,90,'completed', now() - interval '6 days', null, now() - interval '6 days' + interval '25 minutes', 15, 76.5),
 ('00000000-0000-0000-0000-000000000105','RCANC5','00000000-0000-0000-0000-00000000000d',null,
  'Khomasdal','4 Quiet Ave',-22.55,17.04,'CBD','Maerua Mall',-22.58,17.09,'cash','[{"name":"Dina","type":"woman"}]',
  null,null,50,null,'cancelled', now() - interval '40 days', null, null, null, null);
update rides set cancelled_by = 'rider', cancel_reason = 'Changed plans' where id = '00000000-0000-0000-0000-000000000105';
insert into ride_offers (ride_id, driver_id, amount, status)
values ('00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-00000000000c',100,'chosen');
insert into negotiation_events (ride_id, actor_id, actor_role, action, amount)
values ('00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-00000000000b','rider','requested',100);
insert into ratings (ride_id, rater_id, ratee_id, stars, comment)
values ('00000000-0000-0000-0000-000000000104','00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000c',5,'Lovely');
insert into incidents (ride_id, reporter_id, kind, description)
values ('00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-00000000000b','report','Driver took a strange route');
set session_replication_role = origin;

grant select, insert, update, delete on all tables in schema public to authenticated;
revoke all on admin_members, admin_audit_log, incident_notes from authenticated;
grant select on admin_members, admin_audit_log to authenticated;
grant usage, select on all sequences in schema public to authenticated;
set role authenticated;

-- ---------- Who may see the list ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.check(pg_temp.fails($$select admin_rides_list()$$), 'a rider cannot list rides');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a', 'aal1');
select pg_temp.check(pg_temp.fails($$select admin_rides_list()$$), 'an owner without the authenticator cannot list rides');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.check((select (j->>'total')::int = 2 and j->'counts' = '{"active":2,"scheduled":1,"completed":1,"cancelled":1,"all":5}'
  from admin_rides_list() j), 'active tab: in progress + waiting; counts per tab');
select pg_temp.check((select j->'rows'->0->>'code' = 'RWAIT2' from admin_rides_list() j), 'newest first');
select pg_temp.check((select (j->>'total')::int = 1 and j->'rows'->0->>'code' = 'RSCHD3' from admin_rides_list('scheduled') j),
  'a booking for tomorrow is in Scheduled');
select pg_temp.check((select j::text not like '%000 000%' and j::text not like '%Secret%' and j::text not like '%999 9999%'
  and j::text not like '%Nangolo%' and j::text not like '%-22.%' from admin_rides_list('all') j),
  'the list holds no phones, street addresses, surnames or positions');
select pg_temp.check((select j->'rows'->0->>'rider_name' = 'Dina' from admin_rides_list() j), 'first names only');
select pg_temp.check((select (j->'rows'->1->>'incident_count')::int = 1 from admin_rides_list() j), 'owner sees the incident count');

-- Filters and search
select pg_temp.check((select (j->>'total')::int = 3 and (j->'counts'->>'all')::int = 3
  from admin_rides_list('all', now() - interval '1 day', null) j), 'today filter');
select pg_temp.check((select (j->>'total')::int = 4 from admin_rides_list('all', now() - interval '30 days', now()) j), '30 days filter');
select pg_temp.check((select (j->>'total')::int = 1 and j->'rows'->0->>'code' = 'RDONE4'
  from admin_rides_list('all', null, null, 'eft') j), 'payment filter');
select pg_temp.check((select (j->>'total')::int = 1 and j->'rows'->0->>'code' = 'RLIVE1'
  from admin_rides_list('all', null, null, null, true) j), 'has-an-incident filter');
select pg_temp.check((select (j->>'total')::int = 1 from admin_rides_list('all', null, null, null, false, 'rdone') j), 'search by code');
select pg_temp.check((select (j->>'total')::int = 3 from admin_rides_list('all', null, null, null, false, 'beata') j), 'search by rider name');
select pg_temp.check((select (j->>'total')::int = 2 from admin_rides_list('all', null, null, null, false, 'Clara') j), 'search by driver name');
select pg_temp.check((select (j->>'total')::int = 0 from admin_rides_list('all', null, null, null, false, '%') j), 'a % in search is literal');
select pg_temp.check(pg_temp.fails($$select admin_rides_list('bogus')$$), 'an unknown tab is refused');
select pg_temp.check(pg_temp.fails($$select admin_rides_list('all', null, null, 'bitcoin')$$), 'an unknown payment method is refused');
select pg_temp.check(pg_temp.fails($$select admin_rides_list('all', now(), now() - interval '1 day')$$), 'a backwards period is refused');
select pg_temp.check((select jsonb_array_length(j->'rows') = 0 and (j->>'total')::int = 5 from admin_rides_list('all', p_page => 2) j),
  'page 2 is empty with 5 rides');

-- ---------- One ride ----------
select pg_temp.check((select j->'rider'->>'phone_masked' not like '%000 0002%' and j->>'trusted_contact_phone_masked' not like '%999 9999%'
  and j::text not like '%999 9999%' and j->'passengers' = '{"woman":1,"boy":1}' and j::text not like '%Tom%'
  and jsonb_array_length(j->'offers') = 1 and jsonb_array_length(j->'timeline') = 1 and jsonb_array_length(j->'incidents') = 1
  from admin_ride_detail('00000000-0000-0000-0000-000000000101') j), 'ride page: masked phones, passenger types only, offers, timeline, incidents');
select pg_temp.check((select (j->'fares'->>'commission')::numeric = 13.5 and (j->'fares'->>'commission_pct')::numeric = 15
  and jsonb_array_length(j->'ratings') = 1 from admin_ride_detail('00000000-0000-0000-0000-000000000104') j),
  'the owner sees the commission and the rating');

select pg_temp.as_user('00000000-0000-0000-0000-00000000000f');
select pg_temp.check((select (j->'fares'->>'commission')::numeric = 13.5 and j->'incidents' = 'null'::jsonb
  from admin_ride_detail('00000000-0000-0000-0000-000000000104') j), 'finance sees the commission but not incidents');
select pg_temp.check((select j->'rows'->1->'incident_count' = 'null'::jsonb from admin_rides_list() j),
  'finance does not see incident counts in the list');
select pg_temp.as_user('00000000-0000-0000-0000-000000000005');
select pg_temp.check((select j->'fares'->'commission' = 'null'::jsonb and j->'fares'->'driver_earnings' = 'null'::jsonb
  and j->'fares'->'commission_pct' = 'null'::jsonb and j->'incidents' = 'null'::jsonb
  from admin_ride_detail('00000000-0000-0000-0000-000000000104') j), 'support sees no commission and no incidents');
select pg_temp.check((select (j->>'total')::int = 2 from admin_rides_list() j), 'support can view the list');

-- ---------- Cancel ----------
select pg_temp.check(pg_temp.fails($$select admin_cancel_ride('00000000-0000-0000-0000-000000000102', 'Rider asked us by phone')$$),
  'support cannot cancel');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000f');
select pg_temp.check(pg_temp.fails($$select admin_cancel_ride('00000000-0000-0000-0000-000000000102', 'Rider asked us by phone')$$),
  'finance cannot cancel');
select pg_temp.as_user('00000000-0000-0000-0000-000000000001');
select pg_temp.check(pg_temp.fails($$select admin_cancel_ride('00000000-0000-0000-0000-000000000102', 'short')$$),
  'a cancel needs a reason of at least 10 characters');
select pg_temp.check(pg_temp.fails($$select admin_cancel_ride('00000000-0000-0000-0000-000000000104', 'Rider asked us by phone')$$),
  'a completed ride cannot be cancelled');
select pg_temp.check(pg_temp.fails($$select admin_cancel_ride('00000000-0000-0000-0000-000000000105', 'Rider asked us by phone')$$),
  'a cancelled ride cannot be cancelled again');
select pg_temp.check(pg_temp.fails($$select cancel_ride('00000000-0000-0000-0000-000000000102', 'Cancelled by admin')$$),
  'an admin can no longer use the app''s own cancel');
select admin_cancel_ride('00000000-0000-0000-0000-000000000102', '  Rider asked us by phone, no driver came  ');
reset role;
select pg_temp.check((select status = 'cancelled' and cancelled_by = 'admin' and cancel_reason = 'Rider asked us by phone, no driver came'
  from rides where id = '00000000-0000-0000-0000-000000000102'), 'operations cancelled it with the reason');
select pg_temp.check((select count(*) = 1 from admin_audit_log where action = 'ride.cancel'
  and target_id = '00000000-0000-0000-0000-000000000102' and reason = 'Rider asked us by phone, no driver came'
  and admin_role = 'operations'), 'the cancel writes one audit row with the reason');
select pg_temp.check((select count(*) = 1 from negotiation_events where ride_id = '00000000-0000-0000-0000-000000000102'
  and action = 'cancelled'), 'the ride timeline shows the cancel');
select pg_temp.check((select count(*) = 0 from admin_audit_log where changes::text like '%7 Hidden%' or changes::text like '%-22.6%'),
  'the audit log holds no addresses or positions');

select pg_temp.check((select count(*) = 1 from net.sent where body::text like '%tok-rider-d%' and body::text like '%RWAIT2%'
  and body::text not like '%no driver came%'), 'the rider is told, without the admin''s internal reason');

-- An admin can end a trip that has started; both the rider and the driver are told
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-000000000002');
select admin_cancel_ride('00000000-0000-0000-0000-000000000101', 'Trip stopped after the report, rider is safe');
reset role;
select pg_temp.check((select count(*) = 1 from net.sent where body::text like '%tok-driver-c%' and body::text like '%RLIVE1%'
  and body::text not like '%rider is safe%'), 'the driver is told too');
select pg_temp.check((select count(*) = 1 from net.sent where body::text like '%tok-rider-b%' and body::text like '%RLIVE1%'
  and body::text not like '%rider is safe%'), 'and the rider');

-- The rider and driver can still cancel their own rides
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
select pg_temp.check(pg_temp.fails($$select cancel_ride('00000000-0000-0000-0000-000000000103', 'x')$$),
  'another rider cannot cancel it');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.check((select status = 'cancelled' and cancelled_by = 'rider'
  from cancel_ride('00000000-0000-0000-0000-000000000103', 'No longer need it')), 'a rider can still cancel her own ride');

-- ---------- Reveal ----------
select pg_temp.as_user('00000000-0000-0000-0000-000000000001');
select pg_temp.check(pg_temp.fails($$select admin_reveal_ride_contact('00000000-0000-0000-0000-000000000101', 'rider', 'Need to call her now')$$),
  'operations cannot reveal phone numbers');
select pg_temp.as_user('00000000-0000-0000-0000-000000000002');
select pg_temp.check(pg_temp.fails($$select admin_reveal_ride_contact('00000000-0000-0000-0000-000000000101', 'rider', 'short')$$),
  'a reveal needs a reason');
select pg_temp.check(pg_temp.fails($$select admin_reveal_ride_contact('00000000-0000-0000-0000-000000000101', 'mother', 'Need to call her now')$$),
  'only rider, driver or trusted contact');
select pg_temp.check((select admin_reveal_ride_contact('00000000-0000-0000-0000-000000000101', 'trusted_contact', 'Checking she got home')
  = '+264 81 999 9999'), 'safety can reveal the trusted contact');
select pg_temp.check((select admin_reveal_ride_contact('00000000-0000-0000-0000-000000000101', 'driver', 'Driver not answering app')
  = '+264 81 000 0003'), 'safety can reveal the driver phone');
reset role;
select pg_temp.check((select count(*) = 1 from admin_audit_log where action = 'ride.reveal_trusted_contact'
  and reason = 'Checking she got home' and admin_role = 'safety'), 'the reveal is in the audit log');
select pg_temp.check((select count(*) = 2 from admin_audit_log where action like 'ride.reveal_%'), 'each reveal writes one row');
select pg_temp.check((select count(*) = 0 from admin_audit_log where changes::text like '%999 9999%' or changes::text like '%000 0003%'),
  'the audit log holds no phone numbers');

-- ---------- Nobody signed out can call anything ----------
set role authenticated;
select pg_temp.check(pg_temp.fails($$select admin_ride_tab(r) from rides r$$), 'signed-in users cannot call the internal helper');
reset role;
-- (A plain role with no grants stands in for anon, which only exists on Supabase.)
create role rides_test_nobody;
grant usage on schema public to rides_test_nobody;
set role rides_test_nobody;
select pg_temp.check(pg_temp.fails($$select admin_rides_list()$$), 'anon cannot list');
select pg_temp.check(pg_temp.fails($$select admin_ride_tab(r) from rides r$$), 'anon cannot call the helper');
reset role;
drop owned by rides_test_nobody;
drop role rides_test_nobody;

\o
select 'ALL RIDES CHECKS PASSED' as result;
