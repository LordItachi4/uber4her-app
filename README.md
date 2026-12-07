# Women-only rides (working name)

A ride-hailing app for Windhoek where **riders are women and drivers are women with valid permits**.
One Expo (React Native) app for Android and iOS, with three roles:

- **Rider:** book a ride, list everyone riding, see the driver's name, car, plate and live location, share the trip, SOS, cancel.
- **Driver:** apply with car and permit details, go online once approved, accept requests, check passenger names at pickup, refuse unlisted passengers, complete trips with the fare, SOS.
- **Admin (you):** approve or suspend drivers, see SOS alerts and reports, see and cancel rides.

Everything runs on free tiers: Supabase (database, login, live updates) and OpenStreetMap (maps). No Google Maps key, no SMS provider.

## Live preview (no setup)

A browser version with sample data is published as a private link. Pick Rider, Driver or Admin and click through.
Nothing is saved, GPS and calls are simulated, and the map is a simple drawing (phones get the real map).
After a change, rebuild it with `node scripts/build-preview.mjs` and republish `dist-preview/index.html`.

## Rules the database enforces

These are checked on the server (`supabase/schema.sql`), so a modified app cannot get around them.

- Every booking needs at least one adult woman. Men and boys can ride only if the booker listed them by name. Maximum 4 passengers.
- Drivers cannot approve themselves. An admin can approve only when the permit, PrDP, roadworthy and insurance are in date.
- A driver can go online or accept rides only while approved and every document is in date. When a document expires, she is blocked automatically.
- Changing any document or the plate sends the driver back to review.
- Drivers can refuse a ride before the trip starts ("Passenger not on booking" or "I feel unsafe"). The reason is logged.
- Riders see only their own rides. Drivers see open requests and their own rides. Nobody can make themselves admin from the app.

## Setup (about 30 minutes, free)

1. **Create a Supabase project** at supabase.com (free plan). Pick the region closest to Namibia (e.g. Frankfurt or Cape Town if offered).
2. In Supabase, open **SQL Editor > New query**, paste all of `supabase/schema.sql`, and press **Run**.
3. In **Project Settings > API**, copy the Project URL and the `anon` public key. Copy `.env.example` to `.env` and paste them in.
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
   ```
   Sign out and back in. You now see the Admin screen.
6. Optional while testing: in **Authentication > Providers > Email**, turn off "Confirm email" so test accounts work at once.

## Before launch

- Change the name, numbers and fare text in `src/lib/config.ts`, and `name`, `scheme` and the package IDs in `app.json`.
- Build installable apps with EAS (`npx eas-cli@latest build`). Expo's free plan includes a limited number of builds per month. Publishing needs a Google Play account (one-off fee) and, for iPhone, an Apple Developer account (yearly fee). Ask before paying for either.
- Confirm the exact permit names with the Namibian Road Authority / Ministry of Works and Transport.

## Known limits of this first version

- Drivers share location only while the app is open (no background tracking yet).
- Pickup can use GPS; drop-off is typed text. There is no automatic fare calculation; the driver enters the fare.
- Document photos are not uploaded; the admin checks originals in person before approving.
- Women-only sign-up is a self-declaration plus admin oversight (accounts can be blocked). ID verification can be added later.
- Push notifications are not set up yet; drivers must keep the app open to see requests.
- OpenStreetMap's free tiles are fine for a pilot. At scale, switch to a paid or self-hosted tile provider.

## Testing the database rules

`supabase/tests/` runs the schema against a plain local Postgres with a small Supabase shim and checks every rule above:

```bash
createdb t && psql -d t -f supabase/tests/local-shim.sql -f supabase/schema.sql -f supabase/tests/rules-test.sql
```
Each line marked `EXPECT ERROR` should print an error.

## Project layout

```
src/app/            screens (Expo Router)
  sign-in.tsx       sign in / create account (rider or driver)
  rider/            booking form, live ride screen
  driver/           application, online toggle, requests, current ride
  admin/            alerts, driver approvals, rides
src/components/     UI pieces and the free map
src/lib/            Supabase client, auth, safety (share trip, SOS), config
supabase/schema.sql database, security rules and ride actions
```
