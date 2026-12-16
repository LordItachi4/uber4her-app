# Database design

_Audit date: 16 December 2026. Source: `supabase/schema.sql` + migrations 002–008, and the
live project's table list. Live has the same 13 public tables, RLS enabled on all._

**Read migrations in order.** Several functions in `schema.sql` are replaced later
(`make_offer`, `change_offer`, `choose_offer`, `guard_profile_update`, `driver_is_eligible`).

## Tables

| Table | Purpose | Key columns | Who can read (RLS) | Who can write |
|---|---|---|---|---|
| `profiles` | One per auth user | `id`→auth.users, `full_name`, `phone`, `role` (rider/driver/admin), `blocked`, `rating_avg/count` | Self, admin, the other party on any shared ride (forever), eligible drivers for riders with an open request, riders for drivers who offered | Self (name/phone only; role, blocked, ratings guarded), admin |
| `drivers` | Driver application and live state | `id`→profiles, car, `plate` (unique), permit/PrDP/roadworthy/insurance/licence expiry, police clearance date, `id_number` (unique, 11 digits), `status`, `is_online`, `lat/lng/location_at`, `selfie_path`, `min_fare`, `approved_by` | Self, admin, riders who had a ride with her (**any status, forever**), riders with a pending offer from her — **all columns** | Self (guarded), admin |
| `rides` | A booking | rider, driver, pickup/dropoff text + lat/lng + area, `passengers` jsonb, trusted contact, notes, `status`, `offered_fare`, `fare` (agreed, locked), quote fields, commission, `driver_earnings`, `paid`, `offer_changes`, `scheduled_at` (unused) | Rider (own), driver (own) and **every eligible driver for all `requested` rides**, admin | Rider inserts directly (policy + triggers); all changes through functions |
| `ride_offers` | Driver's price for a ride | ride, driver, `amount`, `status`, `counter_count`; unique (ride, driver) | Rider of that ride, the driver, admin | Functions only |
| `fare_quotes` | Server price for two points, 15 min | pins, km, minutes, multiplier, recommended, minimum, max offer/counter, `expires_at` | Rider (own), admin | `quote_trip()` only |
| `pricing_config` | Single row of prices and rules | base, per km, per min, min fare, multipliers, caps, commission, limits | Any signed-in user | Admin; versioned by trigger |
| `pricing_config_history` | Every pricing change | version, settings jsonb, who, when | Admin | Trigger |
| `negotiation_events` | Audit of each price step | ride, actor, role, action, amount, details | Parties, admin | `log_event()` (not callable by users) |
| `fare_change_requests` | Change of an agreed fare | ride, proposer, amount, reason, status | Parties, admin | Functions |
| `ratings` | 1–5 stars per trip per person | ride, rater, ratee, stars, comment; unique (ride, rater) | Rater, ratee, admin | `rate_ride()` |
| `incidents` | SOS and reports | ride (nullable), reporter, kind, description, lat/lng, resolved | Reporter, admin | Insert: anyone for themselves; update: admin |
| `driver_reviews` | History of driver status | driver, status, note, reviewer | Driver, admin | Trigger |
| `push_tokens` | Expo push tokens | token (PK), user | Owner | Owner |

Storage: bucket `driver-selfies` (private, 5 MB, jpeg/png/webp). Path `<driver id>/…`. Readable by
the driver, admins, and riders she drove or is offering to, through signed links.

## Relationships

```
auth.users 1─1 profiles 1─0..1 drivers
profiles 1─* rides (rider_id)          drivers 1─* rides (driver_id)
rides 1─* ride_offers *─1 drivers      rides *─0..1 fare_quotes
rides 1─* negotiation_events / fare_change_requests / ratings / incidents
drivers 1─* driver_reviews             profiles 1─* push_tokens
```

Deletes cascade from `auth.users` through profiles to rides, ratings and offers. Deleting a user
therefore deletes ride history that other people (drivers, admins) may need. Decide a retention
rule before launch (soft delete or anonymise instead).

## Rules enforced in the database (verified by tests)

- Passengers: 1–4, at least one `woman`, every passenger named, types limited.
- Role cannot be self-changed; admin only by SQL.
- Driver cannot approve herself; approval needs valid documents, licence, ID-based age ≥ 21,
  police clearance < 6 months and a selfie; changing documents, plate, ID number, licence or selfie
  sends her back to review. Expired documents block going online and making offers.
- Booking needs a fresh, own quote with the same pins; offer between quote minimum and max.
- Offers / counters within limits; agreed fare locked unless both agree.
- Ratings once per trip; averages only changed by trigger.
- Payment confirmed once, by the driver or admin.

## Gaps in the design

| Gap | Effect | Fix direction |
|---|---|---|
| Sensitive driver fields in the same row as public ones | Riders can read ID number, permit number, live location (S-01, S-02) | Move to `driver_private` (driver + admin), expose safe fields through a view or function |
| Open requests readable in full by all eligible drivers | Trusted contact phone, passenger names, exact pins, notes (S-03) | `open_requests` view with area-level data; full ride only for the chosen driver |
| Rider inserts `rides` directly | Server-owned columns (`paid`, `offer_changes`, …) settable (S-04) | Book through an RPC, or a trigger that resets every server-owned column |
| `fare_quotes` reusable, never cleaned | One quote → many rides; table grows | Mark used on booking; scheduled cleanup |
| No `scheduled_at` logic | Scheduled rides broadcast immediately | Phase 7 |
| No location history table | Good for privacy now; nothing to replay after an incident either | Decide: short-retention trip trail (e.g. 30–90 days), visible to admin only |
| No retention or deletion policy | Pins, phones, ID numbers kept forever | Retention job + privacy policy |
| `003` functions still present | Confusion, dead code | Drop in a cleanup migration |
| N$15 floor | PR 1 (`009_fare_floor.sql`) adds CHECK constraints; not merged or applied | Merge, then apply |
| No `updated_at` on most tables, no soft delete | Harder auditing | Add when touched |

## Functions callable by signed-in users

`quote_trip`, `make_offer`, `pass_ride`, `withdraw_offer`, `change_offer`, `decline_offer`,
`choose_offer`, `advance_ride`, `cancel_ride`, `propose_fare_change`, `respond_fare_change`,
`rate_ride`, `confirm_payment`, `admin_mark_paid` (checks admin), plus helpers `is_admin`,
`is_privileged`, `driver_is_eligible`, `can_see_driver`, `market_now`, `price_quote`.
Not callable: `push`, `log_event`, all trigger functions. Signed-out (anon) users can call none.
