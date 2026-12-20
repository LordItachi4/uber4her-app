-- Tests for 010_privacy.sql: who can see personal data and live locations.
-- Run on a fresh database with schema.sql and ALL migrations (storage-shim.sql before 005), e.g.
--   createdb p && psql -d p -f supabase/tests/local-shim.sql && psql -d p -f supabase/tests/storage-shim.sql \
--     && sed "s/^create extension if not exists pg_net;//" supabase/setup-all.sql | psql -d p \
--     && psql -d p -v ON_ERROR_STOP=1 -f supabase/tests/privacy-test.sql
-- Unlike the older test files, this one is pass/fail: the first failed check stops it with
-- "PRIVACY CHECK FAILED: ...". The last line is "ALL PRIVACY CHECKS PASSED" when everything holds.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
\o /dev/null

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'PRIVACY CHECK FAILED: %', what; end if;
  raise notice 'ok: %', what;
end $$;

-- ---------- People ----------
-- A admin · B rider · D another rider (stranger) · C and E approved drivers
insert into auth.users values
 ('00000000-0000-0000-0000-00000000000a','a@x','{"full_name":"Ada Admin","phone":"+264810000001"}'),
 ('00000000-0000-0000-0000-00000000000b','b@x','{"full_name":"Beata Rider","phone":"+264810000002"}'),
 ('00000000-0000-0000-0000-00000000000d','d@x','{"full_name":"Dina Stranger","phone":"+264810000004"}'),
 ('00000000-0000-0000-0000-00000000000c','c@x','{"full_name":"Clara Driver","phone":"+264810000003","role":"driver"}'),
 ('00000000-0000-0000-0000-00000000000e','e@x','{"full_name":"Emma Driver","phone":"+264810000005","role":"driver"}');
update profiles set role = 'admin' where id = '00000000-0000-0000-0000-00000000000a';
insert into admin_members (user_id, role) values ('00000000-0000-0000-0000-00000000000a', 'owner') on conflict do nothing; -- 011_admin_foundation
insert into drivers (id, car_make, car_colour, plate, permit_number, permit_expiry, prdp_expiry, roadworthy_expiry,
                     insurance_expiry, police_clearance_date, id_number, licence_expiry, selfie_path)
values
 ('00000000-0000-0000-0000-00000000000c','Toyota Corolla','White','N 1 W','PPT-1','2030-01-01','2030-01-01','2030-01-01','2030-01-01',
  current_date,'90010100123','2030-01-01','00000000-0000-0000-0000-00000000000c/s.jpg'),
 ('00000000-0000-0000-0000-00000000000e','Honda Fit','Blue','N 2 W','PPT-2','2030-01-01','2030-01-01','2030-01-01','2030-01-01',
  current_date,'91020200234','2030-01-01','00000000-0000-0000-0000-00000000000e/s.jpg');
update drivers set status = 'approved', is_online = true, lat = -22.56, lng = 17.08, location_at = now();

grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
set role authenticated;

-- ---------- Rider B books ----------
set request.uid = '00000000-0000-0000-0000-00000000000b';
select id as qid, recommended as rec from quote_trip(-22.57, 17.08, -22.60, 17.09) \gset
insert into rides (rider_id, pickup_text, pickup_street, pickup_area, pickup_lat, pickup_lng, dropoff_text, dropoff_area,
                   dropoff_lat, dropoff_lng, payment_method, passengers, offered_fare, quote_id,
                   trusted_contact_name, trusted_contact_phone, notes)
values ('00000000-0000-0000-0000-00000000000b', '12 Secret St, Windhoek West', 'Secret St', 'Windhoek West', -22.57, 17.08,
        'Maerua Mall', 'Maerua Mall', -22.60, 17.09, 'cash',
        '[{"name":"Beata Rider","type":"woman"},{"name":"Little Tom","type":"boy"}]', :rec, :'qid',
        'Mother', '+264819999999', 'Gate code 4321')
returning id as rid \gset

\echo '=== Before any offer: drivers see a summary only ==='
set request.uid = '00000000-0000-0000-0000-00000000000c';
select pg_temp.check((select count(*) from rides where id = :'rid') = 0, 'driver cannot read an open ride row (names, contact, pins, notes)');
select pg_temp.check((select count(*) from profiles where id = '00000000-0000-0000-0000-00000000000b') = 0, 'driver cannot read the rider''s profile or phone');
select pg_temp.check((select count(*) from open_ride_requests() where id = :'rid') = 1, 'driver sees the request in open_ride_requests()');
select pg_temp.check((select pickup_street = 'Secret St' and pickup_area = 'Windhoek West' and dropoff_area = 'Maerua Mall'
                      from open_ride_requests() where id = :'rid'), 'summary has pickup street and areas');
select pg_temp.check((select passenger_count = 2 and women = 1 and boys = 1 and rider_first_name = 'Beata'
                      from open_ride_requests() where id = :'rid'), 'summary has passenger counts and only the rider''s first name');
select pg_temp.check((select km_from_me * 2 = round(km_from_me * 2) from open_ride_requests() where id = :'rid'), 'distance to pickup is rounded to 0.5 km');

set request.uid = '00000000-0000-0000-0000-00000000000d';
select pg_temp.check((select count(*) from open_ride_requests()) = 0, 'a rider (not a driver) gets no open requests');

\echo '=== Driver C offers: the rider sees a safe card, never documents or exact position ==='
set request.uid = '00000000-0000-0000-0000-00000000000c';
select id as oid from make_offer(:'rid', :rec) \gset
set request.uid = '00000000-0000-0000-0000-00000000000b';
select pg_temp.check((select count(*) from drivers) = 0, 'rider cannot read the drivers table (ID number, permit, location)');
select pg_temp.check((select count(*) from profiles where id = '00000000-0000-0000-0000-00000000000c') = 0, 'rider cannot read an offering driver''s profile or phone');
select pg_temp.check((select count(*) from ride_offers_for_rider(:'rid')) = 1, 'rider sees the offer through ride_offers_for_rider()');
select pg_temp.check((select first_name = 'Clara' and plate = 'N 1 W' and car_make = 'Toyota Corolla' and selfie_path is not null
                      and km_away * 2 = round(km_away * 2) from ride_offers_for_rider(:'rid')), 'offer card: first name, car, plate, selfie, rounded distance');
select pg_temp.check(can_see_driver('00000000-0000-0000-0000-00000000000c'), 'rider may open the offering driver''s selfie');
select pg_temp.check((select count(*) from ride_driver(:'rid')) = 0, 'no driver card before she chooses');

set request.uid = '00000000-0000-0000-0000-00000000000d';
select pg_temp.check((select count(*) from ride_offers_for_rider(:'rid')) = 0, 'a stranger sees no offers on someone else''s ride');
select pg_temp.check(not can_see_driver('00000000-0000-0000-0000-00000000000c'), 'a stranger cannot open the driver''s selfie');

\echo '=== Rider chooses C: details released to C only ==='
set request.uid = '00000000-0000-0000-0000-00000000000b';
select status from choose_offer(:'oid') \gset
select pg_temp.check(:'status' = 'accepted', 'ride accepted');
select pg_temp.check((select phone = '+264810000003' and name = 'Clara Driver' and lat is not null and selfie_path is not null
                      from ride_driver(:'rid')), 'during the trip the rider sees driver phone, full name, selfie and live location');
select pg_temp.check((select count(*) from profiles where id = '00000000-0000-0000-0000-00000000000c') = 1, 'during the trip the rider can read the driver''s profile');
select pg_temp.check((select count(*) from drivers) = 0, 'still no access to the drivers table during the trip');

set request.uid = '00000000-0000-0000-0000-00000000000c';
select pg_temp.check((select trusted_contact_phone = '+264819999999' and pickup_lat is not null from rides where id = :'rid'),
                     'chosen driver now sees the full booking');
select pg_temp.check((select count(*) from profiles where id = '00000000-0000-0000-0000-00000000000b') = 1, 'chosen driver can read the rider''s profile to call her');

set request.uid = '00000000-0000-0000-0000-00000000000e';
select pg_temp.check((select count(*) from rides where id = :'rid') = 0, 'other drivers still cannot read the booking');
select pg_temp.check((select count(*) from open_ride_requests() where id = :'rid') = 0, 'a taken ride leaves the open list');
select pg_temp.check((select count(*) from profiles where id = '00000000-0000-0000-0000-00000000000b') = 0, 'other drivers cannot read the rider''s profile');

\echo '=== Trip ends: live location, phone and selfie stop ==='
set request.uid = '00000000-0000-0000-0000-00000000000c';
select status from advance_ride(:'rid', 'arrived') \gset
select status from advance_ride(:'rid', 'in_progress') \gset
select status from advance_ride(:'rid', 'completed') \gset
-- She keeps driving after the trip. Fixture move: since 024 the phone saves positions only through driver_update_location.
reset role;
update drivers set lat = -22.40, lng = 17.20, location_at = now() where id = '00000000-0000-0000-0000-00000000000c';
set role authenticated;

set request.uid = '00000000-0000-0000-0000-00000000000b';
select pg_temp.check((select lat is null and lng is null and phone is null and selfie_path is null and name = 'Clara'
                      from ride_driver(:'rid')), 'after the trip: no location, phone or selfie; first name only');
select pg_temp.check((select count(*) from profiles where id = '00000000-0000-0000-0000-00000000000c') = 0, 'after the trip the rider cannot read the driver''s profile');
select pg_temp.check(not can_see_driver('00000000-0000-0000-0000-00000000000c'), 'after the trip the rider cannot open the selfie');
select pg_temp.check((select count(*) from ride_partners(array['00000000-0000-0000-0000-00000000000c']::uuid[])) = 1, 'rider still sees the driver''s first name and rating (to rate her)');

set request.uid = '00000000-0000-0000-0000-00000000000c';
select pg_temp.check((select count(*) from profiles where id = '00000000-0000-0000-0000-00000000000b') = 0, 'after the trip the driver cannot read the rider''s profile');
select pg_temp.check((select first_name = 'Beata' from ride_partners(array['00000000-0000-0000-0000-00000000000b']::uuid[])), 'driver still sees the rider''s first name (to rate her)');

set request.uid = '00000000-0000-0000-0000-00000000000d';
select pg_temp.check((select count(*) from ride_partners(array['00000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-00000000000b']::uuid[])) = 0,
                     'strangers get nothing from ride_partners()');
select pg_temp.check((select count(*) from ride_driver(:'rid')) = 0, 'strangers get nothing from ride_driver()');

\echo '=== Admins read through the admin functions only (since 017) ==='
set request.uid = '00000000-0000-0000-0000-00000000000a';
select pg_temp.check((select count(*) from drivers) = 0 and (select count(*) from rides) = 0 and (select count(*) from profiles) = 1, 'admin reads no raw drivers or rides, only her own profile');

\echo '=== Drivers still manage their own data ==='
set request.uid = '00000000-0000-0000-0000-00000000000c';
select pg_temp.check((select id_number = '90010100123' from drivers where id = '00000000-0000-0000-0000-00000000000c'), 'driver reads her own row');

reset role;
\echo 'ALL PRIVACY CHECKS PASSED'
