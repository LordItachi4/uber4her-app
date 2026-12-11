# Get the Android app built: step-by-step

About 30 minutes. Everything here is free. You need a computer with a web browser, an email
address and your Android phone. You do not need to install anything on the computer.

You will create two free accounts (Supabase and Expo), copy **four values** into GitHub, and
press one button. GitHub then builds the app and gives you a link to install it on your phone.

> **Keep it safe:** none of these values should be posted in a chat, email or WhatsApp.
> You paste them only into GitHub's "Secrets" page (step 4). Never copy Supabase's
> **service_role** / **secret** key anywhere.

---

## Step 1. Supabase (the app's database and logins)

1. Go to **supabase.com** and click **Start your project**. Sign up (the "Continue with GitHub" button is easiest).
2. Click **New project**.
   - **Name:** `women-rides` (anything is fine)
   - **Database password:** click **Generate a password**, then save it in your password manager or notes. You will rarely need it.
   - **Region:** pick the one closest to Namibia (Frankfurt / Central EU is a good choice).
   - Plan: **Free**. Click **Create new project** and wait 1–2 minutes.
3. **Set up the database (one paste):**
   - Open this file on GitHub: `supabase/setup-all.sql` in your `uber4her-app` repository. Click the **Copy raw file** button (two squares icon, top right of the file).
   - In Supabase, click **SQL Editor** in the left menu, then **New query**.
   - Paste (Ctrl+V), then click **Run**. You should see "Success. No rows returned".
4. **Login emails:** left menu **Authentication** > **URL Configuration**. Set **Site URL** to
   `https://lorditachi4.github.io/uber4her-demo/` and click **Save**. (This is the page people land on after confirming their email.)
5. **Copy two values** (keep this tab open):
   - Click the **Connect** button at the top of the project page, or go to **Project Settings** (gear icon) > **API** / **API Keys**.
   - **Value A, Project URL:** looks like `https://abcdefghij.supabase.co`
   - **Value B, anon / publishable key:** a long code starting with `eyJ...` (called "anon public") or `sb_publishable_...` (called "Publishable key"). Either works.
   - Do **not** copy the `service_role` or `secret` key.

## Step 2. Expo (builds the Android app)

1. Go to **expo.dev** and click **Sign up**. Confirm your email.
2. Click **Create a project** (or **Projects** > **Create**).
   - **Display name:** `Women-only rides`
   - **Slug:** `uber4her-app` (it must be exactly this)
   - Click **Create**.
3. **Value C, Project ID:** on the project's page you'll see **ID** with a code like
   `1a2b3c4d-1234-5678-9abc-1234567890ab`. Click it to copy.
4. **Value D, Access token:** click your profile picture (top right) > **Account settings** > **Access tokens** > **Create token**.
   Name it `github`, click **Create**, and **copy it now** (it is shown only once).

## Step 3. Check you have all four

| # | What | Looks like |
|---|---|---|
| A | Supabase Project URL | `https://abcdefghij.supabase.co` |
| B | Supabase anon / publishable key | `eyJhbGciOi...` or `sb_publishable_...` |
| C | Expo Project ID | `1a2b3c4d-1234-5678-9abc-1234567890ab` |
| D | Expo access token | a long random code |

## Step 4. Put them into GitHub

1. Open **github.com/LordItachi4/uber4her-app**.
2. Click **Settings** (top bar of the repository) > **Secrets and variables** (left menu) > **Actions**.
3. Click **New repository secret** four times, once for each row below. Copy the **Name** exactly.

| Name | Secret (paste) |
|---|---|
| `EXPO_PUBLIC_SUPABASE_URL` | Value A |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | Value B |
| `EAS_PROJECT_ID` | Value C |
| `EXPO_TOKEN` | Value D |

## Step 5. Build the app

1. In the repository, click **Actions** > **Android app build** (left) > **Run workflow** > **Run workflow** (green button).
2. After about 2 minutes it shows a green tick. That means the build has been sent to Expo.
   (A red cross means a value is wrong; click it to read the message, which says which one.)
3. Go to **expo.dev** > your project > **Builds**. The build takes about 10–30 minutes on the free plan.
4. When it says **Finished**, open that page **on your Android phone** (or scan its QR code) and tap **Install**.
   Android will ask to allow installing from your browser. Allow it, then install.

From now on, every time the app changes, a new build starts by itself.

## Step 6. Make yourself the admin

1. Open the app on your phone and **Create account** with your own email. Confirm the email Supabase sends you.
2. In Supabase > **SQL Editor** > **New query**, paste this, put your email in, and click **Run**:
   ```sql
   update public.profiles set role = 'admin'
   where id = (select id from auth.users where email = 'you@example.com');
   ```
3. Close and reopen the app. You'll see the admin screens (Alerts, Drivers, Rides, Pricing).

## If something goes wrong

- **The Action shows "Android build skipped. Missing secrets"**: one of the four names in step 4 is misspelled or missing.
- **"Build settings are not ready"**: the message says which value has the wrong shape. Usually Value A has an extra
  part after `.supabase.co`, or the service_role key was used instead of the anon key.
- **Expo build fails with "slug" or "project"**: the Expo project's slug must be `uber4her-app`, and Value C must
  come from that same project.
- **You can't sign in after creating an account**: open the confirmation email first.
