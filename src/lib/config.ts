// App-wide settings. Change these before launch.
export const BRAND = 'Women-only rides'; // placeholder until the final name is picked
export const CITY = 'Windhoek';
export const MAP_CENTER = { lat: -22.5609, lng: 17.0658 }; // Windhoek
export const EMERGENCY_NUMBER = '10111'; // Namibian Police
// Support WhatsApp number, digits only (e.g. '26481...'). Empty = no support line yet: the app hides every
// "WhatsApp support" button and offers the police number instead (Task D2). Never ship a made-up number.
export const ADMIN_WHATSAPP = '';
// Where a trip share link opens (Task D2): the public share page of the live web app.
export const SHARE_URL = process.env.EXPO_PUBLIC_SHARE_URL ?? 'https://lorditachi4.github.io/uber4her-demo/app/share/';
// Fare prices are in src/lib/fares.ts

// Filled in from .env (see README). These are safe to ship in the app.
export const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
export const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';
