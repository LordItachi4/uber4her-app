# Security audit

_Audit date: 16 December 2026. Scope: `uber4her-app` at commit 41740d9 (main), `uber4her-demo`,
the live Supabase project (read-only checks), project files. No secrets are reproduced here._

**This app is not yet safe to put in front of real passengers and drivers.** Authentication
exists and many rules are well enforced in the database, but several personal-data exposures
directly undermine the women's-safety goal.

## How issues were found

- Read every SQL file and screen that touches the database.
- Built the full schema (`setup-all.sql`) on a local PostgreSQL 16 with the repo's Supabase shim and
  ran probes as a rider and as a driver. Issues marked **(confirmed)** were reproduced this way.
- Supabase security advisor on the live project; `npm audit`; git history scan for keys.

Severity: **Critical** (exploit now, serious harm) · **High** · **Medium** · **Low** · **Info**.

## Summary

| ID | Severity | Issue |
|---|---|---|
| S-01 | **High** | Riders can read drivers' national ID number, permit number and all document data (confirmed) |
| S-02 | **High** | Riders keep seeing a driver's live location after the trip ends, forever (confirmed) |
| S-03 | **High** | Every eligible driver can read every open request's trusted-contact phone, passenger names, exact pins and notes, and the rider's phone (confirmed) |
| S-04 | **High** | SOS always says "support team alerted", even when the alert failed; support WhatsApp number is a placeholder |
| S-05 | Medium | Rider can set server-owned columns when booking, e.g. `paid = true` (confirmed) |
| S-06 | Medium | No rate limits; one quote can be reused; each booking pushes to every online driver (confirmed reuse) |
| S-07 | Medium | Fare change during a trip has no upper limit (N$99,999 accepted) (confirmed) |
| S-08 | Medium | Approved driver can change her name and car make/colour without re-review (confirmed) |
| S-09 | Medium | Fare is from rider-chosen pins in a straight line; address text is not tied to the pins |
| S-10 | Medium | Authentication gaps: no password reset, no phone verification, leaked-password check off, women-only is self-declared |
| S-11 | Medium | Admin: no MFA, several admin actions not logged, no user block UI |
| S-12 | Medium | One Supabase project for production, testing and the public web build |
| S-13 | Medium | Location and personal data retention: kept forever, no policy |
| S-14 | Low | Broad default grants: `authenticated` gets full CRUD on all future tables; `anon` still has table grants |
| S-15 | Low | Phone map loads Leaflet from unpkg without integrity check; OSM/Photon fair-use limits |
| S-16 | Low | Source repo is public (demo README says private); Supabase URL and anon key in `eas.json` |
| S-17 | Low | Incidents can reference any ride id; push tokens not verified |
| S-18 | Low | No monitoring, alerting or verified backups |
| S-19 | Low | 3 moderate npm advisories in build tooling; `pg_net` in public schema |
| S-20 | Info | Payments are manual: no card data stored (good), but no transaction verification |

---

## Details

### S-01 High: Driver identity documents readable by riders (confirmed)

- **Explanation:** RLS policies "rider sees her driver" and "rider sees drivers who made her offers"
  allow the whole `drivers` row. Postgres RLS filters rows, not columns. The row includes
  `id_number` (Namibian ID), `permit_number`, every document date, `admin_note`, `min_fare`.
- **Impact:** Any rider who books a trip and receives offers can collect ID numbers of every driver
  who responds. ID numbers contain date of birth and enable identity fraud. A malicious account
  could book repeatedly to harvest them.
- **Fix:** Move sensitive fields to a `driver_private` table readable only by the driver and admins.
  Riders get a view or function returning only first name, car, plate, colour, selfie link, rating.
- **Test:** SQL test as a rider with a pending offer and as a past rider: selecting `id_number`,
  `permit_number` etc. returns nothing or errors; app screens still show the safe fields.

### S-02 High: Live driver location visible after the trip (confirmed)

- **Explanation:** "rider sees her driver" includes `status = 'completed'`, and Realtime streams
  `drivers` updates. Location sits on the same row.
- **Impact:** A former passenger can follow a woman driver's live position at any time she is
  online, indefinitely. Also, riders with a pending offer see the driver's exact position before
  agreeing. This is a stalking risk against the people the product exists to protect.
- **Fix:** Separate `driver_locations` table (or the private table) readable by a rider only while
  her ride with that driver is `accepted`, `arrived` or `in_progress`. Show offering drivers only an
  approximate distance / ETA.
- **Test:** Probe: complete a ride, move the driver, select as the rider → no location. During the
  trip → location visible. Realtime subscription after completion receives nothing.

### S-03 High: Open requests over-shared to all drivers (confirmed)

- **Explanation:** "driver reads open and own rides" gives every eligible driver the full `rides` row
  for all `requested` rides, and "eligible drivers see open ride requesters" gives the rider's
  profile including phone.
- **Impact:** Trusted contact name and phone, passenger names (including children), exact home pins,
  free-text notes (gate codes, etc.) and the rider's phone number reach every approved driver in the
  city, whether or not she offers. A single bad driver account exposes all riders.
- **Fix:** Drivers see open requests through a view / function with area names, approximate
  distance, offer and passenger count only. Exact pins, names, phones and notes are released to the
  chosen driver after `choose_offer`.
- **Test:** As an eligible driver, select an open ride: sensitive columns unavailable; after being
  chosen, available; other drivers still cannot see them.

### S-04 High: SOS can fail silently and tells the user it worked

- **Explanation:** `sos()` in `src/lib/safety.ts` does not check the insert result, then always shows
  "Your support team has been alerted." `ADMIN_WHATSAPP` in `src/lib/config.ts` is the placeholder
  `264810000000`. Admin alerting depends on admins having push tokens; there is no SMS/call fallback,
  no acknowledgement and no escalation timer.
- **Impact:** In an emergency, with poor signal or an expired session, the user believes help is
  coming when nobody was told. The WhatsApp button opens a chat to a number that is not yours.
- **Fix:** Check the result, retry, and show a truthful message with the police call as the first
  action if the alert failed. Configure a real support number. Later (Phase 8): server-side
  escalation (SMS / call to on-duty staff via an Edge Function), acknowledgement, and an on-call rota.
- **Test:** Simulate offline / RLS failure → user sees "Alert not sent, call 10111"; success path
  shows confirmation only after the row exists; admin receives it.

### S-05 Medium: Rider can set server-owned columns on booking (confirmed)

- **Explanation:** Rides are created by a direct `insert`. The policy checks only status, driver and
  fare; the quote trigger overwrites price fields but not `paid`, `paid_at`, `offer_changes`,
  `commission_pct`, `driver_earnings`, `accepted_at`, `created_at`, `cancelled_by`, `code`.
- **Impact:** Probe booked a ride with `paid = true` and `offer_changes = -100`: the ride later shows
  as paid without driver confirmation (hides it from the admin "not paid" list) and allows unlimited
  offer changes. `created_at` can be back-dated to skew the demand multiplier.
- **Fix:** Book through a `request_ride` function (preferred, matches the rest of the design) or add
  a trigger that resets every server-owned column on insert; restrict column grants.
- **Test:** Insert with each server-owned column set → values ignored or rejected.

### S-06 Medium: No rate limiting; quote reuse; push fan-out

- **Explanation:** Nothing limits calls to `quote_trip`, ride inserts, offers or incident inserts. A
  quote can be used for many bookings (confirmed). Each booking pushes "New ride request" to every
  eligible online driver.
- **Impact:** One account can spam drivers' phones, fill tables, and inflate the "high demand"
  multiplier (it counts open requests), raising prices for everyone.
- **Fix:** One open ride per rider; quotes single-use; per-user limits in functions (e.g. 10 quotes
  / minute); count only distinct riders for demand; Supabase Auth rate limits reviewed.
- **Test:** Second open booking rejected; reused quote rejected; burst of quotes throttled.

### S-07 Medium: Unbounded fare change during a ride (confirmed)

- **Explanation:** `propose_fare_change` checks the minimum but no maximum.
- **Impact:** A driver can press a rider, at night, mid-trip, to accept a huge fare; a mistaken tap
  could accept it. Also no N$15 floor yet (PR 1 adds it).
- **Fix:** Cap at `max_counter` (or a % above the agreed fare); require a reason (exists); notify admin
  on large changes.
- **Test:** Proposal above cap rejected; within cap works.

### S-08 Medium: Identity details change without re-review (confirmed)

- **Explanation:** Riders verify the driver by name, car and plate. Plate changes trigger review;
  `profiles.full_name` and `drivers.car_make` / `car_colour` do not.
- **Impact:** An approved account could be handed to someone else and relabelled.
- **Fix:** Add these fields to the guarded set for drivers; consider periodic selfie re-checks.
- **Test:** Change name or car as an approved driver → status back to pending, offline.

### S-09 Medium: Fare manipulation through pins

- **Explanation:** `quote_trip` uses straight-line distance between the pins the rider sends;
  `pickup_text` / `dropoff_text` are free text and not checked against the pins. There is no
  Windhoek service-area check beyond a 300 km limit.
- **Impact:** A rider can quote a 1 km trip and write a 15 km destination. Drivers see text and may
  not notice; fares are also unfair on winding roads.
- **Fix:** Show drivers the pins on a map and the quoted distance; geofence the service area;
  move to road distance (Phase 5–6); compare actual trip distance at completion.
- **Test:** Out-of-area pins rejected; driver screen shows quoted km and pins.

### S-10 Medium: Authentication and account verification

- **Explanation:** Email + password only; 8-character minimum enforced only in the app; no reset
  flow; Supabase leaked-password protection is off (advisor); no phone (SMS/WhatsApp) verification;
  email confirmation setting not verifiable here; women-only is a checkbox. Sessions on web use
  browser localStorage (normal for Supabase, but exposed to any XSS on the web build).
- **Impact:** Fake and throwaway accounts; men can register as riders; locked-out users cannot recover.
- **Fix:** Turn on leaked-password protection and email confirmation; set password rules in Supabase
  Auth; add password reset; add phone OTP; for riders, a light verification step (e.g. ID check on
  first ride or selfie) to be decided with you and legal advice.
- **Test:** Weak / leaked password rejected by the server; reset email works; unverified accounts
  cannot book.

### S-11 Medium: Administration controls

- **Explanation:** Admin is a `profiles.role` value set by SQL (good: cannot self-promote, confirmed
  by tests). But: no MFA; blocking users, resolving incidents, cancelling rides and marking paid are
  not logged; no block/unblock in the UI; the admin screen ships inside the public app.
- **Impact:** A stolen admin password gives full control without trace.
- **Fix:** Supabase Auth MFA (TOTP) required for admin role, checked in `is_admin()` via the JWT
  `aal` claim; an `admin_audit_log` table written by triggers; admin functions for block / unblock.
- **Test:** Admin without MFA cannot run admin functions; each admin action creates an audit row.

### S-12 Medium: No separation of environments

- **Explanation:** The live web build on GitHub Pages, test accounts and any real users share one
  Supabase project. Migrations are pasted manually; `007b_revoke_trigger_functions` is live but not
  in the repo.
- **Impact:** A mistake in a migration hits real users; repo and database can drift.
- **Fix:** Staging project; Supabase CLI migrations from the repo; production changes only after
  staging tests pass.
- **Test:** `supabase db diff` between repo and each project shows no drift.

### S-13 Medium: Location privacy and retention

- **Explanation:** Exact pickup/drop-off pins (often homes) are kept forever in `rides` and
  `fare_quotes`; ID numbers and phones kept forever; deleting a user cascades and deletes rides.
  No privacy policy or retention rule.
- **Fix:** Retention policy (e.g. pins rounded or removed after 90 days, quotes deleted after 1 day),
  scheduled job (pg_cron), privacy notice, and a lawful-basis review for Namibia's data protection
  requirements.
- **Test:** Job removes / coarsens old data in staging; counts verified.

### S-14 Low: Broad grants

- `008_table_grants.sql` grants select/insert/update/delete on all current **and future** tables to
  `authenticated`. Safe only while every table has RLS; a new table without RLS would be open to every
  user. Live `anon` role still holds 39 table grants (RLS currently blocks it).
- **Fix:** Grant per table, revoke anon table grants, add a CI check that every public table has RLS.
- **Test:** CI query fails if any public table lacks RLS; anon select returns permission denied.

### S-15 Low: Third-party map code

- `src/components/LiveMap.tsx` loads Leaflet JS from `unpkg.com` in the WebView without Subresource
  Integrity. A compromised CDN could run script on the map page. OSM tile and Photon servers have
  fair-use policies not meant for a commercial service at scale.
- **Fix:** Bundle Leaflet (as the web version already does) or add SRI; plan a paid or self-hosted
  tile and geocoding provider before launch.

### S-16 Low: Public repository and committed config

- `uber4her-app` is public while the demo README says the source is private. `eas.json` contains the
  Supabase URL and anon key. The anon key is designed to be public and is shipped in every app
  build, so this is not a leak by itself; no service-role key was found anywhere in git history.
  But a public repo shows attackers every policy, so the fixes above matter more.
- **Fix:** Decide public vs private on purpose; correct the demo README; keep only the anon key in
  client config; never commit a service-role key (the CI script already refuses one).

### S-17 Low: Data integrity details

- `incidents.ride_id` can point to someone else's ride; any string can be registered as a push token.
- **Fix:** Insert incidents through a function that checks the reporter is on the ride; validate token format.

### S-18 Low: Monitoring and backups

- No crash / error reporting, no alert when SOS rows arrive and nobody resolves them, backup / restore
  not verified (Supabase plan features vary; point-in-time recovery is a paid add-on).
- **Fix:** Error monitoring for the app; database alert for unresolved SOS > N minutes; documented,
  tested restore.

### S-19 Low: Dependencies and extensions

- `npm audit`: 3 moderate (minimatch via `@expo/fingerprint`), build-time only; `npm audit fix --force`
  would downgrade Expo, so do not run it. `pg_net` installed in `public` schema (advisor).
- **Fix:** Track Expo updates; move `pg_net` to `extensions` schema in a migration; add Dependabot.

### S-20 Info: Payments

- No card data is collected or stored. Payment is "driver confirms she received N$…". There is no
  reconciliation, receipt, refund or dispute flow, and commission is calculated but never collected.
- **Fix (Phase 9):** If card / mobile money is added, use a provider's hosted checkout, verify
  webhooks server-side (Edge Function), store provider transaction ids with a unique constraint to
  prevent duplicates.

## What is already done well

- RLS enabled on every table; signed-out users can call no function.
- Prices are computed and enforced on the server; agreed fare locked; full negotiation audit trail.
- Strong driver vetting rules enforced in the database, including automatic blocking on expiry.
- Drivers cannot approve themselves; users cannot make themselves admin (tested).
- Selfies in a private bucket with short-lived links.
- CI refuses to build with a service-role key.

## Security test plan going forward

1. Turn the SQL test scripts into pass/fail tests (each expected error asserted) and run them in CI.
2. Add a "privacy probe" test file covering S-01 to S-03 and S-05 (the probes used in this audit).
3. Re-run the Supabase security advisor after every migration.
4. Before launch: an external review of the RLS policies and a manual abuse test with two phones.
