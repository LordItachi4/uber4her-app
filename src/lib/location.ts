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

// Calls back with the driver's position about every 10 seconds. Returns a stop function.
export async function watchPosition(cb: (p: { lat: number; lng: number }) => void): Promise<() => void> {
  if (DEMO) return () => {}; // the demo backend moves the demo driver itself
  const { status } = await Location.requestForegroundPermissionsAsync();
  if (status !== 'granted') return () => {};
  const sub = await Location.watchPositionAsync(
    { accuracy: Location.Accuracy.High, timeInterval: 10000, distanceInterval: 30 },
    (pos) => cb({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
  );
  return () => sub.remove();
}

export function mapsLink(lat: number | null, lng: number | null, text: string) {
  const q = lat != null && lng != null ? `${lat},${lng}` : encodeURIComponent(`${text}, Windhoek, Namibia`);
  return `https://www.google.com/maps/dir/?api=1&destination=${q}`;
}
