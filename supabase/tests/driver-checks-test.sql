-- Tests for 006_driver_checks.sql. Run after schema.sql and all migrations (storage-shim.sql before 005).
\set ON_ERROR_STOP 0
grant all on all tables in schema public to authenticated;
grant all on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
insert into auth.users values
 ('00000000-0000-0000-0000-0000000000a9','admin9@x','{"full_name":"Admin","phone":"1"}'),
 ('00000000-0000-0000-0000-0000000000d1','d1@x','{"full_name":"Driver One","phone":"3","role":"driver"}'),
 ('00000000-0000-0000-0000-0000000000d2','d2@x','{"full_name":"Driver Two","phone":"4","role":"driver"}');
update profiles set role = 'admin' where id = '00000000-0000-0000-0000-0000000000a9';
do $$ begin if to_regclass('public.admin_members') is not null then insert into admin_members (user_id, role) values ('00000000-0000-0000-0000-0000000000a9', 'owner') on conflict do nothing; end if; end $$; -- 011
select id_birth_date('90010100123') as born_1990, id_birth_date('12345') as bad, id_birth_date('90133100123') as bad_month;
set role authenticated;

set request.uid = '00000000-0000-0000-0000-0000000000d1';
\echo 'EXPECT ERROR: ID number must be 11 digits'
insert into drivers (id,car_make,car_colour,plate,permit_number,permit_expiry,prdp_expiry,roadworthy_expiry,insurance_expiry,police_clearance_date,id_number,licence_expiry,selfie_path)
values ('00000000-0000-0000-0000-0000000000d1','Yaris','Grey','N 5 W','P','2030-01-01','2030-01-01','2030-01-01','2030-01-01',current_date - 400,'1234','2030-01-01','00000000-0000-0000-0000-0000000000d1/s.jpg');
insert into drivers (id,car_make,car_colour,plate,permit_number,permit_expiry,prdp_expiry,roadworthy_expiry,insurance_expiry,police_clearance_date,id_number,licence_expiry,selfie_path)
values ('00000000-0000-0000-0000-0000000000d1','Yaris','Grey','N 5 W','P','2030-01-01','2030-01-01','2030-01-01','2030-01-01',current_date - 400,'90010100123','2030-01-01','00000000-0000-0000-0000-0000000000d1/s.jpg');
set request.uid = '00000000-0000-0000-0000-0000000000d2';
\echo 'EXPECT ERROR: same ID number on a second account'
insert into drivers (id,car_make,car_colour,plate,permit_number,permit_expiry,prdp_expiry,roadworthy_expiry,insurance_expiry,police_clearance_date,id_number,licence_expiry)
values ('00000000-0000-0000-0000-0000000000d2','Polo','Red','N 6 W','P','2030-01-01','2030-01-01','2030-01-01','2030-01-01',current_date,'90010100123','2030-01-01');
\echo 'EXPECT ERROR: same plate (spaces and case ignored)'
insert into drivers (id,car_make,car_colour,plate,permit_number,permit_expiry,prdp_expiry,roadworthy_expiry,insurance_expiry,police_clearance_date,id_number,licence_expiry)
values ('00000000-0000-0000-0000-0000000000d2','Polo','Red','n5w','P','2030-01-01','2030-01-01','2030-01-01','2030-01-01',current_date,'10010100123','2030-01-01');
\echo 'Under-21 driver (born 2010) can apply'
insert into drivers (id,car_make,car_colour,plate,permit_number,permit_expiry,prdp_expiry,roadworthy_expiry,insurance_expiry,police_clearance_date,id_number,licence_expiry,selfie_path)
values ('00000000-0000-0000-0000-0000000000d2','Polo','Red','N 6 W','P','2030-01-01','2030-01-01','2030-01-01','2030-01-01',current_date,'10010100123','2030-01-01','00000000-0000-0000-0000-0000000000d2/s.jpg');
\echo 'EXPECT ERROR: driver cannot set approved_by'
update drivers set approved_by = '00000000-0000-0000-0000-0000000000d2' where id = '00000000-0000-0000-0000-0000000000d2';

set request.uid = '00000000-0000-0000-0000-0000000000a9';
\echo 'EXPECT ERROR: police clearance older than 6 months'
select admin_set_driver_status('00000000-0000-0000-0000-0000000000d1', 'approved', 'Test approval reason');
\echo 'EXPECT ERROR: under 21'
select admin_set_driver_status('00000000-0000-0000-0000-0000000000d2', 'approved', 'Test approval reason');

set request.uid = '00000000-0000-0000-0000-0000000000d1';
update drivers set police_clearance_date = current_date - 10 where id = '00000000-0000-0000-0000-0000000000d1';
set request.uid = '00000000-0000-0000-0000-0000000000a9';
select admin_set_driver_status('00000000-0000-0000-0000-0000000000d1', 'approved', 'Test approval reason') is not null as done;
set request.uid = '00000000-0000-0000-0000-0000000000d1'; -- since 017 admins read drivers only through admin_* functions; the driver reads her own row
select status, approved_by is not null as recorded from drivers where id = '00000000-0000-0000-0000-0000000000d1';
set request.uid = '00000000-0000-0000-0000-0000000000a9';
select driver_is_eligible('00000000-0000-0000-0000-0000000000d1') as eligible;

\echo 'Expired licence makes her ineligible; new licence date sends her back to review'
reset role;
update drivers set licence_expiry = current_date - 1 where id = '00000000-0000-0000-0000-0000000000d1';
select driver_is_eligible('00000000-0000-0000-0000-0000000000d1') as eligible_with_expired_licence;
set role authenticated;
set request.uid = '00000000-0000-0000-0000-0000000000d1';
update drivers set licence_expiry = '2031-01-01' where id = '00000000-0000-0000-0000-0000000000d1' returning status;
select status, reviewed_by is not null as by_someone from driver_reviews where driver_id = '00000000-0000-0000-0000-0000000000d1' order by id;
