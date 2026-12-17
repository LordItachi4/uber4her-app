\set ON_ERROR_STOP 0
grant all on all tables in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
-- users
insert into auth.users values
 ('00000000-0000-0000-0000-00000000000a','admin@x','{"full_name":"Admin A","phone":"1","role":"rider"}'),
 ('00000000-0000-0000-0000-00000000000b','rider@x','{"full_name":"Rider B","phone":"2","role":"admin"}'),
 ('00000000-0000-0000-0000-00000000000c','driver@x','{"full_name":"Driver C","phone":"3","role":"driver"}'),
 ('00000000-0000-0000-0000-00000000000d','rider2@x','{"full_name":"Rider D","phone":"4"}');
select full_name, role from profiles order by phone;  -- B must be rider, not admin
update profiles set role='admin' where id='00000000-0000-0000-0000-00000000000a'; -- SQL editor path
do $$ begin if to_regclass('public.admin_members') is not null then insert into admin_members (user_id, role) values ('00000000-0000-0000-0000-00000000000a', 'owner') on conflict do nothing; end if; end $$; -- 011
\echo '--- driver applies with expired permit is fine to insert; approval must fail'
set role authenticated; set request.uid='00000000-0000-0000-0000-00000000000c';
insert into drivers (id,car_make,car_colour,plate,permit_number,permit_expiry,prdp_expiry,roadworthy_expiry,insurance_expiry,police_clearance_date)
 values ('00000000-0000-0000-0000-00000000000c','Toyota Corolla','White','N 123 W','P1','2020-01-01','2030-01-01','2030-01-01','2030-01-01','2026-01-01');
\echo 'EXPECT ERROR: driver self-approve'
update drivers set status='approved';
\echo 'EXPECT ERROR: go online while pending'
update drivers set is_online=true;
\echo 'EXPECT ERROR: rider B tries to make herself admin'
set request.uid='00000000-0000-0000-0000-00000000000b';
update profiles set role='admin' where id='00000000-0000-0000-0000-00000000000b';
\echo '--- admin approves expired -> EXPECT ERROR'
set request.uid='00000000-0000-0000-0000-00000000000a';
select admin_set_driver_status('00000000-0000-0000-0000-00000000000c', 'approved', 'Rules test approval') is not null as done;
\echo '--- driver renews permit, admin approves'
set request.uid='00000000-0000-0000-0000-00000000000c';
update drivers set permit_expiry='2030-01-01';
set request.uid='00000000-0000-0000-0000-00000000000a';
select admin_set_driver_status('00000000-0000-0000-0000-00000000000c', 'approved', 'Rules test approval') is not null as done;
set request.uid='00000000-0000-0000-0000-00000000000c'; -- the driver reads her own row (017)
select status, approved_at is not null as approved_at_set from drivers;
set request.uid='00000000-0000-0000-0000-00000000000a';
\echo '--- rider bookings'
set request.uid='00000000-0000-0000-0000-00000000000b';
\echo 'EXPECT ERROR: only men'
insert into rides (rider_id,pickup_text,dropoff_text,payment_method,offered_fare,passengers) values ('00000000-0000-0000-0000-00000000000b','A','B','cash',80,'[{"name":"Tom","type":"man"}]');
\echo 'EXPECT ERROR: 5 passengers'
insert into rides (rider_id,pickup_text,dropoff_text,payment_method,offered_fare,passengers) values ('00000000-0000-0000-0000-00000000000b','A','B','cash',80,'[{"name":"a","type":"woman"},{"name":"b","type":"woman"},{"name":"c","type":"woman"},{"name":"d","type":"woman"},{"name":"e","type":"woman"}]');
\echo 'EXPECT ERROR: driver cannot book'
set request.uid='00000000-0000-0000-0000-00000000000c';
insert into rides (rider_id,pickup_text,dropoff_text,payment_method,offered_fare,passengers) values ('00000000-0000-0000-0000-00000000000c','A','B','cash',80,'[{"name":"C","type":"woman"}]');
set request.uid='00000000-0000-0000-0000-00000000000b';
\echo 'EXPECT ERROR: rider cannot preset agreed fare'
insert into rides (rider_id,pickup_text,dropoff_text,payment_method,offered_fare,fare,passengers) values ('00000000-0000-0000-0000-00000000000b','A','B','cash',80,10,'[{"name":"B","type":"woman"}]');
insert into rides (id,rider_id,pickup_text,dropoff_text,payment_method,offered_fare,passengers) values ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000b','Maerua Mall','Klein Windhoek','cash',60,'[{"name":"Rider B","type":"woman"},{"name":"John","type":"man"}]');
\echo 'rider D sees 0 rides:'
set request.uid='00000000-0000-0000-0000-00000000000d';
select count(*) from rides;
\echo 'EXPECT ERROR: rider D cannot cancel B ride'
select status from cancel_ride('10000000-0000-0000-0000-000000000001','x');
\echo '--- driver goes online, sees request and rider name, counter-offers'
set request.uid='00000000-0000-0000-0000-00000000000c';
insert into push_tokens values ('ExponentPushToken[driverC]','00000000-0000-0000-0000-00000000000c');
update drivers set is_online=true, lat=-22.56, lng=17.07;
select code is not null, status, offered_fare from rides;
select full_name from profiles where id='00000000-0000-0000-0000-00000000000b';
select amount, status from make_offer('10000000-0000-0000-0000-000000000001', 75);
\echo 'EXPECT ERROR: driver cannot choose her own offer'
select status from choose_offer((select id from ride_offers limit 1));
\echo '--- rider sees the offer and the driver, raises her price, then picks it'
set request.uid='00000000-0000-0000-0000-00000000000b';
insert into push_tokens values ('ExponentPushToken[riderB]','00000000-0000-0000-0000-00000000000b');
select o.amount, p.full_name, d.plate from ride_offers o join profiles p on p.id=o.driver_id join drivers d on d.id=o.driver_id;
select offered_fare from change_offer('10000000-0000-0000-0000-000000000001', 70);
\echo 'EXPECT ERROR: rider cannot write offers directly'
insert into ride_offers (ride_id, driver_id, amount) values ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000c',1);
select status, fare from choose_offer((select id from ride_offers limit 1));
\echo 'EXPECT ERROR: rider D cannot see other people offers (0 rows)'
set request.uid='00000000-0000-0000-0000-00000000000d';
select count(*) from ride_offers;
set request.uid='00000000-0000-0000-0000-00000000000c';
\echo 'EXPECT ERROR: skip to completed'
select status from advance_ride('10000000-0000-0000-0000-000000000001','completed');
select status from advance_ride('10000000-0000-0000-0000-000000000001','arrived');
\echo 'rider sees driver row and plate:'
set request.uid='00000000-0000-0000-0000-00000000000b';
select plate, lat from drivers;
\echo 'EXPECT ERROR: rider cannot update ride directly (0 rows)'
update rides set status='completed' returning id;
\echo '--- driver refuses: unlisted passenger'
set request.uid='00000000-0000-0000-0000-00000000000c';
select status, cancelled_by, cancel_reason from cancel_ride('10000000-0000-0000-0000-000000000001','Passenger not listed on the booking');
\echo '--- SOS and admin sees it'
set request.uid='00000000-0000-0000-0000-00000000000b';
insert into incidents (reporter_id,kind) values ('00000000-0000-0000-0000-00000000000b','sos');
set request.uid='00000000-0000-0000-0000-00000000000a';
select kind from incidents; select count(*) as admin_sees_rides from rides;
\echo '--- doc change sends driver back to pending'
set request.uid='00000000-0000-0000-0000-00000000000c';
update drivers set plate='N 999 W';
select status, is_online from drivers;

\echo '--- pushes that would have been sent (title: body)'
reset role;
select m->>'to' as to_token, m->>'title' as title, m->>'body' as body from net.sent, jsonb_array_elements(body) m order by net.sent.id;
