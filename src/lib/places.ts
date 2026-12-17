// Find places in Windhoek by street name or landmark.
// Phones search OpenStreetMap through Photon (photon.komoot.io): free, no key, fair use only.
// If that fails (or in the web preview, which cannot reach the internet) we search a built-in list.
import { AREAS, distanceKm } from './fares';
import { DEMO } from './supabase';

// The public web demo can reach the internet, so it searches all streets too; the private preview cannot.
const ONLINE = !DEMO || process.env.EXPO_PUBLIC_REAL_MAP === '1';

// street: the street or landmark without a house number. Drivers see it before a rider chooses them.
export type Place = { name: string; detail: string; lat: number; lng: number; street?: string };

// Windhoek area covered by search (west, south, east, north). Includes Hosea Kutako Airport.
const BBOX = '16.95,-22.70,17.50,-22.40';

// Well-known landmarks with approximate positions (used offline and in the preview).
export const LANDMARKS: Place[] = [
  { name: 'Maerua Mall', detail: 'Robert Mugabe Ave, Olympia', lat: -22.5905, lng: 17.0905 },
  { name: 'Grove Mall of Namibia', detail: 'Kleine Kuppe', lat: -22.6155, lng: 17.0855 },
  { name: 'Wernhil Park Mall', detail: 'Mandume Ndemufayo Ave, CBD', lat: -22.5695, lng: 17.0805 },
  { name: 'Post Street Mall', detail: 'CBD', lat: -22.5685, lng: 17.0835 },
  { name: 'Independence Memorial Museum', detail: 'Robert Mugabe Ave, CBD', lat: -22.5675, lng: 17.0875 },
  { name: 'Christuskirche', detail: 'Robert Mugabe Ave, CBD', lat: -22.5685, lng: 17.0885 },
  { name: 'Zoo Park', detail: 'Independence Ave, CBD', lat: -22.5705, lng: 17.0845 },
  { name: 'Windhoek Central Hospital', detail: 'Florence Nightingale St, Windhoek West', lat: -22.5655, lng: 17.0735 },
  { name: 'Katutura Intermediate Hospital', detail: 'Independence Ave, Katutura', lat: -22.5345, lng: 17.0635 },
  { name: 'Mediclinic Windhoek', detail: 'Heliodoor St, Eros', lat: -22.5555, lng: 17.0945 },
  { name: 'Lady Pohamba Private Hospital', detail: 'Dr Kenneth Kaunda St, Klein Windhoek', lat: -22.5625, lng: 17.1005 },
  { name: 'University of Namibia (UNAM)', detail: 'Mandume Ndemufayo Ave, Pionierspark', lat: -22.6105, lng: 17.0585 },
  { name: 'NUST', detail: 'Storch St, Windhoek Central', lat: -22.5645, lng: 17.0755 },
  { name: 'Single Quarters Market', detail: 'Katutura', lat: -22.5285, lng: 17.0595 },
  { name: 'Oshetu Community Market', detail: 'Katutura', lat: -22.5225, lng: 17.0545 },
  { name: 'Windhoek Country Club', detail: 'Western Bypass', lat: -22.6185, lng: 17.0745 },
  { name: 'Eros Airport', detail: 'Aviation Rd', lat: -22.6125, lng: 17.0805 },
  { name: 'Hosea Kutako International Airport', detail: 'B6, 45 km east of Windhoek', lat: -22.4805, lng: 17.4705 },
  { name: 'Hage Geingob Stadium', detail: 'Olympia', lat: -22.5975, lng: 17.0935 },
  { name: 'Sam Nujoma Stadium', detail: 'Katutura', lat: -22.5235, lng: 17.0665 },
  { name: 'Windhoek Showgrounds', detail: 'Jan Jonker Rd', lat: -22.5765, lng: 17.0885 },
  { name: 'Katutura Police Station', detail: 'Katutura', lat: -22.5305, lng: 17.0625 },
  { name: 'Windhoek Main Police Station', detail: 'Bahnhof St, CBD', lat: -22.5655, lng: 17.0815 },
  { name: 'Windhoek Railway Station', detail: 'Bahnhof St', lat: -22.5625, lng: 17.0825 },
  ...AREAS.map((a) => ({ name: a.name, detail: 'Area', lat: a.lat, lng: a.lng })),
];

function localSearch(q: string): Place[] {
  // Every word typed must appear, in any order ("katutura hosp" finds Katutura Intermediate Hospital).
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return LANDMARKS.filter((p) => {
    const text = `${p.name} ${p.detail}`.toLowerCase();
    return words.every((w) => text.includes(w));
  }).slice(0, 12);
}

type PhotonFeature = {
  geometry: { coordinates: [number, number] };
  properties: { name?: string; street?: string; housenumber?: string; district?: string; locality?: string; city?: string; osm_value?: string };
};

function fromPhoton(f: PhotonFeature): Place {
  const p = f.properties;
  const street = [p.street, p.housenumber].filter(Boolean).join(' ');
  const name = p.name ?? street ?? 'Unnamed place';
  const detail = [p.name ? street : '', p.district ?? p.locality, p.city].filter(Boolean).join(', ');
  return { name, detail, lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0], street: p.street ?? (p.housenumber ? undefined : p.name) };
}

export async function searchPlaces(q: string): Promise<Place[]> {
  const local = localSearch(q);
  if (!ONLINE || q.trim().length < 3) return local;
  try {
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&bbox=${BBOX}&limit=10&lang=en`;
    const res = await fetch(url);
    if (!res.ok) return local;
    const json = (await res.json()) as { features: PhotonFeature[] };
    const remote = json.features.map(fromPhoton);
    const seen = new Set(local.map((p) => p.name.toLowerCase()));
    return [...local.slice(0, 3), ...remote.filter((p) => !seen.has(p.name.toLowerCase()))];
  } catch {
    return local;
  }
}

// Name the spot under a pin (map tap or GPS).
export async function describePoint(lat: number, lng: number): Promise<Place> {
  const nearest = [...LANDMARKS].sort((a, b) => distanceKm({ lat, lng }, a) - distanceKm({ lat, lng }, b))[0];
  const fallback: Place = { name: `Pin near ${nearest.name}`, detail: `${lat.toFixed(5)}, ${lng.toFixed(5)}`, lat, lng, street: `Near ${nearest.name}` };
  if (!ONLINE) return fallback;
  try {
    const res = await fetch(`https://photon.komoot.io/reverse?lon=${lng}&lat=${lat}&lang=en&limit=1`);
    const json = (await res.json()) as { features: PhotonFeature[] };
    const f = json.features[0];
    // A pin is a precise spot (often a home), so drivers get the street only, never the building name.
    return f ? { ...fromPhoton(f), lat, lng, street: f.properties.street ?? fallback.street } : fallback;
  } catch {
    return fallback;
  }
}

// The street or landmark shown to drivers before they are chosen: no house number, at most 80 characters.
export function streetOf(p: Place): string | null {
  const landmark = LANDMARKS.some((l) => l.name === p.name && l.lat === p.lat && l.lng === p.lng);
  const s = (landmark ? p.name : p.street ?? '').replace(/^My location:\s*/, '').replace(/\b\d+[a-zA-Z]?\b/g, '').replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, 80) : null;
}

// The listed area closest to a point, shown to drivers as a short summary.
export function nearestArea(p: { lat: number; lng: number }) {
  return [...AREAS].sort((a, b) => distanceKm(p, a) - distanceKm(p, b))[0].name;
}
