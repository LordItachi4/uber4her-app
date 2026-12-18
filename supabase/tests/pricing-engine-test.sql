-- Tests for 004_pricing_engine.sql. Run on a database with schema.sql and all migrations (see README).
\set ON_ERROR_STOP 0
grant all on all tables in schema public to authenticated;
grant all on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;

\echo '=== Fare formula (default settings). Tue 11:00 off-peak, 2 requests / 5 drivers ==='
select km, (q->>'recommended')::int as recommended, (q->>'minimum')::int as minimum, q->>'multiplier' as mult
from (select km, price_quote(km, round(km / 32.0 * 60, 2), '2026-12-08 09:00+00', 2, 5) q from unnest(array[2, 5, 10, 20]::numeric[]) km) s;
\echo 'Short trip (3 km) in peak hours with high demand (Tue 07:30, 8 requests / 4 drivers):'
select price_quote(3, round(3 / 32.0 * 60, 2), '2026-12-08 05:30+00', 8, 4);
\echo 'Long trip (25 km) with low demand (Tue 13:00, 1 request / 6 drivers):'
select price_quote(25, round(25 / 32.0 * 60, 2), '2026-12-08 11:00+00', 1, 6);
\echo 'Cap: everything at once is held to max_multiplier 1.5 (Sat 23:00, 20 requests / 1 driver):'
select price_quote(5, 9.38, '2026-12-12 21:00+00', 20, 1)->>'multiplier' as capped_multiplier;

insert into auth.users values
 ('00000000-0000-0000-0000-00000000000a','admin@x','{"full_name":"Admin","phone":"1"}'),
 ('00000000-0000-0000-0000-00000000000b','rider@x','{"full_name":"Rider B","phone":"2"}'),
 ('00000000-0000-0000-0000-00000000000c','driver@x','{"full_name":"Driver C","phone":"3","role":"driver"}'),
 ('00000000-0000-0000-0000-00000000000e','driver2@x','{"full_name":"Driver E","phone":"5","role":"driver"}');
update profiles set role = 'admin' where id = '00000000-0000-0000-0000-00000000000a';
do $$ begin if to_regclass('public.admin_members') is not null then insert into admin_members (user_id, role) values ('00000000-0000-0000-0000-00000000000a', 'owner') on conflict do nothing; end if; end $$; -- 011
-- Test setup rows: skip the approval triggers (selfie, ID and clearance checks are tested elsewhere).
set session_replication_role = replica;
insert into drivers (id,car_make,car_colour,plate,permit_number,permit_expiry,prdp_expiry,roadworthy_expiry,insurance_expiry,police_clearance_date,status,is_online,min_fare,licence_expiry) values
 ('00000000-0000-0000-0000-00000000000c','Corolla','White','N 1 W','P','2030-01-01','2030-01-01','2030-01-01','2030-01-01','2026-01-01','approved',true,null,'2030-01-01'),
 ('00000000-0000-0000-0000-00000000000e','Polo','Red','N 2 W','P2','2030-01-01','2030-01-01','2030-01-01','2030-01-01','2026-01-01','approved',true,120,'2030-01-01');
set session_replication_role = origin;

set role authenticated;
\echo '=== Admin changes pricing live; non-admin cannot ==='
set request.uid = '00000000-0000-0000-0000-00000000000b';
update pricing_config set base_fare = 1 returning base_fare;  -- 0 rows: riders cannot edit
set request.uid = '00000000-0000-0000-0000-00000000000a';
set request.jwt.claims = '{"aal":"aal2"}';
-- Since 019 admins change prices only through admin_update_pricing (reason + version check).
update pricing_config set commission_pct = 12 returning version, commission_pct;  -- 0 rows: no direct edits
select admin_update_pricing('{"commission_pct": 12}', 'Test: commission to 12 percent', (select version from pricing_config)) ->> 'version' as version;
select count(*) as history_rows from admin_pricing_history() j, jsonb_array_elements(j->'rows');
select admin_update_pricing('{"commission_pct": 10}', 'Test: commission back to 10', (select version from pricing_config)) ->> 'version' as version;
reset request.jwt.claims;

\echo '=== Quote and booking (Katutura -> Maerua Mall) ==='
set request.uid = '00000000-0000-0000-0000-00000000000b';
select id as quote_id, distance_km, duration_min, recommended, minimum, max_offer from quote_trip(-22.52, 17.06, -22.59, 17.09) \gset
\echo 'quote:' :quote_id :distance_km 'km' :duration_min 'min, recommended' :recommended 'minimum' :minimum
\echo 'EXPECT ERROR: booking without a quote'
insert into rides (rider_id,pickup_text,pickup_lat,pickup_lng,dropoff_text,dropoff_lat,dropoff_lng,payment_method,offered_fare,passengers)
 values ('00000000-0000-0000-0000-00000000000b','K',-22.52,17.06,'M',-22.59,17.09,'cash',100,'[{"name":"B","type":"woman"}]');
\echo 'EXPECT ERROR: offer below the minimum (N$35)'
insert into rides (rider_id,quote_id,pickup_text,pickup_lat,pickup_lng,dropoff_text,dropoff_lat,dropoff_lng,payment_method,offered_fare,passengers)
 values ('00000000-0000-0000-0000-00000000000b',:'quote_id','K',-22.52,17.06,'M',-22.59,17.09,'cash',35,'[{"name":"B","type":"woman"}]');
\echo 'EXPECT ERROR: pickup moved after quoting'
insert into rides (rider_id,quote_id,pickup_text,pickup_lat,pickup_lng,dropoff_text,dropoff_lat,dropoff_lng,payment_method,offered_fare,passengers)
 values ('00000000-0000-0000-0000-00000000000b',:'quote_id','K',-22.40,17.06,'M',-22.59,17.09,'cash',100,'[{"name":"B","type":"woman"}]');
\echo 'Offer at the minimum is accepted; prices copied from the quote (app sent fare_estimate 1):'
insert into rides (id,rider_id,quote_id,pickup_text,pickup_lat,pickup_lng,dropoff_text,dropoff_lat,dropoff_lng,payment_method,offered_fare,fare_estimate,passengers)
 values ('40000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000b',:'quote_id','K',-22.52,17.06,'M',-22.59,17.09,'cash',:minimum,1,'[{"name":"B","type":"woman"}]')
 returning offered_fare, recommended_fare, minimum_fare, fare_estimate;
\echo 'EXPECT ERROR: lowering the offer below the minimum'
select offered_fare from change_offer('40000000-0000-0000-0000-000000000001', 10);
select offered_fare, offer_changes from change_offer('40000000-0000-0000-0000-000000000001', :minimum + 10);

\echo '=== Drivers ==='
set request.uid = '00000000-0000-0000-0000-00000000000e';
\echo 'EXPECT ERROR: driver E (own minimum N$120) cannot accept below it'
-- Drivers read open requests through open_ride_requests() (010_privacy.sql), not the rides table.
select amount from make_offer('40000000-0000-0000-0000-000000000001', (select offered_fare from open_ride_requests() where id='40000000-0000-0000-0000-000000000001'));
\echo 'EXPECT ERROR: counter below her own minimum'
select amount from make_offer('40000000-0000-0000-0000-000000000001', 110);
select amount, counter_count from make_offer('40000000-0000-0000-0000-000000000001', 130);
set request.uid = '00000000-0000-0000-0000-00000000000c';
\echo 'Driver C counters at recommended:'
select amount, counter_count from make_offer('40000000-0000-0000-0000-000000000001', :recommended);
\echo 'EXPECT ERROR: counter above max_counter'
select amount from make_offer('40000000-0000-0000-0000-000000000001', 5000);

set request.uid = '00000000-0000-0000-0000-00000000000b';
\echo 'Rider compares offers, declines E, accepts C:'
select first_name, amount, status from ride_offers_for_rider('40000000-0000-0000-0000-000000000001');
select status from decline_offer((select id from ride_offers where driver_id = '00000000-0000-0000-0000-00000000000e'));
select status, fare, commission_pct, driver_earnings from choose_offer((select id from ride_offers where driver_id = '00000000-0000-0000-0000-00000000000c'));

\echo '=== Locked fare ==='
reset role;
\echo 'EXPECT ERROR: even a direct database update cannot change the agreed fare'
update rides set fare = 1 where id = '40000000-0000-0000-0000-000000000001';
set role authenticated;
set request.uid = '00000000-0000-0000-0000-00000000000c';
select amount, status from propose_fare_change('40000000-0000-0000-0000-000000000001', :recommended + 20, 'Rider asked for an extra stop');
\echo 'EXPECT ERROR: driver cannot accept her own proposal'
select status from respond_fare_change((select id from fare_change_requests limit 1), true);
set request.uid = '00000000-0000-0000-0000-00000000000b';
select status from respond_fare_change((select id from fare_change_requests limit 1), true);
select fare, driver_earnings from rides where id = '40000000-0000-0000-0000-000000000001';

\echo '=== Audit trail ==='
select actor_role, action, amount from negotiation_events order by id;
\echo 'EXPECT ERROR (or 0 rows): nobody can edit history'
update negotiation_events set amount = 0 returning id;
