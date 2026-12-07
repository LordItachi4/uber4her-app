// Fare estimates in Namibian dollars, worked out from the distance between two Windhoek areas.
// Change the numbers here to set your prices. The driver confirms the final fare at the end of the trip.
export const FARE = {
  base: 25, // N$ flag fall
  perKm: 9, // N$ per km
  minimum: 50, // N$ lowest fare
  roadFactor: 1.3, // roads are longer than a straight line
  roundTo: 5, // round up to the nearest N$5
  minOfferShare: 0.7, // riders cannot offer less than 70% of the suggested fare
};
// The server applies the same prices and limit (supabase/migrations/003_minimum_offer.sql). Change both together.

// Approximate centre points of Windhoek areas and landmarks (good enough for an estimate).
export const AREAS: { name: string; lat: number; lng: number }[] = [
  { name: 'CBD / Independence Ave', lat: -22.57, lng: 17.0836 },
  { name: 'Academia', lat: -22.605, lng: 17.095 },
  { name: 'Auasblick', lat: -22.59, lng: 17.115 },
  { name: 'Avis', lat: -22.575, lng: 17.125 },
  { name: 'Brakwater', lat: -22.45, lng: 17.08 },
  { name: 'Dorado Park', lat: -22.535, lng: 17.045 },
  { name: 'Eros', lat: -22.553, lng: 17.095 },
  { name: 'Eros Airport', lat: -22.612, lng: 17.08 },
  { name: 'Grove Mall / Kleine Kuppe', lat: -22.615, lng: 17.085 },
  { name: 'Hochland Park', lat: -22.57, lng: 17.05 },
  { name: 'Hosea Kutako Airport', lat: -22.48, lng: 17.47 },
  { name: 'Katutura', lat: -22.52, lng: 17.06 },
  { name: 'Khomasdal', lat: -22.55, lng: 17.05 },
  { name: 'Klein Windhoek', lat: -22.565, lng: 17.1 },
  { name: 'Ludwigsdorf', lat: -22.58, lng: 17.11 },
  { name: 'Maerua Mall', lat: -22.59, lng: 17.09 },
  { name: 'NUST', lat: -22.565, lng: 17.075 },
  { name: 'Okuryangava', lat: -22.5, lng: 17.07 },
  { name: 'Olympia', lat: -22.595, lng: 17.095 },
  { name: 'Otjomuise', lat: -22.55, lng: 17.02 },
  { name: 'Pionierspark', lat: -22.595, lng: 17.07 },
  { name: 'Rocky Crest', lat: -22.565, lng: 17.03 },
  { name: 'UNAM main campus', lat: -22.61, lng: 17.06 },
  { name: 'Wanaheda', lat: -22.515, lng: 17.05 },
  { name: 'Windhoek North', lat: -22.55, lng: 17.08 },
];

export function findArea(name: string | null | undefined) {
  return AREAS.find((a) => a.name === name) ?? null;
}

export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.pow(Math.sin(dLat / 2), 2) + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.pow(Math.sin(dLng / 2), 2);
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function estimateFare(from: { lat: number; lng: number } | null, to: { lat: number; lng: number } | null) {
  if (!from || !to || ![from.lat, from.lng, to.lat, to.lng].every(Number.isFinite)) return null;
  const km = distanceKm(from, to) * FARE.roadFactor;
  const raw = Math.max(FARE.minimum, FARE.base + km * FARE.perKm);
  return { km: Math.round(km * 10) / 10, fare: Math.ceil(raw / FARE.roundTo) * FARE.roundTo };
}

export function minimumOffer(suggested: number | null | undefined) {
  return suggested ? Math.ceil(suggested * FARE.minOfferShare) : 1;
}

export const money = (n: number | null | undefined) => (n == null ? '–' : `N$${Number(n).toFixed(0)}`);
