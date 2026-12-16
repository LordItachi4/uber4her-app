# System architecture

_Audit date: 16 December 2026. Describes what is actually built, then whether it fits._

## Proposed stack vs actual stack

| Area | Proposed in the directive | Actually in the repository |
|---|---|---|
| Mobile apps | React Native | **Expo SDK 58, React Native 0.88, React 19.3, Expo Router**, TypeScript (strict). One app for all three roles. |
| Database and auth | Supabase | **Supabase**: Postgres 17, Auth (email + password), Realtime, Storage (private `driver-selfies` bucket). |
| Backend / business logic | Node.js | **No Node.js server.** All business rules are PL/pgSQL functions and triggers in Postgres, called through Supabase's REST API (`/rest/v1/rpc/...`). No Edge Functions. |
| Maps, geolocation, routing | Google Maps | **OpenStreetMap** tiles + **Leaflet** (WebView on phones), **Photon** (komoot) for search, `expo-location` for GPS. **No routing**: distance is straight line × 1.3. "Navigate" opens a Google Maps link. |
| Admin dashboard | React on Vercel | **A screen inside the Expo app** (`src/app/admin`). Also runs in the Expo web build. |
| Hosting | Vercel | **GitHub Pages** (`uber4her-demo`) for the web demo and the live web build. Android via **EAS Build**. |
| Notifications | – | **Expo push service**, called from Postgres with `pg_net`. |
| CI | – | GitHub Actions: `npm test` + EAS Android build on push to `main`. |

No technology change is recommended without your approval. Recommendations are at the end.

## How the parts talk

```
 Phone app (Expo)  ─┐                          ┌─> Expo push API (exp.host)
 Web build (Pages) ─┼─ HTTPS + user JWT ──> Supabase ──┤
                    │   (anon key + login)   │ Auth     └─> (pg_net, from triggers)
                    │                        │ PostgREST: tables (RLS) + rpc/* functions
                    │                        │ Realtime: rides, drivers, incidents, ride_offers,
                    │                        │           pricing_config, fare_change_requests
                    │                        │ Storage: driver-selfies (private, signed URLs)
                    ├─> photon.komoot.io (place search / reverse geocode)
                    ├─> tile.openstreetmap.org (map tiles)
                    └─> unpkg.com (Leaflet JS/CSS inside the phone WebView)
```

### Trust model (important for everything that follows)

- The app holds only the **anon (publishable) key**. That key is meant to be public; security comes
  from **Row Level Security (RLS)** policies and from the database functions.
- Anything a client can do through the API is limited by: table grants → RLS policies → `BEFORE`
  triggers (guards) → `SECURITY DEFINER` functions that check `auth.uid()`.
- Prices are computed on the server (`quote_trip` → `fare_quotes`, then `check_booking_quote`
  on insert). The client's own calculation (`src/pricing/engine.ts`) is for display only.
- `is_privileged()` returns true when there is **no** signed-in user (`auth.uid() is null`): that is the
  SQL editor or a service-role key. Every guard trusts that. Any future server code using the
  service-role key bypasses all guards, so it must re-check rules itself.

### Ride flow (as built)

1. Rider picks two points → `rpc/quote_trip` stores a 15-minute quote (recommended, minimum, max offer, max counter).
2. Rider inserts into `rides` with `quote_id` and her offer → trigger copies prices from the quote and rejects offers out of range → trigger pushes "New ride request" to **every eligible online driver**.
3. Drivers `make_offer` (accept her price or counter), `pass_ride`, or `withdraw_offer`.
4. Rider `change_offer` / `decline_offer` / `choose_offer` → fare locked, commission and driver earnings stored.
5. Driver `advance_ride`: arrived → in_progress → completed. Either party can `propose_fare_change`; the other must `respond_fare_change`.
6. Driver `confirm_payment`; both `rate_ride`. Every negotiation step goes to `negotiation_events`.

## Is this architecture appropriate?

**Yes for a Windhoek pilot, with fixes.** Reasons:

- Putting the rules in Postgres means a modified app cannot skip them, and there is one place to
  test them. That is the right instinct for fare integrity and driver verification.
- Supabase + Expo keeps cost near zero and the team small. A separate Node.js server now would add
  hosting, secrets and a second place for rules, with no security gain.
- OpenStreetMap avoids a Google Maps bill and key management. The trade-off is no road routing and
  fair-use limits on the free tile and search servers.

**Weak points to fix (in priority order):**

1. **Column-level privacy.** RLS is row-level. Once a rider may see a driver's row she sees every
   column, including the national ID number and live location. Sensitive data needs its own table
   or a view / function that returns only safe fields. (SECURITY_AUDIT S-01 to S-03.)
2. **No staging environment.** The live web build, test accounts and real data share one project.
   Every migration is applied straight to production.
3. **Migrations are pasted by hand** in the SQL editor (`007b_revoke_trigger_functions` exists live but
   not in the repo). Use the Supabase CLI with the repo as the single source of truth.
4. **SQL tests are read by eye** and not in CI. Make them fail loudly and run them on every PR.
5. **Broadcast matching** (every driver sees every request) leaks data and will not scale; match by
   distance and reveal details only to the chosen driver.

## Recommendations (each needs your approval before it happens)

| Recommendation | Why | When |
|---|---|---|
| Keep Expo + Supabase + Postgres functions | Works, tested, cheap | Now |
| Do **not** add a Node.js server yet. When we need server code with secrets (payment webhooks, SMS for SOS, routing API), use **Supabase Edge Functions** | Same platform, no extra hosting, secrets stay server-side | Phase 8–9 |
| Add a second Supabase project for **staging** | Test migrations without touching real users | Phase 2 |
| Adopt the **Supabase CLI** for migrations | Repo = what is live | Phase 2 |
| Road distance from a routing service (OSRM / OpenRouteService self-hosted or paid, or Google Routes) called from an Edge Function | Fair fares, stops pin manipulation | Phase 5–6 (decision for you) |
| Admin dashboard: keep in-app for the pilot; build a separate web dashboard (Expo web of the admin routes, or React on Vercel) in Phase 10 | Admin needs bigger screens, MFA, audit views | Phase 10 |
| Bundle Leaflet in the app instead of loading it from unpkg | Removes a third-party script from the map page | Phase 5 |
