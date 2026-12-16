// Negotiation rules shared by the app, the demo backend and the tests.
// The database enforces the same rules (supabase/migrations/004_pricing_engine.sql).
// Messages never reveal driver operating costs: they only state the allowed amount.

export type Check = { ok: true } | { ok: false; code: string; message: string };
const ok: Check = { ok: true };
const no = (code: string, message: string): Check => ({ ok: false, code, message });
const n$ = (v: number) => `N$${Math.round(v)}`;

import { PLATFORM_MIN_FARE } from './engine.ts';

type Q = { recommended: number; minimum: number; max_offer: number; max_counter: number };

// Rider's offer (new booking or a change while waiting).
// The lowest price allowed on a trip: its quoted minimum, never below the N$15 platform floor.
export function tripMinimum(q: Pick<Q, 'minimum'>) {
  return Math.max(q.minimum, PLATFORM_MIN_FARE);
}

export function validatePassengerOffer(q: Q, amount: number, changesSoFar = 0, maxChanges = Infinity): Check {
  if (!Number.isFinite(amount) || amount <= 0) return no('invalid_amount', 'Enter your offer in N$.');
  if (amount < tripMinimum(q))
    return no(
      'below_minimum',
      `Your offer is too low. The lowest offer for this trip is ${n$(tripMinimum(q))}. This minimum keeps trips fair and safe for drivers.`,
    );
  if (amount > q.max_offer) return no('above_maximum', `The highest offer for this trip is ${n$(q.max_offer)}.`);
  if (changesSoFar >= maxChanges) return no('too_many_changes', 'You have changed your offer the maximum number of times.');
  return ok;
}

// The amount a driver will work for: the platform minimum or her own minimum, whichever is higher.
export function driverFloor(q: Q, driverMin: number | null | undefined) {
  return Math.max(tripMinimum(q), driverMin ?? 0);
}

// Driver accepts the rider's price as it is.
export function canDriverAccept(q: Q, offered: number, driverMin: number | null | undefined): Check {
  const floor = driverFloor(q, driverMin);
  if (offered < floor) return no('below_driver_minimum', `This offer is below your minimum of ${n$(floor)}. Send a counteroffer or pass.`);
  return ok;
}

// Driver proposes a different price.
export function validateCounter(q: Q, offered: number, amount: number, driverMin: number | null | undefined, countersSoFar: number, maxCounters: number): Check {
  if (!Number.isFinite(amount) || amount <= 0) return no('invalid_amount', 'Enter your price in N$.');
  const floor = driverFloor(q, driverMin);
  if (amount < floor) return no('below_minimum', `Your price must be at least ${n$(floor)}.`);
  if (amount > q.max_counter) return no('above_maximum', `The highest counteroffer for this trip is ${n$(q.max_counter)}.`);
  if (amount === offered) return no('same_as_offer', 'That is the rider’s price. Use Accept instead.');
  if (countersSoFar >= maxCounters) return no('too_many_counters', 'You have sent the maximum number of counteroffers for this ride.');
  return ok;
}

export type OfferStatus = 'pending' | 'chosen' | 'declined' | 'withdrawn' | 'rejected';

// Pick the best offer for display: lowest price first, then highest-rated driver.
export function rankOffers<T extends { amount: number; rating?: number | null }>(offers: T[]) {
  return [...offers].sort((a, b) => a.amount - b.amount || (b.rating ?? 0) - (a.rating ?? 0));
}
