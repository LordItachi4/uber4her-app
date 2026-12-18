-- Tests for 011_admin_foundation.sql: MFA-protected admin access, roles and the audit log.
-- Run on a fresh database with schema.sql and ALL migrations (see privacy-test.sql for the commands), then:
--   psql -d p -v ON_ERROR_STOP=1 -f supabase/tests/admin-foundation-test.sql
-- Pass/fail: the first failed check stops it with "ADMIN CHECK FAILED: ...".
-- The last line is "ALL ADMIN CHECKS PASSED" when everything holds.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
\o /dev/null

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'ADMIN CHECK FAILED: %', what; end if;
  raise notice 'ok: %', what;
end $$;

-- Runs a statement and reports whether it failed with an error.
create function pg_temp.fails(stmt text) returns boolean language plpgsql as $$
begin
  execute stmt;
  return false;
exception when others then
  return true;
end $$;

-- ---------- People ----------
-- A owner · F finance admin · S support admin · X admin profile with NO membership
-- B rider · C driver (pending)
insert into auth.users values
 ('00000000-0000-0000-0000-00000000000a','a@x','{"full_name":"Ada Owner","phone":"+264810000001"}'),
 ('00000000-0000-0000-0000-00000000000f','f@x','{"full_name":"Fiina Finance","phone":"+264810000006"}'),
 ('00000000-0000-0000-0000-000000000005','s@x','{"full_name":"Saara Support","phone":"+264810000007"}'),
 ('00000000-0000-0000-0000-0000000000aa','x@x','{"full_name":"Xenia NoMember","phone":"+264810000008"}'),
 ('00000000-0000-0000-0000-00000000000b','b@x','{"full_name":"Beata Rider","phone":"+264810000002"}'),
 ('00000000-0000-0000-0000-00000000000c','c@x','{"full_name":"Clara Driver","phone":"+264810000003","role":"driver"}');
-- SQL editor (no app user): these changes are logged with admin_id = null.
update profiles set role = 'admin' where id in ('00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000f',
  '00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-0000000000aa');
insert into admin_members (user_id, role) values
 ('00000000-0000-0000-0000-00000000000a','owner'),
 ('00000000-0000-0000-0000-00000000000f','finance'),
 ('00000000-0000-0000-0000-000000000005','support');
insert into drivers (id, car_make, car_colour, plate, permit_number, permit_expiry, prdp_expiry, roadworthy_expiry,
                     insurance_expiry, police_clearance_date, id_number, licence_expiry, selfie_path)
values ('00000000-0000-0000-0000-00000000000c','Toyota Corolla','White','N 1 W','PPT-1','2030-01-01','2030-01-01','2030-01-01',
        '2030-01-01', current_date,'90010100123','2030-01-01','00000000-0000-0000-0000-00000000000c/s.jpg');
insert into incidents (reporter_id, kind, description) values ('00000000-0000-0000-0000-00000000000b', 'report', 'Test report');

select pg_temp.check((select count(*) from admin_audit_log where admin_id is null and action = 'profile.role') = 4,
  'SQL editor role changes are logged with no admin id');
select pg_temp.check((select count(*) from admin_audit_log where action = 'admin.insert') = 3, 'adding admins is logged');

grant select, insert, update, delete on all tables in schema public to authenticated;
-- 008 would have done the line above; 011 must take write access to its tables back again:
revoke all on admin_members, admin_audit_log from authenticated;
grant select on admin_members, admin_audit_log to authenticated;
grant usage, select on all sequences in schema public to authenticated;
revoke all on sequence admin_audit_log_id_seq from authenticated;
set role authenticated;

-- ---------- Owner with a password only (aal1): nothing ----------
set request.uid = '00000000-0000-0000-0000-00000000000a';
set request.jwt.claims = '{"aal":"aal1"}';
select pg_temp.check(not is_admin(), 'owner without MFA is not an admin');
select pg_temp.check((admin_whoami() ->> 'is_admin_account')::boolean, 'whoami: owner account recognised before MFA');
select pg_temp.check(not (admin_whoami() ->> 'mfa_done')::boolean, 'whoami: MFA not done');
select pg_temp.check(jsonb_array_length(admin_whoami() -> 'permissions') = 0, 'whoami: no permissions before MFA');
select pg_temp.check((select count(*) from drivers) = 0, 'owner without MFA cannot read drivers');
select pg_temp.check((select count(*) from incidents) = 0, 'owner without MFA cannot read incidents');
select pg_temp.check((select count(*) from profiles) = 1, 'owner without MFA sees only her own profile');
select pg_temp.check((select count(*) from admin_audit_log) = 0, 'owner without MFA cannot read the audit log');
select pg_temp.check(not admin_can('rides.view'), 'owner without MFA has no permissions');
update drivers set status = 'suspended' where id = '00000000-0000-0000-0000-00000000000c';
reset role;
select pg_temp.check((select status from drivers where id = '00000000-0000-0000-0000-00000000000c') = 'pending',
  'owner without MFA cannot change a driver');
set role authenticated;

-- ---------- Owner with MFA (aal2): everything ----------
set request.uid = '00000000-0000-0000-0000-00000000000a';
set request.jwt.claims = '{"aal":"aal2"}';
select pg_temp.check(is_admin(), 'owner with MFA is an admin');
select pg_temp.check(admin_role() = 'owner', 'owner role');
select pg_temp.check(admin_can('audit.view') and admin_can('admins.manage') and admin_can('settings.pricing') and not admin_can('classic.use'), 'owner permissions');
select pg_temp.check((admin_whoami() ->> 'mfa_done')::boolean and admin_whoami() ->> 'role' = 'owner', 'whoami after MFA');
-- Since 017, admins read drivers, rides and profiles only through the admin_* functions, not the tables.
select pg_temp.check((select count(*) from drivers) = 0 and (select count(*) from profiles) = 1,
  'owner with MFA reads no raw driver rows and only her own profile (017)');
select pg_temp.check((select (j->>'total')::int = 1 from admin_drivers_list('pending') j), 'owner sees the driver through admin_drivers_list');
-- Since 020, the owner reads other admins only through admin_users_list, not the table.
select pg_temp.check((select count(*) from admin_members) = 1, 'owner reads only her own membership row (020)');
select pg_temp.check((select (admin_users_list() -> 'counts' ->> 'active')::int = 3), 'owner sees all 3 admins through admin_users_list');
select admin_set_driver_status('00000000-0000-0000-0000-00000000000c', 'approved', 'Met in person at the office');
select pg_temp.check((select j->>'status' = 'approved' from admin_driver_detail('00000000-0000-0000-0000-00000000000c') j), 'owner approves a driver');
select pg_temp.check((select count(*) from admin_audit_log) = 0, 'owner reads no raw audit rows (020)');
reset role;
select pg_temp.check(exists (select 1 from admin_audit_log where action = 'driver.status'
  and admin_id = '00000000-0000-0000-0000-00000000000a' and admin_role = 'owner'
  and changes -> 'status' = '{"from": "pending", "to": "approved"}'::jsonb), 'driver approval is logged with who and what');
set role authenticated;
-- Since 014, incidents are closed through admin_incident_update (direct admin updates are refused).
select admin_incident_update((select id from incidents limit 1), 'close', 'Spoke to the rider, all fine', null, 'safe');
select pg_temp.check(exists (select 1 from jsonb_array_elements(admin_audit_list(p_action => 'incident.update') -> 'rows') r where r
  -> 'changes' -> 'resolved' ->> 'to' = 'true'), 'resolving an incident is logged');
-- A reason set by an admin function is stored with the change.
-- Since 016, admins block and unblock riders only through admin_set_blocked (direct profile edits are refused).
select admin_set_blocked('00000000-0000-0000-0000-00000000000b', true, 'Rider asked to pause');
select pg_temp.check(exists (select 1 from jsonb_array_elements(admin_audit_list(p_action => 'profile.block') -> 'rows') r
  where r ->> 'reason' = 'Rider asked to pause'), 'the reason is stored with the change');
reset role;
update profiles set blocked = false where id = '00000000-0000-0000-0000-00000000000b'; -- as the owner in the SQL editor
select pg_temp.check((select reason from admin_audit_log where action = 'profile.block' order by id desc limit 1) is null,
  'a reason does not leak into the next transaction');
select pg_temp.check((select count(*) from admin_audit_log where action = 'profile.block') = 2, 'blocking and unblocking are logged');
-- Sensitive values never enter the log.
reset role;
update profiles set phone = '+264819999999' where id = '00000000-0000-0000-0000-00000000000b'; -- SQL editor
select pg_temp.check((select changes ->> 'phone' from admin_audit_log where action = 'profile.update' order by id desc limit 1) = 'changed',
  'a phone change is logged as "changed", not the number');
select pg_temp.check(not exists (select 1 from admin_audit_log where changes::text like '%9999999%' or changes::text like '%90010100123%'),
  'no phone or ID number in the log');
set role authenticated;

-- The log is append-only, even for the owner.
select pg_temp.check(pg_temp.fails($$insert into admin_audit_log (action, target_type) values ('fake', 'x')$$), 'owner cannot insert into the log');
select pg_temp.check(pg_temp.fails($$update admin_audit_log set reason = 'edited'$$), 'owner cannot edit the log');
select pg_temp.check(pg_temp.fails($$delete from admin_audit_log$$), 'owner cannot delete from the log');
select pg_temp.check(pg_temp.fails($$select write_admin_audit('fake', 'x', null, '{}')$$), 'app cannot call write_admin_audit()');
select pg_temp.check(pg_temp.fails($$select admin_member_role('00000000-0000-0000-0000-00000000000f')$$), 'app cannot look up other people''s admin role');
-- Admin membership cannot be changed from the app (A1: SQL editor only).
select pg_temp.check(pg_temp.fails($$insert into admin_members (user_id, role) values ('00000000-0000-0000-0000-00000000000b', 'owner')$$),
  'owner cannot add admins from the app yet');
select pg_temp.check(pg_temp.fails($$update admin_members set role = 'owner' where user_id = '00000000-0000-0000-0000-00000000000f'$$),
  'owner cannot change roles from the app yet');

-- ---------- Finance with MFA: finance only ----------
set request.uid = '00000000-0000-0000-0000-00000000000f';
select pg_temp.check(admin_role() = 'finance', 'finance role');
select pg_temp.check(admin_can('finance.mark_paid') and not admin_can('drivers.review') and not admin_can('audit.view')
  and not admin_can('classic.use') and not admin_can('safety.view'), 'finance permissions');
select pg_temp.check((select count(*) from admin_audit_log) = 0, 'finance cannot read the audit log');
select pg_temp.check((select count(*) from admin_members) = 1, 'finance sees only her own membership');

-- ---------- Support with MFA: view only ----------
set request.uid = '00000000-0000-0000-0000-000000000005';
select pg_temp.check(admin_role() = 'support', 'support role');
select pg_temp.check(admin_can('rides.view') and not admin_can('rides.cancel') and not admin_can('users.block')
  and not admin_can('reveal.contact'), 'support is view only');

-- ---------- Admin profile without membership: nothing ----------
set request.uid = '00000000-0000-0000-0000-0000000000aa';
select pg_temp.check(not is_admin(), 'admin profile without membership is not an admin');
select pg_temp.check(not (admin_whoami() ->> 'is_admin_account')::boolean, 'whoami: not an admin account');
select pg_temp.check((select count(*) from drivers) = 0, 'non-member cannot read drivers');

-- ---------- Rider and driver ----------
set request.uid = '00000000-0000-0000-0000-00000000000b';
select pg_temp.check(not is_admin() and admin_role() is null and not admin_can('rides.view'), 'rider is not an admin');
select pg_temp.check((select count(*) from admin_members) = 0, 'rider sees no admin members');
select pg_temp.check((select count(*) from admin_audit_log) = 0, 'rider cannot read the audit log');
update profiles set full_name = 'Beata R' where id = '00000000-0000-0000-0000-00000000000b';
reset role;
select pg_temp.check(not exists (select 1 from admin_audit_log where changes ? 'full_name'), 'a rider''s own edit is not logged as admin');
set role authenticated;
set request.uid = '00000000-0000-0000-0000-00000000000c';
select pg_temp.check(not is_admin(), 'driver is not an admin');

-- ---------- Deactivated or blocked admin (changed in the SQL editor: no app user) ----------
reset role;
reset request.uid;
update admin_members set active = false where user_id = '00000000-0000-0000-0000-00000000000f';
select pg_temp.check(exists (select 1 from admin_audit_log where action = 'admin.update' and changes -> 'active' ->> 'to' = 'false'),
  'deactivating an admin is logged');
update profiles set blocked = true where id = '00000000-0000-0000-0000-000000000005';
set role authenticated;
set request.uid = '00000000-0000-0000-0000-00000000000f';
select pg_temp.check(not is_admin(), 'deactivated admin is not an admin');
set request.uid = '00000000-0000-0000-0000-000000000005';
select pg_temp.check(not is_admin(), 'blocked admin is not an admin');
reset role;
select pg_temp.check(pg_temp.fails($$truncate admin_audit_log$$), 'even the database owner cannot truncate the log');
select pg_temp.check(pg_temp.fails($$delete from admin_audit_log$$), 'even the database owner cannot delete from the log');

-- Internal functions stay internal; the dashboard can call only these.
select pg_temp.check(not has_function_privilege('authenticated', 'public.write_admin_audit(text, text, text, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.admin_member_role(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.audit_admin_change()', 'execute'), 'internal admin functions are not callable');
select pg_temp.check(has_function_privilege('authenticated', 'public.admin_whoami()', 'execute')
  and has_function_privilege('authenticated', 'public.admin_can(text)', 'execute'), 'dashboard functions are callable');

\o
\echo ALL ADMIN CHECKS PASSED
