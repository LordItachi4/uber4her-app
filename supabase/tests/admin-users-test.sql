-- Tests for 020_admin_users.sql: only Owners with MFA manage admins and read the audit log; adding an admin is
-- refused for unknown emails, drivers, accounts with rides, blocked accounts and existing admins; role changes and
-- switching off/on work at once and are logged with the reason; nobody changes their own access; the last Owner is
-- protected; the audit log filters, pages and downloads (the download is logged); no direct reads of the tables.
-- Run on a fresh database with schema.sql and ALL migrations (see privacy-test.sql for the commands), then:
--   psql -d p -v ON_ERROR_STOP=1 -f supabase/tests/admin-users-test.sql
-- The last line is "ALL USERS CHECKS PASSED" when everything holds.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
\o /dev/null

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'USERS CHECK FAILED: %', what; end if;
  raise notice 'ok: %', what;
end $$;
create function pg_temp.fails(stmt text, msg text default null) returns boolean language plpgsql as $$
begin
  execute stmt;
  return false;
exception when others then
  if msg is not null and sqlerrm not like '%' || msg || '%' then
    raise notice 'unexpected error: %', sqlerrm;
    return false;
  end if;
  return true;
end $$;
create function pg_temp.as_user(uid text, aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.uid', uid, false);
  perform set_config('request.jwt.claims', json_build_object('aal', aal)::text, false);
end $$;

-- ---------- People ----------
-- A owner · O operations · Y safety · F finance · S support · B rider with a ride · N new rider · K blocked rider
-- C driver · Z second owner (added in the test)
insert into auth.users values
 ('00000000-0000-0000-0000-00000000000a','a@x','{"full_name":"Ada Owner","phone":"+264810000001"}'),
 ('00000000-0000-0000-0000-000000000001','o@x','{"full_name":"Olga Ops","phone":"+264810000011"}'),
 ('00000000-0000-0000-0000-000000000002','y@x','{"full_name":"Yolanda Safety","phone":"+264810000012"}'),
 ('00000000-0000-0000-0000-00000000000f','f@x','{"full_name":"Fiina Finance","phone":"+264810000006"}'),
 ('00000000-0000-0000-0000-000000000005','s@x','{"full_name":"Saara Support","phone":"+264810000007"}'),
 ('00000000-0000-0000-0000-00000000000b','b@x','{"full_name":"Beata Rider","phone":"+264 81 234 5678"}'),
 ('00000000-0000-0000-0000-000000000007','New.Person@X','{"full_name":"Nangula New","phone":"+264 81 234 0007"}'),
 ('00000000-0000-0000-0000-000000000008','k@x','{"full_name":"Kati Blocked","phone":"+264 81 234 0008"}'),
 ('00000000-0000-0000-0000-000000000009','z@x','{"full_name":"Zelda Second","phone":"+264 81 234 0009"}'),
 ('00000000-0000-0000-0000-00000000000c','c@x','{"full_name":"Clara Driver","phone":"+264 81 000 0003","role":"driver"}');
update profiles set role = 'admin' where id in ('00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-00000000000f','00000000-0000-0000-0000-000000000005');
insert into admin_members (user_id, role) values
 ('00000000-0000-0000-0000-00000000000a','owner'), ('00000000-0000-0000-0000-000000000001','operations'),
 ('00000000-0000-0000-0000-000000000002','safety'), ('00000000-0000-0000-0000-00000000000f','finance'),
 ('00000000-0000-0000-0000-000000000005','support');
update auth.users set last_sign_in_at = '2026-12-18 07:00+00' where id = '00000000-0000-0000-0000-00000000000a';
insert into auth.mfa_factors (user_id) values ('00000000-0000-0000-0000-00000000000a');
insert into auth.mfa_factors (user_id, status) values ('00000000-0000-0000-0000-000000000001', 'unverified');
set session_replication_role = replica;
update profiles set blocked = true where id = '00000000-0000-0000-0000-000000000008';
insert into drivers (id, car_make, car_colour, plate, permit_number, permit_expiry, prdp_expiry, roadworthy_expiry,
                     insurance_expiry, police_clearance_date, id_number, licence_expiry, status, is_online)
values ('00000000-0000-0000-0000-00000000000c', 'Toyota Corolla', 'White', 'N 1 W', 'PPT-1', '2030-01-01', '2030-01-01', '2030-01-01',
        '2030-01-01', current_date, '90010100121', '2030-01-01', 'approved', false);
insert into rides (id, code, rider_id, pickup_area, pickup_text, dropoff_area, dropoff_text, payment_method, passengers, offered_fare, status)
values ('00000000-0000-0000-0000-0000000000f1','USR001','00000000-0000-0000-0000-00000000000b','A','1 St','B','x','cash',
        '[{"name":"B","type":"woman"}]',100,'cancelled');
set session_replication_role = origin;

set role authenticated;
-- ---------- Who may open the page ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.check((select (j->'counts'->>'active')::int = 5 and (j->'counts'->>'off')::int = 0 and (j->>'total')::int = 5
  and j->'rows'->0->>'role' = 'owner' from admin_users_list() j), 'owner sees all 5 admins, owners first');
select pg_temp.check((select (r->>'mfa_set_up')::boolean and (r->>'is_me')::boolean and r->>'email' = 'a@x'
  and (r->>'last_sign_in_at')::timestamptz = '2026-12-18 07:00+00' from jsonb_array_elements(admin_users_list() -> 'rows') r
  where r->>'user_id' = '00000000-0000-0000-0000-00000000000a'), 'owner row: authenticator set up, last sign-in, is me');
select pg_temp.check((select not (r->>'mfa_set_up')::boolean and not (r->>'is_me')::boolean from jsonb_array_elements(admin_users_list() -> 'rows') r
  where r->>'user_id' = '00000000-0000-0000-0000-000000000001'), 'an unfinished authenticator does not count as set up');
select pg_temp.check((select (admin_users_list('active', 'fiina') ->> 'total')::int = 1 and (admin_users_list('active', 's@X') ->> 'total')::int = 1),
  'search by name or email');
select pg_temp.check(pg_temp.fails($$select admin_users_list('everyone')$$, 'Unknown tab'), 'unknown tab refused');
select pg_temp.check((select (admin_audit_list() ->> 'total')::int >= 0), 'owner opens the audit log');
-- No direct reads since 020.
select pg_temp.check((select count(*) from admin_members) = 1, 'owner reads only her own membership row');
select pg_temp.check((select count(*) from admin_audit_log) = 0, 'owner reads no raw audit rows');

do $$ declare u text; begin
  foreach u in array array['00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002',
                           '00000000-0000-0000-0000-00000000000f','00000000-0000-0000-0000-000000000005'] loop
    perform pg_temp.as_user(u);
    perform pg_temp.check(pg_temp.fails($q$select admin_users_list()$q$, 'Owners only'), 'non-owner cannot list admins: ' || u);
    perform pg_temp.check(pg_temp.fails($q$select admin_audit_list()$q$, 'Owners only'), 'non-owner cannot read the audit log: ' || u);
    perform pg_temp.check(pg_temp.fails($q$select admin_audit_export()$q$, 'Owners only'), 'non-owner cannot download the audit log: ' || u);
    perform pg_temp.check(pg_temp.fails($q$select admin_add_user('new.person@x', 'support', 'Needs to help riders')$q$, 'Owners only'),
      'non-owner cannot add admins: ' || u);
    perform pg_temp.check(pg_temp.fails($q$select admin_set_user_role('00000000-0000-0000-0000-000000000005', 'owner', 'Promote myself please')$q$, 'Owners only'),
      'non-owner cannot change roles: ' || u);
    perform pg_temp.check((select count(*) from admin_members) = 1, 'non-owner reads only her own membership: ' || u);
  end loop;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a', 'aal1');
select pg_temp.check(pg_temp.fails($$select admin_users_list()$$, 'Owners only'), 'owner without MFA cannot list admins');
select pg_temp.check(pg_temp.fails($$select admin_set_user_active('00000000-0000-0000-0000-000000000005', false, 'Left the company now')$$, 'Owners only'),
  'owner without MFA cannot switch admins off');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.check(pg_temp.fails($$select admin_add_user('b@x', 'owner', 'Make me the boss please')$$, 'Owners only'), 'a rider cannot make herself admin');
select pg_temp.check((select count(*) from admin_members) = 0 and (select count(*) from admin_audit_log) = 0, 'a rider reads no admin tables');

-- ---------- Add ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.check(pg_temp.fails($$select admin_add_user('nobody@x', 'support', 'Needs to help riders')$$, 'sign up in the app first'), 'unknown email refused');
select pg_temp.check(pg_temp.fails($$select admin_add_user('c@x', 'support', 'Needs to help riders')$$, 'driver account'), 'a driver account refused');
select pg_temp.check(pg_temp.fails($$select admin_add_user('b@x', 'support', 'Needs to help riders')$$, 'has rides'), 'an account with rides refused');
select pg_temp.check(pg_temp.fails($$select admin_add_user('k@x', 'support', 'Needs to help riders')$$, 'blocked'), 'a blocked account refused');
select pg_temp.check(pg_temp.fails($$select admin_add_user('f@x', 'support', 'Needs to help riders')$$, 'already an admin'), 'an existing admin refused');
select pg_temp.check(pg_temp.fails($$select admin_add_user('new.person@x', 'boss', 'Needs to help riders')$$, 'Unknown role'), 'unknown role refused');
select pg_temp.check(pg_temp.fails($$select admin_add_user('new.person@x', 'support', 'short')$$, 'at least 10'), 'short reason refused');
select pg_temp.check((select j->>'role' = 'support' from admin_add_user('  NEW.person@x ', 'support', 'Joins the help desk on Monday') j),
  'a fresh rider account becomes Support (email case and spaces ignored)');
select pg_temp.check((select (r->>'added_by_name') = 'Ada' and r->>'role' = 'support' from jsonb_array_elements(admin_users_list('active', 'Nangula') -> 'rows') r),
  'the new admin is listed with who added her');
select pg_temp.as_user('00000000-0000-0000-0000-000000000007');
select pg_temp.check(is_admin() and admin_role() = 'support', 'the new admin is an admin at once (with MFA)');
select pg_temp.as_user('00000000-0000-0000-0000-000000000007', 'aal1');
select pg_temp.check(not is_admin(), 'the new admin still needs MFA');

-- ---------- Change role ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.check(pg_temp.fails($$select admin_set_user_role('00000000-0000-0000-0000-00000000000a', 'support', 'Stepping back from owner')$$, 'your own access'),
  'owner cannot change her own role');
select pg_temp.check(pg_temp.fails($$select admin_set_user_role('00000000-0000-0000-0000-000000000005', 'support', 'Same role again ok')$$, 'already has that role'),
  'same role refused');
select pg_temp.check(pg_temp.fails($$select admin_set_user_role('00000000-0000-0000-0000-00000000000b', 'support', 'Not an admin at all')$$, 'Admin not found'),
  'non-admin refused');
select admin_set_user_role('00000000-0000-0000-0000-000000000007', 'safety', 'Moved to the safety desk');
select pg_temp.as_user('00000000-0000-0000-0000-000000000007');
select pg_temp.check(admin_role() = 'safety' and admin_can('safety.view'), 'the new role works at once');

-- ---------- Switch off / on ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.check(pg_temp.fails($$select admin_set_user_active('00000000-0000-0000-0000-00000000000a', false, 'I am leaving now')$$, 'your own access'),
  'owner cannot switch herself off');
select admin_set_user_active('00000000-0000-0000-0000-000000000007', false, 'Contract ended this week');
select pg_temp.check((select (j->'counts'->>'active')::int = 5 and (j->'counts'->>'off')::int = 1 from admin_users_list() j), 'counts move to switched off');
select pg_temp.check((select (admin_users_list('off') -> 'rows' -> 0 ->> 'user_id') = '00000000-0000-0000-0000-000000000007'), 'listed under switched off');
select pg_temp.check(pg_temp.fails($$select admin_set_user_active('00000000-0000-0000-0000-000000000007', false, 'Contract ended this week')$$, 'already switched off'),
  'switching off twice refused');
select pg_temp.as_user('00000000-0000-0000-0000-000000000007');
select pg_temp.check(not is_admin() and not admin_can('safety.view'), 'a switched-off admin loses access at once');
select pg_temp.check(pg_temp.fails($$select admin_incidents_list()$$), 'a switched-off admin cannot open admin pages');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select admin_set_user_active('00000000-0000-0000-0000-000000000007', true, 'Contract renewed for 2027');
select pg_temp.as_user('00000000-0000-0000-0000-000000000007');
select pg_temp.check(is_admin() and admin_role() = 'safety', 'switched back on with her role');

-- ---------- The last Owner ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select admin_add_user('z@x', 'owner', 'Second owner for holidays');
select pg_temp.as_user('00000000-0000-0000-0000-000000000009');
select pg_temp.check(admin_can('admins.manage'), 'the second owner can manage admins');
select admin_set_user_role('00000000-0000-0000-0000-00000000000a', 'operations', 'Ada moves to operations');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.check(not admin_can('admins.manage'), 'Ada lost admins.manage at once');
-- Zelda is now the only Owner and cannot remove or demote herself, so there is always an Owner left.
select pg_temp.as_user('00000000-0000-0000-0000-000000000009');
select pg_temp.check(pg_temp.fails($$select admin_set_user_role('00000000-0000-0000-0000-000000000009', 'support', 'Stepping back for now')$$, 'your own access'),
  'the last owner cannot demote herself');
select pg_temp.check(pg_temp.fails($$select admin_set_user_active('00000000-0000-0000-0000-000000000009', false, 'Stepping back for now')$$, 'your own access'),
  'the last owner cannot switch herself off');
select admin_set_user_role('00000000-0000-0000-0000-00000000000a', 'owner', 'Ada is back as owner');
select pg_temp.check(pg_temp.fails($$select admin_set_user_active('00000000-0000-0000-0000-00000000000a', true, 'Ada is already on')$$, 'already on'),
  'switching on twice refused');
select pg_temp.check(pg_temp.fails($$select admin_keep_an_owner('00000000-0000-0000-0000-00000000000a')$$), 'the internal guard is not callable from the app');
-- The guard itself (a safety net under the self-change rule): switched-off and blocked owners do not count.
reset role;
-- (The SQL-editor session here still carries Zelda's user id, so block first, while she is an active owner.)
update profiles set blocked = true where id = '00000000-0000-0000-0000-000000000005';
update admin_members set active = false where user_id = '00000000-0000-0000-0000-000000000009';
update admin_members set role = 'owner' where user_id = '00000000-0000-0000-0000-000000000005';
select pg_temp.check(pg_temp.fails($$select admin_keep_an_owner('00000000-0000-0000-0000-00000000000a')$$, 'last active Owner'),
  'the guard refuses when the only active, unblocked owner would leave');
update admin_members set active = true where user_id = '00000000-0000-0000-0000-000000000009';
select pg_temp.check(not pg_temp.fails($$select admin_keep_an_owner('00000000-0000-0000-0000-00000000000a')$$), 'with another active owner the guard passes');
update admin_members set role = 'support' where user_id = '00000000-0000-0000-0000-000000000005';
update profiles set blocked = false where id = '00000000-0000-0000-0000-000000000005';
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-000000000005');
select pg_temp.check(is_admin() and admin_role() = 'support', 'Saara is back to Support after the guard test');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select admin_set_user_role('00000000-0000-0000-0000-000000000009', 'finance', 'Zelda moves to finance');
select pg_temp.as_user('00000000-0000-0000-0000-000000000009');
select pg_temp.check(pg_temp.fails($$select admin_set_user_role('00000000-0000-0000-0000-00000000000a', 'finance', 'Ada to finance too')$$, 'Owners only'),
  'the demoted owner has lost admins.manage');

-- ---------- Audit log ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.check((select (j->>'total')::int = 1 and j->'rows'->0->>'reason' = 'Joins the help desk on Monday'
  from admin_audit_list(p_action => 'admin.insert', p_search => 'help desk') j), 'adding an admin is logged with the reason');
select pg_temp.check((select r->'changes'->'role' = '{"from": "support", "to": "safety"}'::jsonb and r->>'reason' = 'Moved to the safety desk'
  and r->>'admin_name' = 'Ada Owner' and r->>'admin_role' = 'owner' and r->>'target_name' = 'Nangula New'
  from jsonb_array_elements(admin_audit_list(p_search => 'safety desk') -> 'rows') r where r->>'action' = 'admin.update'),
  'a role change is logged with who, what and why');
select pg_temp.check((select count(*) = 2 from jsonb_array_elements(admin_audit_list(p_target => 'admin_member', p_search => 'Contract') -> 'rows') r),
  'switching off and on are both logged');
select pg_temp.check((select bool_and(r->>'admin_id' = '00000000-0000-0000-0000-000000000009')
  from jsonb_array_elements(admin_audit_list(p_admin => '00000000-0000-0000-0000-000000000009') -> 'rows') r), 'filter by admin');
select pg_temp.check((select (admin_audit_list(p_from => now() + interval '1 day') ->> 'total')::int = 0), 'filter by date');
select pg_temp.check((select (admin_audit_list(p_action => '%') ->> 'total')::int = 0), 'a % in the action filter is literal');
select pg_temp.check(pg_temp.fails($$select admin_audit_list(p_from => now(), p_to => now() - interval '1 day')$$, 'valid period'), 'bad period refused');
select pg_temp.check((select jsonb_array_length(j->'admins') = 7 and j->'targets' ? 'admin_member' from admin_audit_list() j), 'filter choices are returned');
select pg_temp.check((select (r->>'admin_name') = 'SQL editor' from jsonb_array_elements(admin_audit_list(p_action => 'admin.insert') -> 'rows') r
  where r->>'admin_id' is null limit 1), 'SQL editor changes are named as such');
select pg_temp.check((select jsonb_array_length(admin_audit_export(p_target => 'admin_member')) > 3), 'download returns the rows');
select pg_temp.check((select (admin_audit_list(p_action => 'audit.export') ->> 'total')::int = 1), 'the download itself is logged');
select pg_temp.check((select count(*) from admin_audit_log) = 0 and (select count(*) from admin_members) = 1, 'still no direct reads');
select pg_temp.check(pg_temp.fails($$select admin_audit_rows(null, null, null, null, null, null)$$), 'the internal reader is not callable from the app');

reset role;
\o
select 'ALL USERS CHECKS PASSED' as result;
