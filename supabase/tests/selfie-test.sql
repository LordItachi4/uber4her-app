-- Tests for 005_driver_selfies.sql. Run after schema.sql and all migrations, with storage-shim.sql loaded before 005.
\set ON_ERROR_STOP 0
grant all on all tables in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
insert into auth.users values
 ('00000000-0000-0000-0000-0000000000a1','admin@x','{"full_name":"Admin","phone":"1"}'),
 ('00000000-0000-0000-0000-0000000000b1','rider@x','{"full_name":"Rider","phone":"2"}'),
 ('00000000-0000-0000-0000-0000000000b2','other@x','{"full_name":"Other rider","phone":"4"}'),
 ('00000000-0000-0000-0000-0000000000c1','driver@x','{"full_name":"Driver","phone":"3","role":"driver"}');
update profiles set role = 'admin' where id = '00000000-0000-0000-0000-0000000000a1';
do $$ begin if to_regclass('public.admin_members') is not null then insert into admin_members (user_id, role) values ('00000000-0000-0000-0000-0000000000a1', 'owner') on conflict do nothing; end if; end $$; -- 011
set role authenticated;

\echo '=== Driver applies with a selfie in her own folder ==='
set request.uid = '00000000-0000-0000-0000-0000000000c1';
insert into storage.objects (bucket_id, name) values ('driver-selfies', '00000000-0000-0000-0000-0000000000c1/selfie.jpg');
\echo 'EXPECT ERROR: upload into someone else''s folder'
insert into storage.objects (bucket_id, name) values ('driver-selfies', '00000000-0000-0000-0000-0000000000b1/x.jpg');
\echo 'EXPECT ERROR: selfie path outside her folder'
insert into drivers (id,car_make,car_colour,plate,permit_number,permit_expiry,prdp_expiry,roadworthy_expiry,insurance_expiry,police_clearance_date,selfie_path)
values ('00000000-0000-0000-0000-0000000000c1','Corolla','White','N 1 W','P','2030-01-01','2030-01-01','2030-01-01','2030-01-01','2026-01-01','someone/else.jpg');
insert into drivers (id,car_make,car_colour,plate,permit_number,permit_expiry,prdp_expiry,roadworthy_expiry,insurance_expiry,police_clearance_date,id_number,licence_expiry)
values ('00000000-0000-0000-0000-0000000000c1','Corolla','White','N 1 W','P','2030-01-01','2030-01-01','2030-01-01','2030-01-01',current_date - 30,'85020200456','2030-01-01');

\echo '=== Admin cannot approve without a selfie ==='
set request.uid = '00000000-0000-0000-0000-0000000000a1';
\echo 'EXPECT ERROR: approve without selfie'
select admin_set_driver_status('00000000-0000-0000-0000-0000000000c1', 'approved', 'Selfie test approval');
set request.uid = '00000000-0000-0000-0000-0000000000c1';
update drivers set selfie_path = '00000000-0000-0000-0000-0000000000c1/selfie.jpg' returning status, selfie_at is not null as stamped;
set request.uid = '00000000-0000-0000-0000-0000000000a1';
select admin_set_driver_status('00000000-0000-0000-0000-0000000000c1', 'approved', 'Selfie test approval') is not null as done;
set request.uid = '00000000-0000-0000-0000-0000000000c1'; -- the driver reads her own row (017)
select status from drivers where id = '00000000-0000-0000-0000-0000000000c1';
set request.uid = '00000000-0000-0000-0000-0000000000a1';
select count(*) as admin_sees_selfie from storage.objects where bucket_id = 'driver-selfies';

\echo '=== New selfie sends her back to review ==='
set request.uid = '00000000-0000-0000-0000-0000000000c1';
update drivers set selfie_path = '00000000-0000-0000-0000-0000000000c1/selfie2.jpg' returning status;
set request.uid = '00000000-0000-0000-0000-0000000000a1';
select admin_set_driver_status('00000000-0000-0000-0000-0000000000c1', 'approved', 'Selfie test approval') is not null as done;
set request.uid = '00000000-0000-0000-0000-0000000000c1'; -- the driver reads her own row (017)
select status from drivers where id = '00000000-0000-0000-0000-0000000000c1';
set request.uid = '00000000-0000-0000-0000-0000000000a1';

\echo '=== Riders see the selfie only when she offers or drives ==='
set request.uid = '00000000-0000-0000-0000-0000000000b1';
select count(*) as rider_before_offer from storage.objects;  -- 0
reset role;
set session_replication_role = replica;  -- skip booking triggers for this setup row
insert into rides (id, rider_id, pickup_text, dropoff_text, offered_fare, payment_method, passengers, status)
values ('00000000-0000-0000-0000-00000000f001','00000000-0000-0000-0000-0000000000b1','A','B',60,'cash','[{"name":"R","type":"woman"}]','requested');
insert into ride_offers (ride_id, driver_id, amount) values ('00000000-0000-0000-0000-00000000f001','00000000-0000-0000-0000-0000000000c1',60);
set session_replication_role = origin;
set role authenticated;
set request.uid = '00000000-0000-0000-0000-0000000000b1';
select count(*) as rider_with_offer from storage.objects;  -- 1
set request.uid = '00000000-0000-0000-0000-0000000000b2';
select count(*) as other_rider from storage.objects;  -- 0
