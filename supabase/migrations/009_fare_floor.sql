-- ============================================================================================
-- Hard fare floor: no trip price may ever be below N$15.
-- Same value as PLATFORM_MIN_FARE in src/pricing/engine.ts. Run AFTER schema.sql and 002-008.
--
-- * Admins can no longer set the short-trip minimum (pricing_config.min_fare) below N$15, so every
--   quote's minimum, and therefore its recommended fare, is at least N$15.
-- * Every price column that a person can set (rider offer, driver offer or counter, agreed fare,
--   fare change) is also checked directly, so no discount, promotion, adjustment or older ride
--   without a quote can get under the floor. NOT VALID: checks new and changed rows only, so
--   any older rows are left as they are.
-- ============================================================================================

update public.pricing_config set min_fare = 15 where min_fare < 15;
alter table public.pricing_config drop constraint if exists pricing_config_min_fare_check;
alter table public.pricing_config add constraint pricing_config_min_fare_check check (min_fare >= 15);

alter table public.rides add constraint rides_offered_fare_floor check (offered_fare >= 15) not valid;
alter table public.rides add constraint rides_fare_floor check (fare is null or fare >= 15) not valid;
alter table public.rides add constraint rides_minimum_fare_floor check (minimum_fare is null or minimum_fare >= 15) not valid;
alter table public.ride_offers add constraint ride_offers_amount_floor check (amount >= 15) not valid;
alter table public.fare_change_requests add constraint fare_change_amount_floor check (amount >= 15) not valid;
alter table public.drivers add constraint drivers_min_fare_floor check (min_fare is null or min_fare >= 15) not valid;
