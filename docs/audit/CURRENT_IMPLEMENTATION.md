# Current implementation

_Audit date: 16 December 2026. Based on reading the code on `main` (commit 41740d9), running the
tests, and read-only checks of the live Supabase project. "Works" means verified by a test or a
probe in this audit; "Present" means the code exists but was not exercised end to end here._

## How this was checked

| Check | Result |
|---|---|
| `npm ci` | OK (Node 22) |
| `npx tsc --noEmit` (type check) | **Passes**, no errors |
| `npm test` (pricing engine + negotiation, `tests/pricing.test.mjs`) | **19 / 19 pass** |
| SQL rule tests (`supabase/tests/*.sql`) on local PostgreSQL 16 with the repo's Supabase shim | `rules-test`, `pricing-engine-test`, `selfie-test`, `driver-checks-test`: every `EXPECT ERROR` errored and nothing else did |
| `npx expo lint` | **Not set up**: no ESLint config in the repo; the command tries to download one |
| `npm audit --omit=dev` | 3 moderate (minimatch via `@expo/fingerprint`, build tooling only) |
| Live Supabase (read-only) | Migrations 001–008 applied (plus `007b`), **009 not applied**. 13 tables, RLS on all. No Edge Functions. Security advisor: 20 warnings for callable SECURITY DEFINER functions (expected by design), `pg_net` in public schema, leaked-password protection off |
| Live pricing settings | Version 2: base N$8, N$4/km, N$1/min, minimum fare N$18, round to N$1, commission 10% (differ from the repo defaults of N$20 / N$8 / N$1.50 / N$40) |
| Security probes on a local copy of the full schema | See SECURITY_AUDIT.md; 6 issues confirmed by actually running the queries |
| Not verifiable here | Running on a phone, push delivery, EAS builds (Expo's servers are blocked from this environment), email confirmation setting, backups |

## Repository layout (uber4her-app)

```
src/app/            Expo Router screens: index (role redirect), sign-in, rider/, rider/ride/[id], driver/, admin/
src/components/     UI kit, LiveMap (WebView + Leaflet on phones, Leaflet on web), PlacePicker,
                    Negotiation, FareBreakdown, PricingAdmin, Stars, DriverPhoto
src/lib/            supabase client, auth context, config, safety (share trip, SOS), location,
                    places (Photon search), push, selfie upload, driverChecks, demo backend, types
src/pricing/        engine.ts (fare formula), negotiation.ts (offer rules), useQuote.ts
supabase/           schema.sql + migrations 002–008, setup-all.sql (generated), tests/
scripts/            build-preview, build-setup-sql, ci-prepare-build
tests/              pricing.test.mjs
.github/workflows/  android-build.yml (EAS build on push to main)
docs/               PRICING.md, ANDROID-SETUP.md (+ this audit)
```

There is **one app** with three roles chosen by `profiles.role`. There is no separate admin
web dashboard and no Node.js server.

## Feature status

Legend: ✅ works (verified) · 🟢 present, not exercised end to end · 🟡 partial · 🔴 broken · ⚪ missing

### Passenger

| Feature | Status | Notes |
|---|---|---|
| Registration / login | 🟢 | Email + password (Supabase Auth). Role chosen at sign-up (rider or driver). "I am a woman" checkbox. |
| Password recovery | ⚪ | No reset screen or deep link. |
| Account verification | 🟡 | Depends on the Supabase "Confirm email" setting (not visible here). No phone verification. |
| Profile | 🟡 | Name and phone set at sign-up; no edit screen found. |
| Pickup / destination | 🟢 | Photon (OpenStreetMap) search inside a Windhoek box, built-in landmark list, tap on map, GPS. |
| Maps | 🟢 | OpenStreetMap tiles via Leaflet. **Not Google Maps.** |
| Fare estimate | ✅ | Server `quote_trip()`: straight-line distance × road factor 1.3, assumed 32 km/h, time / demand / supply multipliers. Not a road route. |
| Fare negotiation | ✅ | Offer between quote minimum and max; up to N offer changes; accept / decline counters. |
| Ride request | ✅ | Requires a fresh quote; server overwrites all price fields from the quote. |
| Driver matching | 🟡 | Broadcast: every eligible online driver sees every open request and can offer. No distance filter or ranking. |
| Live tracking | 🟢 | Realtime updates of the driver's row while her app is open. |
| Scheduled rides | 🔴 | "Later" text is appended to `notes`; the ride is published at once. `scheduled_at` column is never set. |
| Payments | 🟡 | Method recorded (cash / EFT / e-wallet). No processing. |
| Ride history | 🟡 | Last 10 rides on the booking screen. |
| Ratings / reviews | ✅ | Both ways, once per trip, averages maintained by trigger. |
| Share trip | 🟢 | SMS or share sheet with booking code, route, driver, car and plate. |
| SOS | 🔴 | Logs an incident and pushes to admins, but **always** says "Your support team has been alerted" even if the insert failed, and the WhatsApp support number is a placeholder (`264810000000`). |

### Driver

| Feature | Status | Notes |
|---|---|---|
| Registration | ✅ | Application form; database checks. |
| Documents | 🟡 | Expiry dates and numbers only; selfie uploaded to a private bucket. No document photos. |
| Verification | ✅ | Admin approval blocked unless all documents valid, 21+, clearance < 6 months, selfie present. History in `driver_reviews`. |
| Vehicle | 🟡 | Make, colour, plate (unique). No model / year / seats / photos. |
| Online / offline | ✅ | Only while eligible; auto-blocked when a document expires. |
| Incoming requests | 🟢 | Realtime list of all open requests. |
| Accept / reject | ✅ | `make_offer`, `pass_ride`, `withdraw_offer`, refuse before start with logged reason. |
| Counteroffers | ✅ | Within driver's own minimum and `max_counter`, limited count. |
| Navigation | 🟡 | Opens a Google Maps directions link. |
| Ride status | ✅ | accepted → arrived → in_progress → completed only. No location check. |
| Earnings | 🟡 | Today and last 7 days from completed rides; commission stored per ride. |
| History | 🟡 | Last 100 completed rides. |
| Emergency | 🔴 | Same SOS issues as the rider. |
| Background location | ⚪ | Foreground only. |

### Administration

| Feature | Status | Notes |
|---|---|---|
| Where | 🟡 | A tab screen inside the mobile app (also reachable in the web build). Not a separate React / Vercel dashboard. |
| User management | 🟡 | Lists profiles; **no block / unblock button** (only via SQL). |
| Driver verification | ✅ | Approve / suspend / back to review with note. |
| Ride monitoring | 🟡 | Last 50 rides, cancel. |
| Fare management | ✅ | All pricing settings editable, versioned history. |
| Payment management | 🟡 | "Payment not confirmed" list and "Mark paid". |
| Commission | 🟡 | One global % in pricing settings. No payouts or ledger. |
| Complaints / incidents | 🟡 | Unresolved incidents list, call reporter, open location, mark resolved. No notes, assignment or status history. |
| Reports / analytics | ⚪ | |
| System configuration | 🟡 | Pricing only. |
| Admin audit log | 🟡 | Driver status changes and pricing changes are logged; blocking users, resolving incidents, cancelling rides and marking paid are not. |
| MFA | ⚪ | |

### Cross-cutting

| Item | Status | Notes |
|---|---|---|
| Push notifications | 🟢 | Sent from the database via `pg_net` to Expo. Needs a device build to test. |
| In-app alerts | 🟢 | Realtime banner. |
| Error handling | 🟡 | Errors shown as text; several calls ignore errors (SOS insert, driver location update, push registration). No crash / error monitoring. |
| Automated tests | 🟡 | 19 JS unit tests; SQL tests are scripts you read by eye (no pass/fail), not in CI. No UI tests. |
| CI | 🟡 | One workflow: on push to `main`, `npm test` then an EAS Android build. No type check, lint or SQL tests. |
| Environments | 🔴 | One Supabase project used by the web build, phones and testing. No staging. |

## Duplicate or stale code and docs

- **Three fare formulas have existed**: `003_minimum_offer.sql` (`suggested_fare`, `minimum_offer`) is
  superseded by `004` but its functions are still in the database; `src/pricing/engine.ts` and
  `price_quote()` in SQL are deliberate twins (app shows, server enforces) and must be changed together.
- `schema.sql` versions of `make_offer`, `change_offer`, `choose_offer`, `guard_profile_update` are
  replaced in later migrations. Reading `schema.sql` alone gives the wrong picture; read migrations in order.
- `README.md` "Known limits" says fares come from area centre points; they now come from map pins.
- `docs/PRICING.md` (main) differs from `app/PRICING.md` in project files (PR 1 version).

## Open work in flight

- **PR 1** (`claude/project-thread-jvd4tx`, open): N$15 hard fare floor in code and database
  (`009_fare_floor.sql`) plus tests. Not merged; not applied to the live database.
