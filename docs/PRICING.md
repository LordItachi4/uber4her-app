# Pricing and negotiation engine

How fares are worked out, how riders and drivers negotiate, where the settings live, and how to
plug it in. Prices are never hardcoded in the app: they come from one database row that admins
edit in the app (**Admin > Pricing**). A change applies to the next price check, with no new app
release.

## 1. Parts

| Part | File | What it does |
|---|---|---|
| Settings | `pricing_config` table (migration `004`) | One row of prices and rules. Every change is versioned and copied to `pricing_config_history`. |
| Formula (server) | `price_quote()` and `quote_trip()` in `004_pricing_engine.sql` | The final authority. Prices a trip and stores the quote for 15 minutes. |
| Formula (app) | `src/pricing/engine.ts` | Same formula in TypeScript, for the admin preview, the web demo and tests. |
| Negotiation rules | `src/pricing/negotiation.ts` + SQL functions | Minimums, maximums, counter limits, driver minimums, clear messages. |
| Audit trail | `negotiation_events` table | Every request, offer, counter, decline, acceptance and fare change. Insert-only. |
| App hooks | `src/pricing/useQuote.ts` | `useQuote(from, to)` asks the server for a price; `usePricingConfig()` keeps settings live. |
| Screens | `src/app/rider/*`, `src/app/driver/index.tsx`, `src/components/PricingAdmin.tsx` | Rider, driver and admin interfaces. |

The app checks rules first so people get instant feedback, and the database checks them again,
so a modified app cannot get around them.

## 2. Pricing formula

```
distance_km  = straight-line distance × road_factor (1.3)
duration_min = distance_km ÷ avg_speed_kmh (32) × 60 × traffic factor (1, 1.25 or 1.5)

base_price   = base_fare + distance_km × per_km + duration_min × per_min
multiplier   = product of the adjustments that apply, then capped to [min_multiplier, max_multiplier]
minimum      = round_up( max(15, min_fare, min_base + distance_km × min_per_km + duration_min × min_per_min) )
recommended  = max(minimum, round_up(base_price × multiplier))
max_offer    = round_up(recommended × max_offer_multiplier)     (highest a rider may offer)
max_counter  = round_up(recommended × max_counter_multiplier)   (highest a driver may counter)
driver gets  = agreed fare × (1 − commission_pct ÷ 100)
```

`round_up` rounds up to the next `round_to` (N$5).

**Adjustments** (each is a setting):

| Adjustment | When | Default |
|---|---|---|
| Peak hours | Weekdays 06:30–08:30 and 16:30–18:30, Windhoek time | ×1.2 |
| Night | 22:00–05:00 | ×1.15 |
| Weekend | Saturday and Sunday | ×1.05 |
| | *Only the highest of peak, night and weekend applies.* | |
| High demand | More open requests than online drivers: +`demand_step` per extra request per driver | up to ×1.3 |
| Low demand | Fewer than 0.3 requests per driver, with enough drivers online | ×0.95 |
| Few drivers | Fewer than 3 approved drivers online | ×1.1 |
| Traffic | Set by an admin (Normal / Moderate / Heavy) | trip time ×1.25 or ×1.5 |
| Caps | Total multiplier is kept between | 0.9 and 1.5 |

**Fare floor: no price is ever below N$15.** This is fixed in code (`PLATFORM_MIN_FARE` in
`engine.ts`) and in the database (`009_fare_floor.sql`), not an admin setting. Admins can set
`min_fare` to N$15 or more, never less. The floor is applied after every adjustment, so no
discount, low-demand rate, promotion or fare change can take a rider offer, driver offer,
counteroffer, agreed fare or driver minimum below N$15. The database rejects any such value
directly, even if an app or function skipped its own check.

The minimum fare is based on distance and time only. Demand discounts never push it down, and
surges never push it up. Riders see the minimum as "Lowest offer"; the cost-floor numbers behind
it are never shown.

There is no free live traffic feed for Windhoek, so traffic is a switch on the admin Pricing tab.

## 3. Negotiation rules

* The rider gets a quote (recommended fare, lowest offer, distance, time, adjustments).
* She offers any amount from the **minimum** to **max_offer**. Below the minimum she sees:
  *"Your offer is too low. The lowest offer for this trip is N$55. This minimum keeps trips fair and safe for drivers."*
* While waiting she can raise or lower her offer up to `max_offer_changes` times (default 5).
* Each nearby driver can **accept** her price, **counter** (from her floor up to `max_counter`,
  up to `max_counters_per_driver` times, default 3) or **pass**.
* A driver's floor is the higher of the trip minimum and **her own minimum fare** (set on her screen).
  If the rider's price is below it, Accept is replaced by a message. She is never forced to take it.
* The rider sees all offers, cheapest first, with ratings. She **accepts** one or **declines** a counter
  (the driver may counter again within her limit).
* When she accepts, the fare is **locked** with the commission and the driver's earnings.
  A rider's offer is never changed by anyone else.
* The locked fare changes only if one side proposes a new fare with a reason and the other accepts
  (`propose_fare_change` / `respond_fare_change`). It can never go below the trip minimum or N$15.
* Every step is written to `negotiation_events` (shown as "Price history" on the ride screens).

## 4. Database (migration `supabase/migrations/004_pricing_engine.sql`)

* `pricing_config` (one row, id 1): every setting in the table above plus negotiation limits, `version`, `updated_by`.
  Readable by signed-in users; editable by admins only. A trigger bumps `version` and writes `pricing_config_history`.
* `fare_quotes`: each price check (points, distance, time, multiplier, adjustments, recommended, minimum,
  max_offer, max_counter, config_version, expires_at). Riders see only their own.
* `rides` gets `quote_id, recommended_fare, minimum_fare, max_offer, max_counter, distance_km, duration_min,
  price_multiplier, commission_pct, driver_earnings, offer_changes`. A booking must use a fresh quote of her own
  for the same points; prices are copied from the quote, never from the app.
* `drivers.min_fare`: driver's own minimum (optional).
* `ride_offers` gets status `rejected` (driver passed) and `counter_count`.
* `negotiation_events`: audit trail, insert-only through `log_event()`.
* `fare_change_requests`: proposals to change a locked fare.

## 5. API endpoints

All are Supabase RPCs: `POST {SUPABASE_URL}/rest/v1/rpc/<name>` with the user's login token,
or `supabase.rpc('<name>', {...})` in the app. Errors come back as readable messages.

| Endpoint | Who | Arguments | Returns |
|---|---|---|---|
| `quote_trip` | rider | `pickup_lat, pickup_lng, dropoff_lat, dropoff_lng` | the stored quote |
| insert into `rides` | rider | ride row with `quote_id` and `offered_fare` | the ride |
| `change_offer` | rider | `ride, amount` | the ride |
| `make_offer` | driver | `ride, amount` (same as rider's price = accept; other = counter) | her offer |
| `pass_ride` | driver | `ride` | her offer, status `rejected` |
| `withdraw_offer` | driver | `offer` | the offer |
| `decline_offer` | rider | `offer` | the offer |
| `choose_offer` | rider | `offer` | the ride, fare locked |
| `propose_fare_change` | either | `ride, amount, reason` | the request |
| `respond_fare_change` | the other | `request, accept` | the request |
| update `pricing_config` | admin | any settings | new version |

Example:

```ts
const { data: quote } = await supabase.rpc('quote_trip', {
  pickup_lat: -22.52, pickup_lng: 17.06, dropoff_lat: -22.59, dropoff_lng: 17.09,
});
// quote.recommended 155, quote.minimum 95, quote.max_offer 465, quote.adjustments [{reason:'Few drivers available', multiplier:1.1}]
await supabase.from('rides').insert({ ...rideDetails, quote_id: quote.id, offered_fare: 140 });
```

## 6. Test scenarios (default settings)

Run `npm test` (app formula and rules, 20 tests) and `supabase/tests/pricing-engine-test.sql`
(the same scenarios against the database; both give the same numbers). `supabase/tests/fare-floor-test.sql`
checks the N$15 floor in the database.
"Normal" is a weekday at 11:00 with 2 requests and 5 drivers.

| # | Scenario | Recommended | Minimum | Passenger offer | Driver counter | Final fare |
|---|---|---|---|---|---|---|
| 1 | 2 km, 4 min, normal | N$45 | N$40 | N$45 | – | N$45 |
| 2 | 5 km, 9 min, normal | N$75 | N$50 | N$70 | – | N$70 (driver accepts) |
| 3 | 10 km, 19 min, normal | N$130 | N$85 | N$120 | N$130 | N$130 |
| 4 | 20 km, 38 min, normal | N$240 | N$160 | N$240 | – | N$240 |
| 5 | 3 km, weekday 07:30, 8 requests / 4 drivers (×1.32) | N$70 | N$40 | N$70 | – | N$70 |
| 6 | 25 km, low demand (×0.95) | N$280 | N$195 | N$270 | – | N$270 |
| 7 | Offer below minimum (trip: rec. N$75, min N$55) | N$75 | N$55 | N$35 or N$50 → **rejected** | – | – |
| 8 | Driver counters (same trip) | N$75 | N$55 | N$60 | N$70 (allowed); N$50 or N$500 refused | – |
| 9 | Rider accepts the counter | N$75 | N$55 | N$60 | N$70 | **N$70**, driver gets N$63 |
| 10 | Several drivers: N$75 (4.9★), N$70 (4.6★), N$70 (4.8★) | N$75 | N$55 | N$60 | as listed | Shown N$70 (4.8★), N$70 (4.6★), N$75; rider picks |

Also tested: the multiplier cap, recommended never below minimum, night across midnight, weekend,
traffic, the 10.88 km Katutura → Maerua Mall trip (N$155 / N$95 with few drivers online), admin
setting changes, driver minimums, counter and change limits, fare lock, fare change by agreement,
audit trail, and settings validation.

## 7. Integration

1. In Supabase SQL Editor run, in order: `schema.sql`, `002_ratings_payments.sql`, `003_minimum_offer.sql`,
   `004_pricing_engine.sql`, then `005` to `009` (`009_fare_floor.sql` adds the N$15 floor).
   Or paste `supabase/setup-all.sql` once into a new project.
2. Sign in as an admin, open **Pricing**, set your prices, and press **Save prices**.
3. Build the app as usual. Riders now get live prices from `quote_trip`; drivers see trip distance,
   time, recommended fare and their earnings; everyone sees the price history.
4. To change prices later, use the Pricing tab. Nothing else needs to change.
5. To use the engine from another service, call the RPCs above, or import `src/pricing/engine.ts`
   (no dependencies) for previews.

Changing the formula itself (not just numbers) means editing both `price_quote()` in SQL and
`calculateFare()` in `engine.ts`, then running both test files.
