-- Tests for 018_admin_finance.sql: who may see the finance page, that its sums match hand-counted trips, periods,
-- filters and search, per-driver statements, the CSV export (logged, no phone numbers), mark paid with a note,
-- and that admins no longer read ratings, quotes, fare changes, negotiation history or driver reviews directly.
-- Run on a fresh database with schema.sql and ALL migrations (see privacy-test.sql for the commands), then:
--   psql -d p -v ON_ERROR_STOP=1 -f supabase/tests/admin-finance-test.sql
-- The last line is "ALL FINANCE CHECKS PASSED" when everything holds.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
\o /dev/null

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'FINANCE CHECK FAILED: %', what; end if;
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
create function pg_temp.book(uid text) returns uuid language plpgsql as $$
declare q fare_quotes; rid uuid;
begin
  perform pg_temp.as_user(uid, 'aal1');
  q := quote_trip(-22.57, 17.09, -22.56, 17.08);
  insert into rides (rider_id, pickup_area, pickup_street, pickup_text, pickup_lat, pickup_lng, dropoff_area, dropoff_text,
                     dropoff_lat, dropoff_lng, payment_method, passengers, offered_fare, quote_id, trusted_contact_name, trusted_contact_phone)
  values (uid::uuid, 'Klein Windhoek', 'Nelson Mandela Ave', '7 Hidden St', -22.57, 17.09, 'CBD', 'Post Street Mall', -22.56, 17.08,
          'cash', '[{"name":"Test","type":"woman"}]', q.recommended, q.id, 'Mum', '+264 81 555 4444') returning id into rid;
  return rid;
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
       current_date, v.idn, '2030-01-01', 'approved', false
from (values ('00000000-0000-0000-0000-00000000000c', 'N 1 W', '90010100121'),
             ('00000000-0000-0000-0000-000000000006', 'N 2 W', '90010100122')) as v(id, plate, idn);
-- Completed trips (fare / driver earnings): F1 Beata+Clara 100/90 cash paid 2 days ago; F2 Dina+Clara 80/72 EFT unpaid
-- yesterday; F3 Beata+Gerda 50/45 eWallet unpaid 3 hours ago; F4 Dina+Gerda 60/54 cash paid 40 days ago.
-- Not counted: F5 on a trip now, F6 cancelled.
insert into rides (id, code, rider_id, driver_id, pickup_area, pickup_text, dropoff_area, dropoff_text, payment_method, passengers,
                   offered_fare, fare, commission_pct, driver_earnings, status, paid, paid_at, created_at, completed_at, trusted_contact_phone)
values
 ('00000000-0000-0000-0000-0000000000f1','FIN001','00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000c','A','1 Hidden St','B','x','cash','[{"name":"B","type":"woman"}]',100,100,10,90,'completed',true, now() - interval '2 days', now() - interval '2 days', now() - interval '2 days', '+264 81 555 4444'),
 ('00000000-0000-0000-0000-0000000000f2','FIN002','00000000-0000-0000-0000-00000000000d','00000000-0000-0000-0000-00000000000c','A','2 Hidden St','B','x','eft','[{"name":"D","type":"woman"}]',80,80,10,72,'completed',false,null, now() - interval '1 day', now() - interval '1 day', null),
 ('00000000-0000-0000-0000-0000000000f3','FIN003','00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-000000000006','A','3 Hidden St','B','x','ewallet','[{"name":"B","type":"woman"}]',50,50,10,45,'completed',false,null, now() - interval '3 hours', now() - interval '3 hours', null),
 ('00000000-0000-0000-0000-0000000000f4','FIN004','00000000-0000-0000-0000-00000000000d','00000000-0000-0000-0000-000000000006','A','4 Hidden St','B','x','cash','[{"name":"D","type":"woman"}]',60,60,10,54,'completed',true, now() - interval '40 days', now() - interval '40 days', now() - interval '40 days', null),
 ('00000000-0000-0000-0000-0000000000f5','FIN005','00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000c','A','5 Hidden St','B','x','cash','[{"name":"B","type":"woman"}]',70,70,10,63,'in_progress',false,null, now() - interval '10 minutes', null, null),
 ('00000000-0000-0000-0000-0000000000f6','FIN006','00000000-0000-0000-0000-00000000000d',null,'A','6 Hidden St','B','x','cash','[{"name":"D","type":"woman"}]',40,null,null,null,'cancelled',false,null, now() - interval '5 hours', null, null);
insert into ratings (ride_id, rater_id, ratee_id, stars, comment)
values ('00000000-0000-0000-0000-0000000000f1','00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000c',5,'Great');
insert into negotiation_events (ride_id, actor_id, actor_role, action, amount)
values ('00000000-0000-0000-0000-0000000000f1','00000000-0000-0000-0000-00000000000b','rider','requested',100);
insert into fare_change_requests (ride_id, proposed_by, amount, reason)
values ('00000000-0000-0000-0000-0000000000f5','00000000-0000-0000-0000-00000000000c',80,'Extra stop');
insert into driver_reviews (driver_id, status, note) values ('00000000-0000-0000-0000-00000000000c','approved','Checked in person');
set session_replication_role = origin;

grant select, insert, update, delete on all tables in schema public to authenticated;
revoke all on admin_members, admin_audit_log, incident_notes, account_actions, admin_signals from authenticated;
grant select on admin_members, admin_audit_log, admin_signals to authenticated;
grant usage, select on all sequences in schema public to authenticated;
revoke all on sequence admin_audit_log_id_seq, account_actions_id_seq from authenticated;
set role authenticated;
-- Dina asks for a price (a fare quote row).
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d', 'aal1');
select quote_trip(-22.57, 17.09, -22.56, 17.08);

-- ---------- Who may see it ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.check(pg_temp.fails($$select admin_finance_summary()$$), 'a rider cannot see finance');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select pg_temp.check(pg_temp.fails($$select admin_finance_trips()$$), 'a driver cannot see finance');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a', 'aal1');
select pg_temp.check(pg_temp.fails($$select admin_finance_summary()$$), 'an owner without the authenticator cannot see finance');
select pg_temp.as_user('00000000-0000-0000-0000-000000000001');
select pg_temp.check(pg_temp.fails($$select admin_finance_summary()$$) and pg_temp.fails($$select admin_finance_trips()$$)
  and pg_temp.fails($$select admin_driver_statements()$$) and pg_temp.fails($$select admin_finance_export(now() - interval '1 day', now())$$),
  'operations cannot see finance');
select pg_temp.as_user('00000000-0000-0000-0000-000000000002');
select pg_temp.check(pg_temp.fails($$select admin_finance_summary()$$), 'safety cannot see finance');
select pg_temp.as_user('00000000-0000-0000-0000-000000000005');
select pg_temp.check(pg_temp.fails($$select admin_finance_summary()$$), 'support cannot see finance');

-- ---------- Sums (Finance) ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000f');
select pg_temp.check((select (j->>'trips')::int = 4 and (j->>'trip_value')::numeric = 290 and (j->>'commission_owed')::numeric = 29
  and (j->>'driver_earnings')::numeric = 261 and (j->>'paid_trips')::int = 2 and (j->>'unpaid_trips')::int = 2
  and (j->>'unpaid_value')::numeric = 130 from admin_finance_summary() j), 'all-time totals match the four completed trips');
select pg_temp.check((select (j->>'trips')::int = 3 and (j->>'trip_value')::numeric = 230 and (j->>'commission_owed')::numeric = 23
  and (j->'by_method'->'cash'->>'trips')::int = 1 and (j->'by_method'->'eft'->>'trip_value')::numeric = 80
  from admin_finance_summary(now() - interval '30 days', now()) j), 'the last 30 days leave out the 40-day-old trip; split by method');
select pg_temp.check(pg_temp.fails($$select admin_finance_summary(now(), now() - interval '1 day')$$), 'a period that ends before it starts is refused');
select pg_temp.check(pg_temp.fails($$select admin_finance_summary(now() - interval '2 years', now())$$), 'a period over 400 days is refused');

-- ---------- Trips ----------
select pg_temp.check((select (j->>'total')::int = 2 and j->'counts' = '{"all": 4, "paid": 2, "unpaid": 2}'::jsonb
  and j->'rows'->0->>'code' = 'FIN003' and j->'rows'->1->>'code' = 'FIN002' from admin_finance_trips() j),
  'unpaid tab, newest first, with counts');
select pg_temp.check((select (j->>'total')::int = 1 and j->'rows'->0->>'code' = 'FIN001' and (j->'rows'->0->>'commission')::numeric = 10
  and j->'rows'->0->>'rider_name' = 'Beata' and j->'rows'->0->>'driver_name' = 'Clara'
  from admin_finance_trips('paid', now() - interval '30 days', now()) j), 'paid tab in the period, first names, commission');
select pg_temp.check((select (j->>'total')::int = 2 from admin_finance_trips('all', null, null, 'cash') j), 'payment filter');
select pg_temp.check((select (j->>'total')::int = 2 from admin_finance_trips('all', null, null, null, 'Gerda') j), 'search by driver name');
select pg_temp.check((select (j->>'total')::int = 1 from admin_finance_trips('all', null, null, null, 'fin002') j), 'search by booking code');
select pg_temp.check((select (j->>'total')::int = 0 from admin_finance_trips('all', null, null, null, '%') j), 'a % in the search is not a wildcard');
select pg_temp.check(pg_temp.fails($$select admin_finance_trips('bogus')$$) and pg_temp.fails($$select admin_finance_trips('all', null, null, 'card')$$),
  'unknown tab or payment method is refused');
select pg_temp.check((select j::text !~ '(234 5678|876 5432|555 4444|Hidden|9001010012|Nangolo|Kapia)' from admin_finance_trips('all') j),
  'no phone numbers, addresses, ID numbers or surnames in the trip list');

-- ---------- Per driver ----------
select pg_temp.check((select (j->>'total')::int = 2 and j->'rows'->0->>'driver_name' = 'Clara Driver'
  and (j->'rows'->0->>'trips')::int = 2 and (j->'rows'->0->>'commission_owed')::numeric = 18 and (j->'rows'->0->>'unpaid_trips')::int = 1
  and (j->'rows'->1->>'commission_owed')::numeric = 11 from admin_driver_statements() j), 'per-driver totals, highest commission first');
select pg_temp.check((select (j->>'total')::int = 1 and (j->'rows'->0->>'trips')::int = 1
  from admin_driver_statements(now() - interval '30 days', now(), 'Gerda') j), 'per-driver period and search');

-- ---------- Export ----------
select pg_temp.check(pg_temp.fails($$select admin_finance_export(null, now())$$), 'an export needs a period');
select pg_temp.check((select jsonb_array_length(j) = 3 and j->0->>'code' = 'FIN001' and j::text !~ '(234 5678|876 5432|555 4444|Hidden)'
  from admin_finance_export(now() - interval '30 days', now()) j), 'the export holds the period''s trips, oldest first, no phone numbers');
reset role;
select pg_temp.check((select count(*) = 1 from admin_audit_log where action = 'finance.export' and admin_role = 'finance'
  and (changes->>'rows')::int = 3), 'the export is in the audit log');
set role authenticated;

-- ---------- Mark paid ----------
select pg_temp.as_user('00000000-0000-0000-0000-000000000001');
select pg_temp.check(pg_temp.fails($$select admin_mark_paid('00000000-0000-0000-0000-0000000000f2', 'Driver confirmed by phone')$$), 'operations cannot mark paid');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000f');
select pg_temp.check(pg_temp.fails($$select admin_mark_paid('00000000-0000-0000-0000-0000000000f2', 'paid')$$), 'marking paid needs a note of 10+ characters');
select pg_temp.check((select j->>'paid' = 'true' from admin_mark_paid('00000000-0000-0000-0000-0000000000f2', '  Driver confirmed EFT by phone  ') j),
  'finance marks a trip paid with a note');
select pg_temp.check(pg_temp.fails($$select admin_mark_paid('00000000-0000-0000-0000-0000000000f2', 'Driver confirmed by phone')$$), 'not twice');
select pg_temp.check(pg_temp.fails($$select admin_mark_paid('00000000-0000-0000-0000-0000000000f5', 'Driver confirmed by phone')$$), 'not a trip under way');
select pg_temp.check((select (j->>'unpaid_trips')::int = 1 from admin_finance_summary() j), 'the summary follows');
reset role;
select pg_temp.check((select count(*) = 1 from admin_audit_log where action = 'ride.mark_paid' and admin_role = 'finance'
  and reason = 'Driver confirmed EFT by phone' and target_id = '00000000-0000-0000-0000-0000000000f2'), 'marking paid is logged with the note');
set role authenticated;

-- ---------- Closed reads ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.check((select count(*) from ratings) = 0 and (select count(*) from fare_quotes) = 0 and (select count(*) from fare_change_requests) = 0
  and (select count(*) from negotiation_events) = 0 and (select count(*) from driver_reviews) = 0,
  'the owner reads no ratings, quotes, fare changes, negotiation history or driver reviews directly');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b', 'aal1');
select pg_temp.check((select count(*) from ratings) = 1 and (select count(*) from negotiation_events) = 1, 'a rider reads her rating and her ride''s history');
select pg_temp.check((select count(*) from fare_change_requests) = 1, 'a rider reads a fare change on her ride');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d', 'aal1');
select pg_temp.check((select count(*) from fare_quotes) = 1, 'a rider reads her own quote');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c', 'aal1');
select pg_temp.check((select count(*) from ratings) = 1 and (select count(*) from driver_reviews) = 1 and (select count(*) from fare_change_requests) = 1,
  'a driver reads her rating, her review and her fare change');
select pg_temp.as_user('00000000-0000-0000-0000-000000000006', 'aal1');
select pg_temp.check((select count(*) from driver_reviews) = 0 and (select count(*) from ratings) = 0, 'another driver reads none of them');
-- The admin pages still get them through the functions.
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.check((select jsonb_array_length(j->'ratings') = 1 and jsonb_array_length(j->'timeline') = 1
  from admin_ride_detail('00000000-0000-0000-0000-0000000000f1') j), 'the ride page still shows ratings and history');

reset role;
\o
select 'ALL FINANCE CHECKS PASSED' as result;
