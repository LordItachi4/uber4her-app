-- Tests for 013_admin_drivers.sql: who may list, view, change and reveal; masking; approval rules; audit.
-- Run on a fresh database with schema.sql and ALL migrations (see privacy-test.sql for the commands), then:
--   psql -d p -v ON_ERROR_STOP=1 -f supabase/tests/admin-drivers-test.sql
-- The last line is "ALL DRIVERS CHECKS PASSED" when everything holds.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
\o /dev/null

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'DRIVERS CHECK FAILED: %', what; end if;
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
-- A owner · O operations · Y safety · F finance · S support · B rider
-- C approved driver · E pending driver, all checks pass · G pending driver, police clearance too old
insert into auth.users values
 ('00000000-0000-0000-0000-00000000000a','a@x','{"full_name":"Ada Owner","phone":"+264810000001"}'),
 ('00000000-0000-0000-0000-000000000001','o@x','{"full_name":"Olga Ops","phone":"+264810000011"}'),
 ('00000000-0000-0000-0000-000000000002','y@x','{"full_name":"Yolanda Safety","phone":"+264810000012"}'),
 ('00000000-0000-0000-0000-00000000000f','f@x','{"full_name":"Fiina Finance","phone":"+264810000006"}'),
 ('00000000-0000-0000-0000-000000000005','s@x','{"full_name":"Saara Support","phone":"+264810000007"}'),
 ('00000000-0000-0000-0000-00000000000b','b@x','{"full_name":"Beata Rider","phone":"+264810000002"}'),
 ('00000000-0000-0000-0000-00000000000c','c@x','{"full_name":"Clara Driver","phone":"+264810000003","role":"driver"}'),
 ('00000000-0000-0000-0000-00000000000e','e@x','{"full_name":"Emma Driver","phone":"+264 81 000 0005","role":"driver"}'),
 ('00000000-0000-0000-0000-000000000009','g@x','{"full_name":"Gwen Driver","phone":"+264810000009","role":"driver"}');
update profiles set role = 'admin' where id in ('00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-00000000000f','00000000-0000-0000-0000-000000000005');
insert into admin_members (user_id, role) values
 ('00000000-0000-0000-0000-00000000000a','owner'), ('00000000-0000-0000-0000-000000000001','operations'),
 ('00000000-0000-0000-0000-000000000002','safety'), ('00000000-0000-0000-0000-00000000000f','finance'),
 ('00000000-0000-0000-0000-000000000005','support');
insert into drivers (id, car_make, car_colour, plate, permit_number, permit_expiry, prdp_expiry, roadworthy_expiry,
                     insurance_expiry, police_clearance_date, id_number, licence_expiry, selfie_path)
values
 ('00000000-0000-0000-0000-00000000000c','Toyota Corolla','White','N 1 W','PPT-1','2030-01-01','2030-01-01','2030-01-01','2030-01-01',
  current_date,'90010100123','2030-01-01','00000000-0000-0000-0000-00000000000c/s.jpg'),
 ('00000000-0000-0000-0000-00000000000e','Honda Fit','Blue','N 2 W','PPT-2','2030-01-01','2030-01-01','2030-01-01','2030-01-01',
  current_date,'91020200234','2030-01-01','00000000-0000-0000-0000-00000000000e/s.jpg'),
 ('00000000-0000-0000-0000-000000000009','VW Polo','Red','N 3 W','PPT_3','2030-01-01','2030-01-01','2030-01-01','2030-01-01',
  current_date - 400,'92030300345','2030-01-01','00000000-0000-0000-0000-000000000009/s.jpg');
update drivers set status = 'approved', is_online = true, lat = -22.56, lng = 17.08, location_at = now()
where id = '00000000-0000-0000-0000-00000000000c';
update drivers set created_at = now() - interval '2 days' where id = '00000000-0000-0000-0000-00000000000e';

grant select, insert, update, delete on all tables in schema public to authenticated;
revoke all on admin_members, admin_audit_log from authenticated;
grant select on admin_members, admin_audit_log to authenticated;
grant usage, select on all sequences in schema public to authenticated;
revoke all on sequence admin_audit_log_id_seq from authenticated;
set role authenticated;

-- ---------- Who may list ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.check(pg_temp.fails($$select admin_drivers_list('pending', null, 1)$$), 'a rider cannot list drivers');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select pg_temp.check(pg_temp.fails($$select admin_driver_detail('00000000-0000-0000-0000-00000000000e')$$), 'a driver cannot open another driver');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a', 'aal1');
select pg_temp.check(pg_temp.fails($$select admin_drivers_list('pending', null, 1)$$), 'an owner without MFA cannot list drivers');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000f');
select pg_temp.check(pg_temp.fails($$select admin_drivers_list('pending', null, 1)$$), 'finance cannot list drivers');

-- ---------- Support: list, search, detail, masked ----------
select pg_temp.as_user('00000000-0000-0000-0000-000000000005');
create temp table l as select admin_drivers_list('pending', null, 1) as j;
select pg_temp.check((select (j->>'total')::int = 2 and jsonb_array_length(j->'rows') = 2 from l), 'support sees the 2 waiting drivers');
select pg_temp.check((select (j->'counts'->>'pending')::int = 2 and (j->'counts'->>'approved')::int = 1
  and (j->'counts'->>'online')::int = 1 from l), 'tab counts');
select pg_temp.check((select j->'rows'->0->>'full_name' = 'Emma Driver' from l), 'waiting drivers oldest first');
select pg_temp.check((select j::text not like '%91020200234%' and j::text not like '%0005%' and j::text not like '%+2648%' from l),
  'the list has no ID numbers or phone numbers');
select pg_temp.check((select (j->'rows'->1->'problems')::text like '%Police clearance%' from l), 'the list shows why Gwen cannot be approved');
select pg_temp.check((select jsonb_array_length(j->'rows'->0->'problems') = 0 from l), 'Emma can be approved');
select pg_temp.check((select (admin_drivers_list('pending', 'n2w', 1)->>'total')::int) = 1, 'search by plate ignores spaces and case');
select pg_temp.check((select (admin_drivers_list('pending', 'gwen', 1)->>'total')::int) = 1, 'search by name');
select pg_temp.check((select (admin_drivers_list('pending', '_', 1)->>'total')::int) = 1, 'an underscore is searched as itself');
select pg_temp.check((select (admin_drivers_list('pending', '%', 1)->>'total')::int) = 0, 'a percent sign is searched as itself');
select pg_temp.check((select (admin_drivers_list('online', null, 1)->>'total')::int) = 1, 'online tab');
select pg_temp.check((select jsonb_array_length(admin_drivers_list('pending', null, 2)->'rows')) = 0, 'page 2 is empty');
select pg_temp.check(pg_temp.fails($$select admin_drivers_list('everyone', null, 1)$$), 'unknown tab refused');

create temp table d as select admin_driver_detail('00000000-0000-0000-0000-00000000000e') as j;
select pg_temp.check((select j->>'id_number_masked' = '910202*****' and j->>'phone_masked' = '+264 81 *** **05' from d), 'ID number and phone are masked');
select pg_temp.check((select j::text not like '%91020200234%' and j::text not like '%000 0005%' from d), 'the detail has no full ID number or phone');
select pg_temp.check((select (j->>'age')::int >= 34 and jsonb_array_length(j->'documents') = 6 from d), 'age and 6 documents');
select pg_temp.check(pg_temp.fails($$select admin_set_driver_status('00000000-0000-0000-0000-00000000000e', 'approved', 'Looks fine to me')$$),
  'support cannot approve');
select pg_temp.check(pg_temp.fails($$select admin_reveal_driver('00000000-0000-0000-0000-00000000000e', 'id_number', 'Checking her papers')$$),
  'support cannot reveal an ID number');

-- ---------- Operations: approve with reason ----------
select pg_temp.as_user('00000000-0000-0000-0000-000000000001');
select pg_temp.check(pg_temp.fails($$select admin_set_driver_status('00000000-0000-0000-0000-00000000000e', 'approved', 'ok')$$),
  'a reason shorter than 10 characters is refused');
select admin_set_driver_status('00000000-0000-0000-0000-00000000000e', 'approved', 'Checked ID and permit in person');
reset role;
select pg_temp.check((select status = 'approved' and approved_by = '00000000-0000-0000-0000-000000000001' from drivers
  where id = '00000000-0000-0000-0000-00000000000e'), 'operations approved Emma');
select pg_temp.check((select count(*) = 1 from admin_audit_log where action = 'driver.status' and target_id = '00000000-0000-0000-0000-00000000000e'
  and reason = 'Checked ID and permit in person' and admin_role = 'operations'), 'one audit row with the reason');
select pg_temp.check((select note = 'Checked ID and permit in person' and reviewed_by = '00000000-0000-0000-0000-000000000001'
  from driver_reviews where driver_id = '00000000-0000-0000-0000-00000000000e' order by id desc limit 1), 'review history has the reason');
set role authenticated;
select pg_temp.check(pg_temp.fails($$select admin_set_driver_status('00000000-0000-0000-0000-00000000000e', 'approved', 'Approve her again please')$$),
  'approving an approved driver is refused');
select pg_temp.check(pg_temp.fails($$select admin_set_driver_status('00000000-0000-0000-0000-000000000009', 'approved', 'Approve even so please')$$),
  'a driver with an old police clearance cannot be approved');
reset role;
select pg_temp.check((select status = 'pending' from drivers where id = '00000000-0000-0000-0000-000000000009'), 'Gwen is still waiting');
set role authenticated;
create temp table r1 as select admin_reveal_driver('00000000-0000-0000-0000-00000000000e', 'id_number', 'Matching her ID card') as v;
select pg_temp.check((select v = '91020200234' from r1), 'operations can reveal the ID number');
select pg_temp.check(pg_temp.fails($$select admin_reveal_driver('00000000-0000-0000-0000-00000000000e', 'phone', 'Need to call her now')$$),
  'operations cannot reveal a phone number');
select pg_temp.check(pg_temp.fails($$select admin_reveal_driver('00000000-0000-0000-0000-00000000000e', 'id_number', 'why')$$),
  'a reveal needs a reason');
reset role;
select pg_temp.check((select count(*) = 1 from admin_audit_log where action = 'driver.reveal_id_number' and reason = 'Matching her ID card'),
  'the reveal is in the audit log');
select pg_temp.check((select count(*) = 0 from admin_audit_log where changes::text like '%91020200234%'), 'the audit log never holds the ID number');

-- ---------- Safety: suspend, not approve ----------
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-000000000002');
select pg_temp.check(pg_temp.fails($$select admin_set_driver_status('00000000-0000-0000-0000-000000000009', 'approved', 'Approve after a call')$$),
  'safety cannot approve');
select admin_set_driver_status('00000000-0000-0000-0000-00000000000c', 'suspended', 'Rider reported unsafe driving');
create temp table r2 as select admin_reveal_driver('00000000-0000-0000-0000-00000000000c', 'phone', 'Calling about the report') as v;
select pg_temp.check((select v = '+264810000003' from r2), 'safety can reveal a phone number');
reset role;
select pg_temp.check((select status = 'suspended' and not is_online from drivers where id = '00000000-0000-0000-0000-00000000000c'),
  'safety suspended Clara and she is offline');

-- ---------- Owner: no direct table edits ----------
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
update drivers set status = 'approved' where id = '00000000-0000-0000-0000-00000000000c';
reset role;
select pg_temp.check((select status = 'suspended' from drivers where id = '00000000-0000-0000-0000-00000000000c'),
  'a direct admin update of drivers changes nothing');
set role authenticated;
select admin_set_driver_status('00000000-0000-0000-0000-00000000000c', 'pending', 'Send back for a new check');
create temp table d2 as select admin_driver_detail('00000000-0000-0000-0000-00000000000c') as j;
select pg_temp.check((select jsonb_array_length(j->'reviews') >= 3 and j->'reviews'->0->>'by' = 'Ada'
  and j->'reviews'->0->>'note' = 'Send back for a new check' from d2), 'review history newest first, with who and why');

-- ---------- Drivers still edit their own row ----------
select pg_temp.as_user('00000000-0000-0000-0000-000000000009');
update drivers set car_colour = 'Dark red' where id = '00000000-0000-0000-0000-000000000009';
update drivers set car_colour = 'Hacked' where id = '00000000-0000-0000-0000-00000000000e';
reset role;
select pg_temp.check((select car_colour = 'Dark red' from drivers where id = '00000000-0000-0000-0000-000000000009'), 'a driver updates her own row');
select pg_temp.check((select car_colour = 'Blue' from drivers where id = '00000000-0000-0000-0000-00000000000e'), 'a driver cannot update another driver');

-- ---------- Grants ----------
select pg_temp.check(not exists (select 1 from pg_roles where rolname = 'anon') or not has_function_privilege('anon', 'public.admin_drivers_list(text, text, int)', 'execute'), 'anon cannot list');
select pg_temp.check(not has_function_privilege('authenticated', 'public.mask_phone(text)', 'execute'), 'helpers are internal');
select pg_temp.check(has_function_privilege('authenticated', 'public.admin_reveal_driver(uuid, text, text)', 'execute'), 'dashboard can call reveal');

\o
select 'ALL DRIVERS CHECKS PASSED';
