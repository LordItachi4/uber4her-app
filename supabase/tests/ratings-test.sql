\set ON_ERROR_STOP 0
grant all on all tables in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
insert into auth.users values
 ('00000000-0000-0000-0000-00000000000a','admin@x','{"full_name":"Admin","phone":"1"}'),
 ('00000000-0000-0000-0000-00000000000b','rider@x','{"full_name":"Rider B","phone":"2"}'),
 ('00000000-0000-0000-0000-00000000000c','driver@x','{"full_name":"Driver C","phone":"3","role":"driver"}'),
 ('00000000-0000-0000-0000-00000000000d','rider2@x','{"full_name":"Rider D","phone":"4"}');
update profiles set role='admin' where id='00000000-0000-0000-0000-00000000000a';
insert into drivers (id,car_make,car_colour,plate,permit_number,permit_expiry,prdp_expiry,roadworthy_expiry,insurance_expiry,police_clearance_date,status)
 values ('00000000-0000-0000-0000-00000000000c','Corolla','White','N 1 W','P','2030-01-01','2030-01-01','2030-01-01','2030-01-01','2026-01-01','approved');
set role authenticated;
set request.uid='00000000-0000-0000-0000-00000000000b';
insert into rides (id,rider_id,pickup_text,dropoff_text,payment_method,offered_fare,passengers) values ('20000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000b','A','B','cash',60,'[{"name":"B","type":"woman"}]');
set request.uid='00000000-0000-0000-0000-00000000000c';
update drivers set is_online=true;
select amount from make_offer('20000000-0000-0000-0000-000000000001',60);
\echo 'EXPECT ERROR: rate before trip done'
select stars from rate_ride('20000000-0000-0000-0000-000000000001',5);
set request.uid='00000000-0000-0000-0000-00000000000b';
select status from choose_offer((select id from ride_offers limit 1));
set request.uid='00000000-0000-0000-0000-00000000000c';
select status from advance_ride('20000000-0000-0000-0000-000000000001','arrived');
select status from advance_ride('20000000-0000-0000-0000-000000000001','in_progress');
select status, fare from advance_ride('20000000-0000-0000-0000-000000000001','completed');
\echo 'EXPECT ERROR: rider cannot confirm payment'
set request.uid='00000000-0000-0000-0000-00000000000b';
select paid from confirm_payment('20000000-0000-0000-0000-000000000001');
\echo 'rider rates driver 4, driver confirms payment and rates rider 5'
select stars from rate_ride('20000000-0000-0000-0000-000000000001',4,'Friendly, clean car');
\echo 'EXPECT ERROR: rate twice'
select stars from rate_ride('20000000-0000-0000-0000-000000000001',1);
\echo 'EXPECT ERROR: write rating directly'
insert into ratings (ride_id,rater_id,ratee_id,stars) values ('20000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000c',1);
set request.uid='00000000-0000-0000-0000-00000000000c';
select paid from confirm_payment('20000000-0000-0000-0000-000000000001');
select stars from rate_ride('20000000-0000-0000-0000-000000000001',5);
\echo 'EXPECT ERROR: stranger rates'
set request.uid='00000000-0000-0000-0000-00000000000d';
select stars from rate_ride('20000000-0000-0000-0000-000000000001',1);
select count(*) as stranger_sees_ratings from ratings;
\echo 'EXPECT ERROR: driver edits own rating'
set request.uid='00000000-0000-0000-0000-00000000000c';
update profiles set rating_avg=5 where id='00000000-0000-0000-0000-00000000000c';
set request.uid='00000000-0000-0000-0000-00000000000a';
select full_name, rating_avg, rating_count from profiles where rating_count>0 order by full_name;
select paid from rides;
reset role;
select m->>'title' t, m->>'body' b from net.sent, jsonb_array_elements(body) m;
