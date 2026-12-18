-- Tests for 022_admin_analytics.sql: who may open analytics, money only for Finance (and Owner), incidents only
-- with safety.view (Owner, Operations, Safety), totals only (no names, phones or ride IDs), small places and routes merged into "Other",
-- period checks, every number against a hand-counted set of trips, and the audited CSV export.
-- Run on a fresh database with schema.sql and ALL migrations (see privacy-test.sql for the commands), then:
--   psql -d p -v ON_ERROR_STOP=1 -f supabase/tests/admin-analytics-test.sql
-- The last line is "ALL ANALYTICS CHECKS PASSED" when everything holds.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
\o /dev/null

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'ANALYTICS CHECK FAILED: %', what; end if;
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
-- The test week: Monday 5 Jan 2026 to Monday 12 Jan 2026, Windhoek time.
create function pg_temp.t(local text) returns timestamptz language sql immutable as $$
  select (local::timestamp) at time zone 'Africa/Windhoek'
$$;
create function pg_temp.f() returns timestamptz language sql immutable as $$ select pg_temp.t('2026-01-05 00:00') $$;
create function pg_temp.e() returns timestamptz language sql immutable as $$ select pg_temp.t('2026-01-12 00:00') $$;

-- ---------- People ----------
-- A owner · O operations · Y safety · F finance · S support · B, D riders · C, G approved drivers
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
update profiles set created_at = pg_temp.t('2026-01-06 10:00') where id = '00000000-0000-0000-0000-00000000000b';
insert into drivers (id, car_make, car_colour, plate, permit_number, permit_expiry, prdp_expiry, roadworthy_expiry,
                     insurance_expiry, police_clearance_date, id_number, licence_expiry, status, is_online, created_at, approved_at)
values ('00000000-0000-0000-0000-00000000000c', 'Toyota Corolla', 'White', 'N 1 W', 'PPT-1', '2030-01-01', '2030-01-01', '2030-01-01',
        '2030-01-01', current_date, '90010100121', '2030-01-01', 'approved', false, pg_temp.t('2026-01-06 09:00'), pg_temp.t('2026-01-07 09:00')),
       ('00000000-0000-0000-0000-000000000006', 'Toyota Vitz', 'Red', 'N 2 W', 'PPT-2', '2030-01-01', '2030-01-01', '2030-01-01',
        '2030-01-01', current_date, '90010100122', '2030-01-01', 'approved', false, pg_temp.t('2025-11-01 09:00'), pg_temp.t('2025-11-02 09:00'));

-- Six trips requested in the test week, and one after it.
--  1 Beata  Klein Windhoek > CBD  Mon 08:10  completed by Clara, fare 50 = recommended 50, 2 offers (one countered)
--  2 Beata  Klein Windhoek > CBD  Mon 08:30  completed by Clara, fare 60 > recommended 50
--  3 Dina   Klein Windhoek > CBD  Tue 17:00  completed by Gerda, fare 40 < recommended 50, Dina raised her offer once
--  4 Dina   Katutura > Olympia    Tue 17:20  cancelled by Dina before any driver
--  5 Beata  Katutura > CBD        Wed 09:00  cancelled by Clara after she was chosen
--  6 Dina   Eros > CBD            Sat 23:00  booked ahead, still waiting
--  7 Beata  Klein Windhoek > CBD  20 Jan     completed, outside the period
insert into rides (id, rider_id, driver_id, pickup_area, pickup_text, dropoff_area, dropoff_text, payment_method, passengers,
                   status, cancelled_by, offered_fare, fare, recommended_fare, driver_earnings, offer_changes, scheduled_at,
                   created_at, accepted_at, started_at, completed_at)
values
 ('00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000c',
  'Klein Windhoek','12 Nelson Mandela Ave','CBD','Post Street Mall','cash','[{"name":"Beata","type":"woman"}]',
  'completed',null,50,50,50,45,0,null, pg_temp.t('2026-01-05 08:10'),pg_temp.t('2026-01-05 08:15'),pg_temp.t('2026-01-05 08:25'),pg_temp.t('2026-01-05 08:40')),
 ('00000000-0000-0000-0000-0000000000a2','00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000c',
  'Klein Windhoek','12 Nelson Mandela Ave','CBD','Post Street Mall','cash','[{"name":"Beata","type":"woman"}]',
  'completed',null,60,60,50,54,0,null, pg_temp.t('2026-01-05 08:30'),pg_temp.t('2026-01-05 08:33'),pg_temp.t('2026-01-05 08:40'),pg_temp.t('2026-01-05 08:55')),
 ('00000000-0000-0000-0000-0000000000a3','00000000-0000-0000-0000-00000000000d','00000000-0000-0000-0000-000000000006',
  'Klein Windhoek','3 Feld St','CBD','Wernhil','eft','[{"name":"Dina","type":"woman"}]',
  'completed',null,40,40,50,36,1,null, pg_temp.t('2026-01-06 17:00'),pg_temp.t('2026-01-06 17:10'),pg_temp.t('2026-01-06 17:20'),pg_temp.t('2026-01-06 17:35')),
 ('00000000-0000-0000-0000-0000000000a4','00000000-0000-0000-0000-00000000000d',null,
  'Katutura','Single Quarters','Olympia','Olympia Mall','cash','[{"name":"Dina","type":"woman"}]',
  'cancelled','rider',30,null,30,null,0,null, pg_temp.t('2026-01-06 17:20'),null,null,null),
 ('00000000-0000-0000-0000-0000000000a5','00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000c',
  'Katutura','Single Quarters','CBD','Post Street Mall','cash','[{"name":"Beata","type":"woman"}]',
  'cancelled','driver',35,null,35,null,0,null, pg_temp.t('2026-01-07 09:00'),pg_temp.t('2026-01-07 09:05'),null,null),
 ('00000000-0000-0000-0000-0000000000a6','00000000-0000-0000-0000-00000000000d',null,
  'Eros','8 Eros Rd','CBD','Post Street Mall','ewallet','[{"name":"Dina","type":"woman"}]',
  'requested',null,45,null,45,null,0,pg_temp.t('2026-01-12 07:00'), pg_temp.t('2026-01-10 23:00'),null,null,null),
 ('00000000-0000-0000-0000-0000000000a7','00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000c',
  'Klein Windhoek','12 Nelson Mandela Ave','CBD','Post Street Mall','cash','[{"name":"Beata","type":"woman"}]',
  'completed',null,50,50,50,45,0,null, pg_temp.t('2026-01-20 08:10'),pg_temp.t('2026-01-20 08:15'),pg_temp.t('2026-01-20 08:25'),pg_temp.t('2026-01-20 08:40'));
insert into ride_offers (ride_id, driver_id, amount, status, counter_count, created_at) values
 ('00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-00000000000c',50,'chosen',1,pg_temp.t('2026-01-05 08:12')),
 ('00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-000000000006',55,'declined',0,pg_temp.t('2026-01-05 08:13')),
 ('00000000-0000-0000-0000-0000000000a2','00000000-0000-0000-0000-00000000000c',60,'chosen',0,pg_temp.t('2026-01-05 08:31')),
 ('00000000-0000-0000-0000-0000000000a3','00000000-0000-0000-0000-000000000006',40,'chosen',0,pg_temp.t('2026-01-06 17:05')),
 ('00000000-0000-0000-0000-0000000000a5','00000000-0000-0000-0000-00000000000c',35,'chosen',0,pg_temp.t('2026-01-07 09:02'));
insert into ratings (ride_id, rater_id, ratee_id, stars, created_at) values
 ('00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000c',5,pg_temp.t('2026-01-05 09:00')),
 ('00000000-0000-0000-0000-0000000000a3','00000000-0000-0000-0000-00000000000d','00000000-0000-0000-0000-000000000006',2,pg_temp.t('2026-01-06 18:00')),
 ('00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-00000000000c','00000000-0000-0000-0000-00000000000b',4,pg_temp.t('2026-01-05 09:05'));
insert into incidents (ride_id, reporter_id, kind, description, created_at) values
 ('00000000-0000-0000-0000-0000000000a3','00000000-0000-0000-0000-00000000000d','sos',null,pg_temp.t('2026-01-06 17:25')),
 ('00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-00000000000b','report','Driver was late',pg_temp.t('2026-01-05 09:10'));
set session_replication_role = origin;

set role authenticated;
-- ---------- Who may open analytics ----------
do $$ declare u text; begin
  foreach u in array array['00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002',
                           '00000000-0000-0000-0000-00000000000f','00000000-0000-0000-0000-000000000005'] loop
    perform pg_temp.as_user(u);
    perform pg_temp.check(admin_analytics_demand(pg_temp.f(), pg_temp.e()) is not null
      and admin_analytics_service(pg_temp.f(), pg_temp.e()) is not null
      and admin_analytics_pricing(pg_temp.f(), pg_temp.e()) is not null
      and admin_analytics_people(pg_temp.f(), pg_temp.e()) is not null, 'every role opens every section: ' || u);
  end loop;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a', 'aal1');
select pg_temp.check(pg_temp.fails($$select admin_analytics_demand(pg_temp.f(), pg_temp.e())$$, 'Admins only'), 'owner without the authenticator code refused');
do $$ declare u text; s text; begin
  foreach u in array array['00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000000c'] loop
    perform pg_temp.as_user(u);
    foreach s in array array['demand', 'service', 'pricing', 'people'] loop
      perform pg_temp.check(pg_temp.fails(format('select admin_analytics_%s(pg_temp.f(), pg_temp.e())', s), 'Admins only'), s || ' refused for rider/driver ' || u);
    end loop;
    perform pg_temp.check(pg_temp.fails($q$select admin_analytics_export('demand', pg_temp.f(), pg_temp.e())$q$, 'Admins only'), 'export refused for ' || u);
  end loop;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.check(pg_temp.fails($$select admin_analytics_places(pg_temp.f(), pg_temp.e(), 'route')$$), 'internal places helper not callable');
select pg_temp.check(pg_temp.fails($$select admin_analytics_period(pg_temp.f(), pg_temp.e())$$), 'internal period helper not callable');
select pg_temp.check(pg_temp.fails($$select admin_analytics_minutes(array[1.0::float8])$$), 'internal minutes helper not callable');
reset role;
-- Nobody but signed-in users (and the database owner) may run them: no grant to everyone (public) or anon.
select pg_temp.check((select bool_and(p.proacl is not null) and not bool_or(exists (
    select 1 from aclexplode(p.proacl) a left join pg_roles r on r.oid = a.grantee
    where a.privilege_type = 'EXECUTE' and (a.grantee = 0 or r.rolname = 'anon')))
  from pg_proc p where p.proname like 'admin_analytics_%'), 'no execute for public or anon');
set role authenticated;

-- ---------- Period checks ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.check(pg_temp.fails($$select admin_analytics_demand(null, pg_temp.e())$$, 'Choose a period'), 'missing start refused');
select pg_temp.check(pg_temp.fails($$select admin_analytics_demand(pg_temp.e(), pg_temp.f())$$, 'before the start'), 'reversed period refused');
select pg_temp.check(pg_temp.fails($$select admin_analytics_demand(pg_temp.f(), pg_temp.f() + interval '401 days')$$, 'at most 400 days'), '401 days refused');
select pg_temp.check(admin_analytics_service(pg_temp.f(), pg_temp.f() + interval '400 days') is not null, '400 days allowed');
select pg_temp.check(pg_temp.fails($$select admin_analytics_people(now() + interval '1 day', now() + interval '2 days')$$, 'future'), 'a future period refused');

-- ---------- Demand ----------
create temp table d as select admin_analytics_demand(pg_temp.f(), pg_temp.e()) as j;
select pg_temp.check((select j->'totals' = '{"requests":6,"completed":3,"cancelled":2,"scheduled":1}'::jsonb from d), 'demand totals (trip 7 left out)');
select pg_temp.check((select j->'grid' @> '[{"day":1,"hour":8,"requests":2,"completed":2},{"day":2,"hour":17,"requests":2,"completed":1},{"day":6,"hour":23,"requests":1,"completed":0}]'::jsonb
  and jsonb_array_length(j->'grid') = 4 from d), 'weekday x hour grid in Windhoek time');
select pg_temp.check((select j->'pickup_areas' = '[{"name":"Klein Windhoek","requests":3,"completed":3,"other":false},{"name":"Other","requests":3,"completed":0,"other":true}]'::jsonb from d),
  'pickup areas with under 3 requests merged into Other');
select pg_temp.check((select j->'routes' = '[{"name":"Klein Windhoek → CBD","requests":3,"completed":3,"other":false},{"name":"Other","requests":3,"completed":0,"other":true}]'::jsonb from d),
  'routes with under 3 requests merged into Other');
select pg_temp.check((select j->'dropoff_areas'->0 = '{"name":"CBD","requests":5,"completed":3,"other":false}'::jsonb
  and j->'dropoff_areas'->1->>'name' = 'Other' from d), 'drop-off areas');

-- ---------- Service ----------
create temp table s as select admin_analytics_service(pg_temp.f(), pg_temp.e()) as j;
select pg_temp.check((select j->'funnel' = '{"requested":6,"got_offer":4,"driver_chosen":4,"completed":3,"still_open":1}'::jsonb from s), 'request funnel');
select pg_temp.check((select j->'cancellations' = '[{"by":"driver","stage":"before_pickup","trips":1},{"by":"rider","stage":"before_driver","trips":1}]'::jsonb from s),
  'cancellations by who and when');
select pg_temp.check((select j->'waits'->'to_first_offer' = '{"trips":4,"median":2.0,"p90":4.1}'::jsonb from s), 'time to first offer (booked-ahead trip left out)');
select pg_temp.check((select (j->'waits'->'to_driver_chosen'->>'median')::numeric = 5 and (j->'waits'->'to_driver_chosen'->>'trips')::int = 4 from s), 'time to driver chosen');
select pg_temp.check((select (j->'waits'->'pickup'->>'median')::numeric = 10 and (j->'waits'->'pickup'->>'trips')::int = 3 from s), 'pickup wait');
select pg_temp.check((select (j->'waits'->'trip'->>'median')::numeric = 15 from s), 'trip length');
select pg_temp.check((select j->>'unit' = 'day' and jsonb_array_length(j->'trend') = 7
  and j->'trend'->0 @> '{"requests":2,"completed":2}' and j->'trend'->5 @> '{"requests":1,"completed":0}' from s), 'daily trend, every day present');
select pg_temp.check((select admin_analytics_service(pg_temp.f(), pg_temp.f() + interval '90 days')->>'unit' = 'week'), 'long periods use weeks');

-- ---------- Pricing ----------
create temp table p as select admin_analytics_pricing(pg_temp.f(), pg_temp.e()) as j;
select pg_temp.check((select j->'vs_recommended' @> '{"trips":3,"below":1,"at":1,"above":1}' and (j->'vs_recommended'->>'median_fare')::numeric = 50 from p),
  'agreed fare against recommended');
select pg_temp.check((select j->'offers' = '{"requests":6,"offers":5,"per_request":{"0":2,"1":3,"2":1,"3":0,"4+":0},"with_counter":1,"counters":1,"rider_raised":1}'::jsonb from p),
  'offers, counter-offers and raised offers');
select pg_temp.check((select (j->>'money_allowed')::boolean and (j->'money'->>'trip_value')::numeric = 150 and (j->'money'->>'commission_owed')::numeric = 15
  and j->'money'->'by_area'->0->>'name' = 'Klein Windhoek' from p), 'owner sees trip value and commission owed');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000f');
select pg_temp.check((select (j->'money'->>'commission_owed')::numeric = 15 from (select admin_analytics_pricing(pg_temp.f(), pg_temp.e()) j) x), 'finance sees money');
do $$ declare u text; j jsonb; begin
  foreach u in array array['00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000005'] loop
    perform pg_temp.as_user(u);
    j := admin_analytics_pricing(pg_temp.f(), pg_temp.e());
    perform pg_temp.check(j->'money' = 'null'::jsonb and not (j->>'money_allowed')::boolean, 'no money returned without finance access: ' || u);
    j := admin_analytics_export('pricing', pg_temp.f(), pg_temp.e());
    perform pg_temp.check(j->'money' = 'null'::jsonb, 'no money in the download either: ' || u);
  end loop;
end $$;

-- ---------- People ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
create temp table pe as select admin_analytics_people(pg_temp.f(), pg_temp.e()) as j;
select pg_temp.check((select jsonb_array_length(j->'weekly') = 1 and j->'weekly'->0 @> '{"riders":1,"drivers":1,"approved":1}' from pe), 'sign-ups per week');
select pg_temp.check((select j->'drivers' @> '{"active":2,"approved_now":2}' and (j->'drivers'->>'trips_per_active')::numeric = 1.5 from pe), 'active drivers');
select pg_temp.check((select j->'riders' = '{"requested":2,"rode":2,"repeat":1}'::jsonb from pe), 'riders and repeat riders');
select pg_temp.check((select j->'ratings'->'drivers' @> '{"count":2,"low":1}' and (j->'ratings'->'drivers'->>'average')::numeric = 3.5
  and j->'ratings'->'riders' @> '{"count":1,"low":0}' from pe), 'ratings for drivers and riders');
select pg_temp.check((select (j->>'safety_allowed')::boolean and j->'safety' @> '{"sos":1,"reports":1,"completed_trips":3}'
  and (j->'safety'->>'per_1000_trips')::numeric = 666.7 from pe), 'owner sees incidents per 1,000 trips');
-- Operations also has safety.view (it works the Safety page), so it sees incidents too.
do $$ declare u text; begin
  foreach u in array array['00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000001'] loop
    perform pg_temp.as_user(u);
    perform pg_temp.check((select j->'safety' @> '{"sos":1}' from (select admin_analytics_people(pg_temp.f(), pg_temp.e()) j) x), 'sees incidents: ' || u);
  end loop;
end $$;
do $$ declare u text; j jsonb; begin
  foreach u in array array['00000000-0000-0000-0000-00000000000f','00000000-0000-0000-0000-000000000005'] loop
    perform pg_temp.as_user(u);
    j := admin_analytics_people(pg_temp.f(), pg_temp.e());
    perform pg_temp.check(j->'safety' = 'null'::jsonb and not (j->>'safety_allowed')::boolean, 'no incidents returned without safety access: ' || u);
  end loop;
end $$;

-- ---------- Totals only ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.check((select x !~* '(beata|dina|clara|gerda|\+264|nelson mandela|single quarters|feld st|0000000000a[0-9]|00000000000[bcd6])'
  from (select admin_analytics_demand(pg_temp.f(), pg_temp.e())::text || admin_analytics_service(pg_temp.f(), pg_temp.e())::text
        || admin_analytics_pricing(pg_temp.f(), pg_temp.e())::text || admin_analytics_people(pg_temp.f(), pg_temp.e())::text as x) t),
  'no names, phones, street addresses or IDs in any section');

-- ---------- Download ----------
select pg_temp.check(pg_temp.fails($$select admin_analytics_export('riders', pg_temp.f(), pg_temp.e())$$, 'Unknown report'), 'unknown report refused');
select pg_temp.check(pg_temp.fails($$select admin_analytics_export('demand', pg_temp.f(), pg_temp.f() + interval '401 days')$$, 'at most 400 days'), 'export checks the period');
select pg_temp.as_user('00000000-0000-0000-0000-000000000005');
select pg_temp.check((select admin_analytics_export('demand', pg_temp.f(), pg_temp.e())->'totals'->>'requests' = '6'), 'support downloads demand');
select pg_temp.check(pg_temp.fails($$select 1 from admin_audit_log limit 1$$) or (select count(*) = 0 from admin_audit_log), 'support reads no audit rows directly');
reset role;
-- 3 pricing downloads above plus this one.
select pg_temp.check((select count(*) = 4 from admin_audit_log where action = 'analytics.export'), 'every download is in the audit log');
select pg_temp.check((select count(*) = 1 from admin_audit_log where action = 'analytics.export' and target_type = 'analytics' and target_id = 'demand'
  and admin_id = '00000000-0000-0000-0000-000000000005' and admin_role = 'support' and changes->>'report' = 'demand'), 'the download row says who, which report and the dates');

\o
select 'ALL ANALYTICS CHECKS PASSED' as result;
