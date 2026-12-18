-- Tests for 019_admin_settings.sql: who may see and change the settings, field permissions (commission vs prices),
-- reason and version checks, value checks done in the database, history with reasons and diffs, restore, the audit
-- log, no direct edits by admins, riders and drivers still reading prices and quoting, and the Drivers "low" tab.
-- Run on a fresh database with schema.sql and ALL migrations (see privacy-test.sql for the commands), then:
--   psql -d p -v ON_ERROR_STOP=1 -f supabase/tests/admin-settings-test.sql
-- The last line is "ALL SETTINGS CHECKS PASSED" when everything holds.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
\o /dev/null

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'SETTINGS CHECK FAILED: %', what; end if;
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
-- A owner · O operations · Y safety · F finance · S support · B, D riders · C, G drivers
insert into auth.users values
 ('00000000-0000-0000-0000-00000000000a','a@x','{"full_name":"Ada Owner","phone":"+264810000001"}'),
 ('00000000-0000-0000-0000-000000000001','o@x','{"full_name":"Olga Ops","phone":"+264810000011"}'),
 ('00000000-0000-0000-0000-000000000002','y@x','{"full_name":"Yolanda Safety","phone":"+264810000012"}'),
 ('00000000-0000-0000-0000-00000000000f','f@x','{"full_name":"Fiina Finance","phone":"+264810000006"}'),
 ('00000000-0000-0000-0000-000000000005','s@x','{"full_name":"Saara Support","phone":"+264810000007"}'),
 ('00000000-0000-0000-0000-00000000000b','b@x','{"full_name":"Beata Rider","phone":"+264 81 234 5678"}'),
 ('00000000-0000-0000-0000-00000000000d','d@x','{"full_name":"Dina Nangolo","phone":"+264 81 876 5432"}'),
 ('00000000-0000-0000-0000-00000000000c','c@x','{"full_name":"Clara Driver","phone":"+264 81 000 0003","role":"driver"}'),
 ('00000000-0000-0000-0000-000000000006','g@x','{"full_name":"Gerda Kapia","phone":"+264 81 000 0016","role":"driver"}');
update profiles set role = 'admin' where id in ('00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-00000000000f','00000000-0000-0000-0000-000000000005');
insert into admin_members (user_id, role) values
 ('00000000-0000-0000-0000-00000000000a','owner'), ('00000000-0000-0000-0000-000000000001','operations'),
 ('00000000-0000-0000-0000-000000000002','safety'), ('00000000-0000-0000-0000-00000000000f','finance'),
 ('00000000-0000-0000-0000-000000000005','support');
set session_replication_role = replica;
insert into drivers (id, car_make, car_colour, plate, permit_number, permit_expiry, prdp_expiry, roadworthy_expiry,
                     insurance_expiry, police_clearance_date, id_number, licence_expiry, status, is_online)
select v.id::uuid, 'Toyota Corolla', 'White', v.plate, 'PPT-' || v.plate, '2030-01-01', '2030-01-01', '2030-01-01', '2030-01-01',
       current_date, v.idn, '2030-01-01', v.st, false
from (values ('00000000-0000-0000-0000-00000000000c', 'N 1 W', '90010100121', 'approved'),
             ('00000000-0000-0000-0000-000000000006', 'N 2 W', '90010100122', 'approved')) as v(id, plate, idn, st);
update profiles set rating_avg = 3.1, rating_count = 4 where id = '00000000-0000-0000-0000-000000000006';
update profiles set rating_avg = 4.8, rating_count = 9 where id = '00000000-0000-0000-0000-00000000000c';
set session_replication_role = origin;

set role authenticated;
-- ---------- Who sees the page ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.check((select (j->'can_edit'->>'pricing')::boolean and (j->'can_edit'->>'commission')::boolean
  and (j->'config'->>'version')::int = 1 and not (j->'config' ? 'updated_by') and j ? 'market' from admin_settings() j), 'owner sees and may edit everything');
select pg_temp.as_user('00000000-0000-0000-0000-000000000001');
select pg_temp.check((select (j->'can_edit'->>'pricing')::boolean and not (j->'can_edit'->>'commission')::boolean from admin_settings() j),
  'operations may edit prices, not the commission');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000f');
select pg_temp.check((select not (j->'can_edit'->>'pricing')::boolean and (j->'can_edit'->>'commission')::boolean from admin_settings() j),
  'finance may edit the commission, not prices');
select pg_temp.as_user('00000000-0000-0000-0000-000000000005');
select pg_temp.check(pg_temp.fails($$select admin_settings()$$), 'support cannot open settings');
select pg_temp.as_user('00000000-0000-0000-0000-000000000002');
select pg_temp.check(pg_temp.fails($$select admin_pricing_history()$$), 'safety cannot read the history');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a', 'aal1');
select pg_temp.check(pg_temp.fails($$select admin_settings()$$), 'owner without MFA is refused');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b', 'aal1');
select pg_temp.check(pg_temp.fails($$select admin_update_pricing('{"per_km": 1}', 'I want cheap rides please', 1)$$), 'a rider cannot change prices');

-- ---------- No direct edits ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
with u as (update pricing_config set per_km = 1 returning 1) select pg_temp.check((select count(*) from u) = 0, 'owner cannot edit the table directly');
select pg_temp.check((select count(*) from pricing_config_history) = 0, 'owner cannot read the history table directly');

-- ---------- Field permissions ----------
select pg_temp.as_user('00000000-0000-0000-0000-000000000001');
select pg_temp.check(pg_temp.fails($$select admin_update_pricing('{"commission_pct": 12}', 'Raise commission for testing', 1)$$),
  'operations cannot change the commission');
select pg_temp.check(pg_temp.fails($$select admin_update_pricing('{"per_km": 9, "commission_pct": 12}', 'Mixed change for testing', 1)$$),
  'operations cannot sneak the commission into a price change');
select pg_temp.check((admin_update_pricing('{"per_km": 9, "traffic_level": "heavy"}', 'Fuel price went up this week', 1)->>'version')::int = 2,
  'operations changes prices and traffic');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000f');
select pg_temp.check(pg_temp.fails($$select admin_update_pricing('{"per_km": 10}', 'Finance tries a price change', 2)$$),
  'finance cannot change prices');
select pg_temp.check((admin_update_pricing('{"commission_pct": 12}', 'Board approved 12 percent', 2)->'changes'->'commission_pct'->>'to')::numeric = 12,
  'finance changes the commission and gets the change back');

-- ---------- Reason, version, unknown fields, value checks ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.check(pg_temp.fails($$select admin_update_pricing('{"per_km": 8}', 'short', 3)$$), 'a reason under 10 characters is refused');
select pg_temp.check(pg_temp.fails($$select admin_update_pricing('{"per_km": 8}', 'A good long reason here', 2)$$), 'a stale version is refused');
select pg_temp.check(pg_temp.fails($$select admin_update_pricing('{"version": 99}', 'Try to set the version', 3)$$), 'version cannot be set');
select pg_temp.check(pg_temp.fails($$select admin_update_pricing('{"currency": "US$"}', 'Try to set the currency', 3)$$), 'currency cannot be set');
select pg_temp.check(pg_temp.fails($$select admin_update_pricing('{"hack": 1}', 'Unknown field for testing', 3)$$), 'unknown fields are refused');
select pg_temp.check(pg_temp.fails($$select admin_update_pricing('{}', 'Nothing at all to change', 3)$$), 'an empty change is refused');
select pg_temp.check(pg_temp.fails($$select admin_update_pricing('{"per_km": 9}', 'Same value as now again', 3)$$), 'a change to the same value is refused');
select pg_temp.check(pg_temp.fails($$select admin_update_pricing('{"min_fare": 10}', 'Minimum below the floor', 3)$$), 'a minimum below N$15 is refused');
select pg_temp.check(pg_temp.fails($$select admin_update_pricing('{"per_km": 800}', 'Typo with an extra zero', 3)$$), 'a typo-sized price is refused');
select pg_temp.check(pg_temp.fails($$select admin_update_pricing('{"per_km": "9"}', 'Text instead of a number', 3)$$), 'text instead of a number is refused');
select pg_temp.check(pg_temp.fails($$select admin_update_pricing('{"max_counters_per_driver": 2.5}', 'Half a counter-offer', 3)$$), 'whole-number fields need whole numbers');
select pg_temp.check(pg_temp.fails($$select admin_update_pricing('{"commission_pct": 60}', 'Far too much commission', 3)$$), 'commission above 50% is refused');
select pg_temp.check(pg_temp.fails($$select admin_update_pricing('{"night_start": "25:00"}', 'Bad night start time', 3)$$), 'a bad time is refused');
select pg_temp.check(pg_temp.fails($$select admin_update_pricing('{"traffic_level": "jam"}', 'Unknown traffic level', 3)$$), 'an unknown traffic level is refused');
select pg_temp.check(pg_temp.fails($$select admin_update_pricing('{"peak_windows": [{"days": [1], "start": "09:00", "end": "08:00"}]}', 'Window ends before start', 3)$$),
  'a peak window ending before it starts is refused');
select pg_temp.check(pg_temp.fails($$select admin_update_pricing('{"peak_windows": [{"days": [9], "start": "07:00", "end": "08:00"}]}', 'Day nine does not exist', 3)$$),
  'a day outside 0-6 is refused');
select pg_temp.check((select version from pricing_config) = 3, 'nothing was saved by the refused changes');
select pg_temp.check((admin_update_pricing('{"peak_windows": [{"days": [1,2,3,4,5], "start": "06:00", "end": "09:00"}], "min_fare": 20}',
  'Longer morning peak, higher minimum', 3)->>'version')::int = 4, 'a valid peak window and minimum are saved');

-- ---------- History, audit, restore ----------
select pg_temp.check((select (j->>'total')::int = 4 and j->'rows'->0->>'reason' = 'Longer morning peak, higher minimum'
  and j->'rows'->0->>'changed_by_name' = 'Ada' and (j->'rows'->0->>'is_live')::boolean
  and (j->'rows'->1->'changes'->'commission_pct'->>'from')::numeric = 10 and j->'rows'->1->>'changed_by_name' = 'Fiina'
  and j->'rows'->2->'changes' ? 'per_km' and j->'rows'->2->'changes' ? 'traffic_level'
  and j->'rows'->3->'changes' = '{}'::jsonb and j->'rows'->3->'differs_from_live' ? 'commission_pct'
  from admin_pricing_history() j), 'history shows who, why and what changed');
reset role;
select pg_temp.check((select count(*) = 3 and bool_and(action = 'pricing_config.update') and bool_and(reason is not null)
  from admin_audit_log where target_type = 'pricing_config'), 'every change is in the audit log with its reason');
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-000000000001');
select pg_temp.check(pg_temp.fails($$select admin_restore_pricing(1, 'Back to the start please', 4)$$),
  'operations cannot restore a version with another commission');
select pg_temp.check((admin_restore_pricing(3, 'Undo the longer peak and minimum', 4)->>'version')::int = 5, 'operations restores a version with the same commission');
select pg_temp.check((select min_fare = 40 and peak_windows->0->>'start' = '06:30' and commission_pct = 12 and per_km = 9 from pricing_config),
  'restore puts back prices and keeps the later commission');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.check((select (j->'rows'->0->>'restored_from')::int = 3 from admin_pricing_history() j), 'history says what was restored');
select pg_temp.check(pg_temp.fails($$select admin_restore_pricing(5, 'Restore the live version', 5)$$), 'restoring the live version is refused');
select pg_temp.check(pg_temp.fails($$select admin_restore_pricing(77, 'Version that does not exist', 5)$$), 'an unknown version is refused');

-- ---------- Riders and drivers still read prices and quote ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b', 'aal1');
select pg_temp.check((select per_km = 9 and commission_pct = 12 from pricing_config), 'a rider reads the live prices');
select pg_temp.check((select recommended > 0 from quote_trip(-22.57, 17.09, -22.56, 17.08)), 'a rider still gets a quote');
select pg_temp.check((select count(*) from pricing_config_history) = 0, 'a rider cannot read the history');

-- ---------- Drivers "low" tab ----------
select pg_temp.as_user('00000000-0000-0000-0000-000000000005');
select pg_temp.check((select (j->>'total')::int = 1 and j->'rows'->0->>'full_name' = 'Gerda Kapia' and (j->'counts'->>'low')::int = 1
  and (j->'counts'->>'approved')::int = 2 from admin_drivers_list('low') j), 'the low tab lists approved drivers below 3.5');
select pg_temp.check(not admin_can('classic.use'), 'nobody has the Classic screen any more');

reset role;
\o
select 'ALL SETTINGS CHECKS PASSED' as result;
