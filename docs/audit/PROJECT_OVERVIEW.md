# Project overview

_Audit date: 16 December 2026. Written during Phase 1 (audit). No code was changed._

## What this project is

A ride-hailing service for **Windhoek, Namibia**, built around women's safety:
women riders, women drivers, verified drivers, live tracking, SOS and inDrive-style fare
negotiation. All prices are in **Namibian dollars (N$)**. Working name: "Women-only rides"
(placeholder; `src/lib/config.ts`, `app.json`).

## Where everything lives

| Place | What it holds | Status |
|---|---|---|
| `lorditachi4/uber4her-app` (GitHub, **public**) | The real app: Expo / React Native source, Supabase SQL, tests, CI | Main codebase |
| `lorditachi4/uber4her-demo` (GitHub, public, GitHub Pages) | Built web pages only: a demo with sample data (`/`) and a live web build of the real app (`/app/`) that talks to the production database | Generated output, no source |
| Supabase project (eu-west-1, Postgres 17) | Production database, login, realtime, file storage | Live, migrations 001–008 applied, 009 not yet |
| Expo / EAS (owner `veya_mobilities`) | Android build service | Configured, build status not verifiable from here |
| Project files: `mvp/` | A WhatsApp-dispatch pilot (`booking.html` + `OPERATIONS.md`) | Separate, manual pilot; not connected to the app |
| Project files: `fare-research/` | Method and empty dataset for Yango / inDrive fare research | 0 data points so far |
| Project files: `app/PRICING.md`, `app/ANDROID-SETUP.md` | Copies of the repo docs (`PRICING.md` is the PR 1 version with the N$15 floor) | Copies, not a second source of truth |

Note: the demo repo's README says "the app's source code is kept in a separate private
repository", but `uber4her-app` is **public**. See SECURITY_AUDIT.md (S-16).

## Product requirements and their status

These are the requirements from the project directive. "Status" is what the code actually
does today (details in CURRENT_IMPLEMENTATION.md).

| Requirement | Status |
|---|---|
| Women riders and drivers only | Self-declaration checkbox at sign-up; drivers checked in person by admin. Not verifiable by the system. |
| Night-time service, 18:00–06:00 | **Not implemented.** Nothing restricts booking hours. The pricing engine has its own "night" window (22:00–05:00) for a multiplier only. |
| Verified drivers | Implemented in the database: document expiry dates, age 21+, police clearance < 6 months, selfie, admin approval. Documents other than the selfie are not uploaded. |
| Live tracking | Driver location while the app is open (foreground only). |
| SOS | Partial: logs an incident and pushes to admins, offers police call. Has a false-confirmation bug and a placeholder support number. |
| Scheduled rides | **Broken:** "later" is free text in the notes; the ride is broadcast to drivers immediately. |
| Fare negotiation | Implemented server-side (quotes, minimums, counters, locked agreed fare, audit trail). |
| Payments | Cash / EFT / e-wallet recorded manually; driver confirms receipt. No payment processing. |

## Legal and business items to validate (not software, but blocking launch)

- Whether a women-only service is lawful under Namibian anti-discrimination law (Constitution
  Art. 10) and transport licensing, and how to word it (e.g. "women-first", opt-in).
- Exact permit requirements with the Ministry of Works and Transport / NaTIS
  (`mvp/OPERATIONS.md` notes platforms became liable for unpermitted drivers in March 2026).
- Data protection: the app stores national ID numbers, phone numbers and location history.
  A privacy policy, terms of use and a retention policy are needed before real users.
- OpenStreetMap tile and Photon search fair-use limits for a commercial service.

## Rules for this project (from the directive)

One task at a time; inspect before changing; no rewrites of working code; no duplicate
components or tables; explain decisions first; security over speed; no unnecessary
dependencies; every task uses the TASK / OBJECTIVE / FILES / IMPLEMENTATION / SECURITY /
TESTING / ACCEPTANCE CRITERIA / RESULT format; prices in N$ only; minimum fare N$15;
all pricing enforced server-side.

## Related documents

- CURRENT_IMPLEMENTATION.md: what exists and what works, feature by feature
- SYSTEM_ARCHITECTURE.md: the real technology stack and how the parts talk
- DATABASE_DESIGN.md: tables, rules and functions
- SECURITY_AUDIT.md: vulnerabilities with severity, impact, fix and test
- DEVELOPMENT_ROADMAP.md: phases, recommended order and the next task
- Existing: `README.md`, `docs/PRICING.md`, `docs/ANDROID-SETUP.md`
