-- Tests for 009_fare_floor.sql (no price below N$15). Run on a database with schema.sql and all
-- migrations loaded (see README). Each line marked EXPECT ERROR should print an error.
\set ON_ERROR_STOP 0

\echo 'EXPECT ERROR: admin cannot set the short-trip minimum below N$15'
update pricing_config set min_fare = 10 where id = 1;

\echo 'Cheapest possible settings, longest discount: minimum and recommended are still N$15'
begin;
alter table pricing_config drop constraint pricing_config_min_fare_check;
update pricing_config set base_fare = 0, per_km = 0, per_min = 0, min_fare = 15, min_base = 0, min_per_km = 0,
  min_per_min = 0, round_to = 1, min_multiplier = 0.5, low_demand_multiplier = 0.5 where id = 1;
select (q->>'minimum')::numeric as minimum, (q->>'recommended')::numeric as recommended
from (select price_quote(0.5, 1, '2026-12-08 09:00+00', 0, 10) q) s;
rollback;

-- The checks below hit the table constraints directly, with triggers and foreign keys switched off,
-- so they prove the floor holds even if a function or the app skipped its own check.
\echo 'Direct writes below N$15: every line should say rejected'
begin;
set local session_replication_role = replica;
do $$
declare rid uuid := gen_random_uuid(); x uuid := gen_random_uuid();
begin
  insert into rides (id, rider_id, pickup_text, dropoff_text, payment_method, passengers, offered_fare)
    values (rid, x, 'A', 'B', 'cash', '[{"name":"B","type":"woman"}]', 20);
  begin insert into rides (rider_id, pickup_text, dropoff_text, payment_method, passengers, offered_fare)
    values (x, 'A', 'B', 'cash', '[{"name":"B","type":"woman"}]', 14); raise notice 'FAIL: rider offer N$14 accepted';
  exception when check_violation then raise notice 'rider offer N$14 rejected'; end;
  begin update rides set fare = 10 where id = rid; raise notice 'FAIL: agreed fare N$10 accepted';
  exception when check_violation then raise notice 'agreed fare N$10 rejected'; end;
  begin update rides set minimum_fare = 5 where id = rid; raise notice 'FAIL: trip minimum N$5 accepted';
  exception when check_violation then raise notice 'trip minimum N$5 rejected'; end;
  begin insert into ride_offers (ride_id, driver_id, amount) values (rid, x, 10); raise notice 'FAIL: driver offer N$10 accepted';
  exception when check_violation then raise notice 'driver offer N$10 rejected'; end;
  begin insert into fare_change_requests (ride_id, proposed_by, amount, reason) values (rid, x, 5, 'test'); raise notice 'FAIL: fare change N$5 accepted';
  exception when check_violation then raise notice 'fare change N$5 rejected'; end;
  begin insert into drivers (id, car_make, car_colour, plate, permit_number, permit_expiry, prdp_expiry, roadworthy_expiry, insurance_expiry, police_clearance_date, min_fare)
    values (x, 'a', 'b', 'c', 'd', now(), now(), now(), now(), now(), 10); raise notice 'FAIL: driver own minimum N$10 accepted';
  exception when check_violation then raise notice 'driver own minimum N$10 rejected'; end;
  -- Exactly N$15 is allowed.
  update rides set fare = 15, minimum_fare = 15, offered_fare = 15 where id = rid;
  insert into ride_offers (ride_id, driver_id, amount) values (rid, x, 15);
  raise notice 'N$15 accepted everywhere';
end $$;
rollback;
