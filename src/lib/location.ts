import * as Location from 'expo-location';

export async function currentPosition(): Promise<{ lat: number; lng: number } | null> {
  const { status } = await Location.requestForegroundPermissionsAsync();
  if (status !== 'granted') return null;
  const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
  return { lat: pos.coords.latitude, lng: pos.coords.longitude };
}

export function mapsLink(lat: number | null, lng: number | null, text: string) {
  const q = lat != null && lng != null ? `${lat},${lng}` : encodeURIComponent(`${text}, Windhoek, Namibia`);
  return `https://www.google.com/maps/dir/?api=1&destination=${q}`;
}
