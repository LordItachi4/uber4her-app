import * as Location from 'expo-location';
import { MAP_CENTER } from './config';
import { DEMO } from './supabase';

export async function currentPosition(): Promise<{ lat: number; lng: number; accuracy?: number | null } | null> {
  if (DEMO) return { lat: MAP_CENTER.lat - 0.006, lng: MAP_CENTER.lng + 0.004, accuracy: 15 };
  const { status } = await Location.requestForegroundPermissionsAsync();
  if (status !== 'granted') return null;
  const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
  return { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy ?? null };
}

// The same, but gives up after `ms` (SOS must not wait long for a GPS fix). Never throws.
export async function quickPosition(ms = 5000) {
  const timeout = new Promise<null>((done) => setTimeout(() => done(null), ms));
  return Promise.race([currentPosition().catch(() => null), timeout]);
}

// A position for going online (Task D3), or the reason there is none, so the app can say how to fix it.
export type Fix =
  | { ok: true; lat: number; lng: number; accuracy: number | null }
  | { ok: false; reason: 'denied' | 'no_fix'; canAskAgain: boolean };
export async function getFix(ms = 15000): Promise<Fix> {
  if (DEMO) {
    // Screenshots of the failure sheet: globalThis.__demoFix = 'denied' or 'no_fix' in the browser.
    const f = (globalThis as { __demoFix?: 'denied' | 'no_fix' }).__demoFix;
    if (f) return { ok: false, reason: f, canAskAgain: false };
    return { ok: true, lat: MAP_CENTER.lat - 0.006, lng: MAP_CENTER.lng + 0.004, accuracy: 15 };
  }
  try {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') return { ok: false, reason: 'denied', canAskAgain: perm.canAskAgain };
    const timeout = new Promise<null>((done) => setTimeout(() => done(null), ms));
    const pos = await Promise.race([Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }), timeout]);
    if (!pos) return { ok: false, reason: 'no_fix', canAskAgain: true };
    return { ok: true, lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy ?? null };
  } catch {
    return { ok: false, reason: 'no_fix', canAskAgain: true };
  }
}

// Calls back with the driver's position about every 10 seconds or 30 metres. Returns a stop function.
export async function watchPosition(cb: (p: { lat: number; lng: number; accuracy: number | null }) => void): Promise<() => void> {
  if (DEMO) return () => {}; // the demo backend moves the demo driver itself
  const { status } = await Location.requestForegroundPermissionsAsync();
  if (status !== 'granted') return () => {};
  const sub = await Location.watchPositionAsync(
    { accuracy: Location.Accuracy.High, timeInterval: 10000, distanceInterval: 30 },
    (pos) => cb({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy ?? null }),
  );
  return () => sub.remove();
}

export function mapsLink(lat: number | null, lng: number | null, text: string) {
  const q = lat != null && lng != null ? `${lat},${lng}` : encodeURIComponent(`${text}, Windhoek, Namibia`);
  return `https://www.google.com/maps/dir/?api=1&destination=${q}`;
}
