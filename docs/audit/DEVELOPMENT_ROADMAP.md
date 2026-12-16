# Development roadmap

_Audit date: 16 December 2026. One task at a time; each task is approved, tested and accepted before
the next starts. Every task uses the TASK / OBJECTIVE / FILES / IMPLEMENTATION / SECURITY / TESTING /
ACCEPTANCE CRITERIA / RESULT format._

## Why the order differs from the original phase list

The original list builds features in order (database, auth, maps, fares, matching, safety…). The
audit shows most of those features **already exist** in a first version, and the biggest risks are
**privacy and safety defects in what exists**. So:

1. **Security hardening comes first** (Phase 2), before any new feature, because S-01 to S-04 put
   the women using the app at risk and every later feature builds on the same tables.
2. **The truthful-SOS fix moves into Phase 2.** Full emergency escalation (Phase 8) moves ahead of
   matching and payments, because no real pilot should run without it.
3. **Fare work is mostly done.** PR 1 (N$15 floor) is ready; Phase 6 shrinks to road distance and
   calibration with the fare research.
4. **A staging environment comes early** so every later migration is tested away from real users.

## Phases

### Phase 1: Audit and foundation ✅ (this document set)

### Phase 2: Security and safety hardening
| # | Task | Fixes |
|---|---|---|
| 2.1 | **Protect personal data and live locations in the database** (driver private fields, location only during an active trip, open requests show area-level data only) | S-01, S-02, S-03 |
| 2.2 | Make SOS truthful: check the result, honest fallback message, real support number | S-04 |
| 2.3 | Book rides through a server function; server-owned columns cannot be set; one open ride per rider; single-use quotes | S-05, S-06 |
| 2.4 | Cap fare changes; re-review on name / car change | S-07, S-08 |
| 2.5 | Turn SQL test scripts into pass/fail tests and run them, with type check, in CI | test foundation |
| 2.6 | Staging Supabase project + Supabase CLI migrations; reconcile `007b` into the repo | S-12 |
| 2.7 | Admin MFA, admin audit log, block/unblock in admin screen | S-11 |
| 2.8 | Tighten grants; RLS check in CI; move `pg_net` | S-14, S-19 |

### Phase 3: Database and backend cleanup
Drop superseded `003` functions; data retention job and privacy notice (S-13); incidents through a
function (S-17); decide soft delete vs cascade; merge **PR 1** (N$15 floor) after Phase 2.5 so its
tests run in CI. _(If you prefer, PR 1 can be merged now: it is small and independent.)_

### Phase 4: Authentication and onboarding
Password reset; leaked-password protection and email confirmation on; phone verification; rider
verification approach (decision with legal input); driver document photo upload to a private bucket;
profile edit screen.

### Phase 5: Maps and location
Service-area geofence; show pins and quoted km to drivers (S-09); bundle Leaflet (S-15); background
location for drivers on a trip; choose a tile / geocoding / routing provider for production (decision:
self-hosted OSM stack vs Google Maps Platform, with costs).

### Phase 6: Fare calculation and negotiation (mostly built)
Road distance from the routing service; calibrate prices with `fare-research/` data (needs
screenshots); keep the N$15 floor; compare quoted vs actual distance at completion.

### Phase 8 (moved up): Safety and emergency
Server-side SOS escalation (SMS / call to on-duty staff via Edge Function), acknowledgement and
escalation timer, trip-share link that updates live, unresolved-SOS alerting, short-retention trip
trail for incident review.

### Phase 7: Ride matching and management
Match by distance instead of broadcast; real scheduled rides (`scheduled_at`, dispatch window);
operating hours 18:00–06:00 if confirmed; no-show and cancellation rules.

### Phase 9: Payments and financial management
Decide providers (cash first; mobile money / card through a hosted checkout); webhook verification in
an Edge Function; unique provider transaction ids; commission ledger and driver payouts; receipts.

### Phase 10: Administration dashboard
Separate web dashboard (Expo web or React on Vercel) with MFA; user management; incident case
management; reports and analytics; system settings.

### Phase 11: Testing and production deployment
End-to-end tests on two devices; load test of realtime; external security review; monitoring and
backups verified; store listings (change `com.placeholder.womenrides` first, it cannot change later);
legal sign-off.

## Decisions that are yours (not blocking Phase 2)

- Public or private repository (S-16).
- Legal framing of "women-only" and the 18:00–06:00 window.
- Map / routing provider and budget (Phase 5).
- Payment providers (Phase 9).

## The single most important next task

**Task 2.1: Protect personal data and live locations in the database.**

Today any rider who receives an offer can read a woman driver's national ID number and, after a
trip, follow her live location indefinitely; every approved driver can read every open booking's
trusted-contact phone, passenger names and exact home pins. That contradicts the product's core
promise and must be fixed before anything else is added. It will be developed and tested on a local
copy of the database with the existing test shim, and applied to the live project only after you
approve the result.
