// Totals of her completed trips, counted on the phone from her own ride rows (the same sums the old
// driver screen showed). driver_earnings on each ride is set by the server when the rider chooses her
// (choose_offer). Step D7 replaces these with a server function so the figures come from one place.
import type { Ride } from '../lib/types';

export const kept = (r: Ride) => Number(r.driver_earnings ?? r.fare ?? 0);
const sum = (list: Ride[]) => list.reduce((t, r) => t + kept(r), 0);

export function todayTotals(done: Ride[], now = new Date()) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const list = done.filter((r) => new Date(r.created_at) >= start);
  return { trips: list.length, kept: sum(list) };
}

export function lastDaysTotals(done: Ride[], days: number, now = Date.now()) {
  const list = done.filter((r) => new Date(r.created_at).getTime() >= now - days * 864e5);
  return { trips: list.length, kept: sum(list) };
}

export function unpaidTotals(done: Ride[]) {
  const list = done.filter((r) => !r.paid);
  return { trips: list.length, kept: sum(list) };
}
