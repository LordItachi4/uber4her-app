# Women-only rides (working name)

A ride-hailing app for Windhoek where **riders are women and drivers are women with valid permits**.
One Expo (React Native) app for Android and iOS, with three roles:

- **Rider:** book a ride, offer a fare, pick from drivers' offers, list everyone riding, see the driver's name, car, plate and live location, share the trip, SOS, cancel.
- **Driver:** apply with car and permit details, go online once approved, accept a rider's price or counter-offer, check passenger names at pickup, refuse unlisted passengers, complete trips with the fare, SOS.
- **Admin (you), on the web dashboard only:** approve or suspend drivers, see SOS alerts and reports, see and cancel rides. Needs password + authenticator code; every admin change is recorded.

Everything runs on free tiers: Supabase (database, login, live updates), OpenStreetMap (maps) and Expo's push service (notifications). No Google Maps key, no SMS provider.

## Fares and negotiation

Full details: [docs/PRICING.md](docs/PRICING.md).

1. The rider picks her pickup and drop-off. The server prices the trip: base + km + minutes, adjusted for peak hours, night, weekends, demand, driver availability and traffic, within caps. She sees the recommended fare, the lowest allowed offer, distance and time.
2. She offers anything from the lowest offer up. Lower offers are refused with a clear message; the server checks too.
3. Nearby drivers accept her price, counter (within limits, never below their own minimum) or pass. She can raise or lower her offer a few times while she waits, and decline counters.
4. She sees all offers, cheapest first, and accepts one. The fare is then locked; it changes only if both agree. Every step is kept in the price history.
5. Admins set every price and rule in **Admin > Pricing**. Changes apply right away, with no app update.

## Driver selfies

Every driver takes a selfie with the front camera when she applies (on phones the gallery is not offered, so it is a fresh photo). Admins compare it with her ID and permit and cannot approve her without one. Riders see it on each offer and on the trip screen, so they can check who is picking them up. Photos are in a private bucket: only the driver, admins and riders she is offering to or driving can open them, through links that expire after an hour. A new selfie sends her back for review.

## Ratings and payments

- After each trip the rider rates the driver and the driver rates the rider (1 to 5 stars, optional comment). Averages show on offers and requests.
- The driver taps "I received N$…" to confirm payment. Her earnings for today and the last 7 days show on her screen.
- The admin Alerts tab lists people rated below 3.5 (after 3 ratings) and trips whose payment was never confirmed.

## Android app builds

`.github/workflows/android-build.yml` asks Expo's build service for an installable `.apk` on every push to `main`
(profile `preview` in `eas.json`; run it by hand with `production` for a Google Play bundle). It needs four GitHub
repository secrets: `EXPO_TOKEN`, `EAS_PROJECT_ID`, `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY`.
`scripts/ci-prepare-build.mjs` checks them (and refuses a service_role key) and fills them in for the build, so no code
changes are needed. Step-by-step for a non-developer: [docs/ANDROID-SETUP.md](docs/ANDROID-SETUP.md).
The Android package name is still `com.placeholder.womenrides`; change it in `app.json` before the first Google Play upload (it cannot change afterwards).

## Notifications

- **In the app (works now, also in the preview):** a banner for new requests, new offers, offer accepted, driver on the way, driver arrived, trip complete and cancellations.
- **On the phone's lock screen (free):** sent by the database through Expo's push service. To switch it on you need a free Expo account: run `npx eas-cli@latest init` once so `app.json` gets a project ID. Push notifications do not work in Expo Go on Android; test them with a development build (`npx eas-cli@latest build --profile development`).

## Live preview (no setup)

A browser version with sample data is published as a private link. Pick Rider, Driver or Admin and click through.
Nothing is saved, GPS and calls are simulated, and the map is a simple drawing (phones get the real map).
After a change, rebuild it with `node scripts/build-preview.mjs` and republish `dist-preview/index.html`.

## Rules the database enforces

These are checked on the server (`supabase/schema.sql`), so a modified app cannot get around them.

- Every booking needs at least one adult woman. Men and boys can ride only if the booker listed them by name. Maximum 4 passengers.
- Drivers cannot approve themselves. An admin can approve only when the permit, PrDP, roadworthy, insurance and driver's licence are in date, the police clearance is under 6 months old, the driver is at least 21 (from her ID number) and she has a selfie. Who approved her is recorded, and every status change is kept in `driver_reviews`.
- One account per Namibian ID number and per number plate.
- A driver can go online or accept rides only while approved and every document is in date. When a document expires, she is blocked automatically.
- Changing any document, the plate, her ID number, licence or selfie sends the driver back to review.
- Drivers can refuse a ride before the trip starts ("Passenger not on booking" or "I feel unsafe"). The reason is logged.
- Riders see only their own rides. Drivers see only their own rides. Nobody can make themselves admin from the app.
- Privacy (`010_privacy.sql`): before a rider chooses, drivers see only the pickup area and street (no house number or pin), drop-off area, distance, price limits, passenger counts by type and the rider's first name and rating. The full address, names, phone numbers, trusted contact and notes go only to the chosen driver.
- Riders never see a driver's ID number, permit number or document dates. Offers show first name, car, plate, selfie, rating and a rounded distance. The driver's phone, photo and live location are shared only while the trip is active (accepted, arrived, in progress), never after.

## Setup (about 30 minutes, free)

1. **Create a Supabase project** at supabase.com (free plan). Pick the region closest to Namibia (e.g. Frankfurt or Cape Town if offered).
2. In Supabase, open **SQL Editor > New query**, paste all of `supabase/setup-all.sql`, and press **Run**. That one file is `schema.sql` plus every migration in order (regenerate it with `node scripts/build-setup-sql.mjs` after changing SQL). On an existing project, run only the migrations you have not run yet. Migration 005 creates a private Storage bucket, `driver-selfies`, for driver photos.
3. In **Project Settings > API**, copy the Project URL and the `anon` public (or publishable) key. Copy `.env.example` to `.env` and paste them in.
4. Install and run:
   ```bash
   npm install
   npx expo start
   ```
   Scan the QR code with the **Expo Go** app on your phone.
5. Create your own account in the app, then in the SQL Editor run (with your email):
   ```sql
   update public.profiles set role = 'admin'
   where id = (select id from auth.users where email = 'you@example.com');
   insert into public.admin_members (user_id, role)
   select id, 'owner' from auth.users where email = 'you@example.com';
   ```
   Open the web build at `/admin`, sign in, and set up an authenticator app (admin access needs the
   6-digit code as well as the password). The admin dashboard exists only on the web: the phone app
   shows admins a "use the web dashboard" message and contains no admin code
   (`node scripts/check-no-admin-in-app.mjs` proves it).
6. Optional while testing: in **Authentication > Providers > Email**, turn off "Confirm email" so test accounts work at once.

## Before launch

- Change the name, numbers and fare text in `src/lib/config.ts`, and `name`, `scheme` and the package IDs in `app.json`.
- Build installable apps with EAS (`npx eas-cli@latest build`). Expo's free plan includes a limited number of builds per month. Publishing needs a Google Play account (one-off fee) and, for iPhone, an Apple Developer account (yearly fee). Ask before paying for either.
- Confirm the exact permit names with the Namibian Road Authority / Ministry of Works and Transport.

## Known limits of this first version

- Drivers share location only while the app is open (no background tracking yet).
- Fares are estimated from area centre points, not road routes. Areas not in the list get no suggestion; the rider and driver negotiate.
- Document photos (other than the selfie) are not uploaded; the admin checks originals in person before approving.
- Women-only sign-up for riders is a self-declaration plus admin oversight (accounts can be blocked). Drivers are checked in person against their ID and selfie.
- Lock-screen push notifications need the free Expo project ID (see Notifications). Until then, alerts show only while the app is open.
- OpenStreetMap's free tiles are fine for a pilot. At scale, switch to a paid or self-hosted tile provider.

## Testing the database rules

`supabase/tests/` runs the schema against a plain local Postgres with a small Supabase shim and checks every rule above:

```bash
createdb t && psql -d t -f supabase/tests/local-shim.sql && sed "s/^create extension if not exists pg_net;//" supabase/schema.sql | psql -d t && psql -d t -f supabase/tests/rules-test.sql
```
Each line marked `EXPECT ERROR` should print an error. `rules-test.sql` covers the base schema only (run it before the migrations); after loading the migrations, run `ratings-test.sql`, `minimum-offer-test.sql` (before 004), then on a fresh database with everything loaded (`storage-shim.sql` before 005) `pricing-engine-test.sql`, `selfie-test.sql` and `driver-checks-test.sql`, one per database.

`privacy-test.sql` (who can see personal data and live locations) is pass/fail: run it with `-v ON_ERROR_STOP=1` on a fresh database with everything loaded (`storage-shim.sql` before 005); it ends with `ALL PRIVACY CHECKS PASSED` or stops at the first failed check. `supabase/rollback/010_privacy_down.sql` undoes 010 in an emergency (it brings the old exposure back).

The pricing engine and negotiation rules also have app-side tests: `npm test`.

## Project layout

```
src/app/            screens (Expo Router)
  sign-in.tsx       sign in / create account (rider or driver)
  rider/            booking form, live ride screen
  driver/           application, online toggle, requests, current ride
  admin/            admin routes: one-line files that load src/admin/ (web) or a blank stub (phone)
src/admin/          admin dashboard, web only (.web.tsx), plus api.ts and permissions.ts
src/components/     UI pieces and the free map
src/lib/            Supabase client, auth, safety (share trip, SOS), config
supabase/schema.sql database, security rules and ride actions
```
