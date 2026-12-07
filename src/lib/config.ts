// App-wide settings. Change these before launch.
export const BRAND = 'Women-only rides'; // placeholder until the final name is picked
export const CITY = 'Windhoek';
export const MAP_CENTER = { lat: -22.5609, lng: 17.0658 }; // Windhoek
export const EMERGENCY_NUMBER = '10111'; // Namibian Police
export const ADMIN_WHATSAPP = '264810000000'; // your support number, digits only
export const FARE_NOTE = 'In-town trips from N$60. The driver confirms the fare before you start.';

// Filled in from .env (see README). These are safe to ship in the app.
export const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
export const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';
