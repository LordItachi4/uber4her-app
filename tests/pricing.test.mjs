// Unit tests for the pricing engine and negotiation rules.
// Run: npm test   (uses Node's built-in test runner; no extra packages)
// The expected numbers below are the same ones the database returns for the same inputs
// (supabase/tests/pricing-engine-test.sql), so app and server stay in step.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_PRICING, PLATFORM_MIN_FARE, adjustments, calculateFare, driverEarnings, minimumFare, quoteTrip, tripDistanceKm, validatePricingConfig } from '../src/pricing/engine.ts';
import { canDriverAccept, rankOffers, validateCounter, validatePassengerOffer } from '../src/pricing/negotiation.ts';

const cfg = DEFAULT_PRICING;
const minsFor = (km) => Math.round((km / cfg.avg_speed_kmh) * 60 * 100) / 100;
// Windhoek is UTC+2: 09:00Z = 11:00 local.
const TUE_1100 = new Date('2026-12-08T09:00:00Z'); // off-peak weekday
const TUE_0730 = new Date('2026-12-08T05:30:00Z'); // morning peak
const TUE_1300 = new Date('2026-12-08T11:00:00Z');
const SAT_2300 = new Date('2026-12-12T21:00:00Z'); // weekend night
const normal = { at: TUE_1100, openRequests: 2, onlineDrivers: 5 };
const fare = (km, market = normal) => calculateFare(cfg, km, minsFor(km), market);

test('Scenario 1: 2 km trip', () => {
  const q = fare(2);
  assert.equal(q.recommended, 45);
  assert.equal(q.minimum, 40); // flat short-trip minimum applies
  assert.equal(q.multiplier, 1);
});

test('Scenario 2: 5 km trip', () => {
  const q = fare(5);
  assert.equal(q.recommended, 75);
  assert.equal(q.minimum, 50);
});

test('Scenario 3: 10 km trip', () => {
  const q = fare(10);
  assert.equal(q.recommended, 130);
  assert.equal(q.minimum, 85);
});

test('Scenario 4: 20 km trip', () => {
  const q = fare(20);
  assert.equal(q.recommended, 240);
  assert.equal(q.minimum, 160);
});

test('Scenario 5: short trip in peak hours with high demand', () => {
  const q = fare(3, { at: TUE_0730, openRequests: 8, onlineDrivers: 4 });
  assert.deepEqual(q.adjustments.map((a) => a.reason), ['Peak hours', 'High demand']);
  assert.equal(q.multiplier, 1.32);
  assert.equal(q.recommended, 70);
  assert.equal(q.minimum, 40); // minimum is cost-based, not surged
});

test('Scenario 6: long trip during low demand', () => {
  const q = fare(25, { at: TUE_1300, openRequests: 1, onlineDrivers: 6 });
  assert.equal(q.multiplier, 0.95);
  assert.equal(q.recommended, 280);
  assert.equal(q.minimum, 195); // discount never touches the minimum
});

test('Dynamic pricing is capped at max_multiplier', () => {
  const q = fare(5, { at: SAT_2300, openRequests: 20, onlineDrivers: 1 });
  assert.equal(q.multiplier, cfg.max_multiplier);
});

test('Recommended fare is never below the minimum, even with the biggest discount', () => {
  const cheap = { ...cfg, min_multiplier: 0.5, low_demand_multiplier: 0.5 };
  const q = calculateFare(cheap, 2, minsFor(2), { at: TUE_1300, openRequests: 0, onlineDrivers: 10 });
  assert.ok(q.recommended >= q.minimum);
});

test('Time windows: night crosses midnight; weekend; highest single time factor wins', () => {
  assert.equal(adjustments(cfg, { at: new Date('2026-12-08T22:30:00Z'), openRequests: 1, onlineDrivers: 3 }).list[0].reason, 'Night'); // 00:30
  assert.equal(adjustments(cfg, { at: new Date('2026-12-12T10:00:00Z'), openRequests: 1, onlineDrivers: 3 }).list[0].reason, 'Weekend');
  assert.equal(adjustments(cfg, { at: new Date('2026-12-12T21:00:00Z'), openRequests: 1, onlineDrivers: 3 }).list[0].reason, 'Night'); // Sat 23:00: night 1.15 > weekend 1.05
});

test('Traffic setting lengthens duration and raises the per-minute part', () => {
  const heavy = { ...cfg, traffic_level: 'heavy' };
  const a = quoteTrip(cfg, { lat: -22.52, lng: 17.06 }, { lat: -22.59, lng: 17.09 }, normal);
  const b = quoteTrip(heavy, { lat: -22.52, lng: 17.06 }, { lat: -22.59, lng: 17.09 }, normal);
  assert.equal(a.distance_km, b.distance_km);
  assert.ok(b.duration_min > a.duration_min);
  assert.ok(b.recommended >= a.recommended);
});

test('Distance from points uses the road factor', () => {
  assert.equal(tripDistanceKm(cfg, { lat: -22.52, lng: 17.06 }, { lat: -22.59, lng: 17.09 }), 10.88);
});

test('Admin settings change prices without code changes', () => {
  const pricier = { ...cfg, base_fare: 30, min_fare: 60 };
  assert.equal(calculateFare(pricier, 2, minsFor(2), normal).minimum, 60);
  assert.ok(calculateFare(pricier, 5, minsFor(5), normal).recommended > fare(5).recommended);
});

// ---------- Negotiation ----------
const example = { recommended: 75, minimum: 55, max_offer: 225, max_counter: 150 }; // the spec's example

test('Scenario 7: passenger offers below the minimum are rejected with a clear message', () => {
  for (const amount of [35, 50]) {
    const r = validatePassengerOffer(example, amount);
    assert.equal(r.ok, false);
    assert.equal(r.code, 'below_minimum');
    assert.match(r.message, /lowest offer for this trip is N\$55/);
    assert.doesNotMatch(r.message, /cost|fuel|per km/i); // never reveals driver costs
  }
  assert.equal(validatePassengerOffer(example, 60).ok, true);
  assert.equal(validatePassengerOffer(example, 75).ok, true);
  assert.equal(validatePassengerOffer(example, 1000).code, 'above_maximum');
  assert.equal(validatePassengerOffer(example, 60, 5, 5).code, 'too_many_changes');
});

test('Scenario 8: driver submits a counteroffer', () => {
  assert.equal(validateCounter(example, 60, 70, null, 0, 3).ok, true);
  assert.equal(validateCounter(example, 60, 50, null, 0, 3).code, 'below_minimum');
  assert.equal(validateCounter(example, 60, 500, null, 0, 3).code, 'above_maximum');
  assert.equal(validateCounter(example, 60, 60, null, 0, 3).code, 'same_as_offer');
  assert.equal(validateCounter(example, 60, 70, null, 3, 3).code, 'too_many_counters');
});

test('Drivers are never forced below their own minimum', () => {
  assert.equal(canDriverAccept(example, 60, 80).ok, false);
  assert.equal(canDriverAccept(example, 60, 80).code, 'below_driver_minimum');
  assert.equal(validateCounter(example, 60, 75, 80, 0, 3).code, 'below_minimum');
  assert.equal(canDriverAccept(example, 60, 40).ok, true); // platform minimum still applies (55)
});

test('Scenario 9: passenger accepts a counteroffer; driver earnings after commission', () => {
  const counter = 70;
  assert.equal(validateCounter(example, 60, counter, null, 0, 3).ok, true);
  assert.equal(driverEarnings(cfg, counter), 63);
});

test('Scenario 10: multiple drivers compete; offers ranked by price then rating', () => {
  const offers = [
    { driver: 'Maria', amount: 75, rating: 4.9 },
    { driver: 'Hilma', amount: 70, rating: 4.6 },
    { driver: 'Selma', amount: 70, rating: 4.8 },
  ];
  assert.deepEqual(rankOffers(offers).map((o) => o.driver), ['Selma', 'Hilma', 'Maria']);
});

test('minimumFare: flat minimum vs cost floor', () => {
  assert.equal(minimumFare(cfg, 1, 2), 40);
  assert.equal(minimumFare(cfg, 10, minsFor(10)), 85);
});

test('Admin settings are checked before saving', () => {
  assert.deepEqual(validatePricingConfig(DEFAULT_PRICING), []);
  assert.match(validatePricingConfig({ ...DEFAULT_PRICING, commission_pct: 60 })[0], /commission_pct must be at most 50/);
  assert.match(validatePricingConfig({ ...DEFAULT_PRICING, min_multiplier: 1.2 })[0], /min_multiplier/);
  assert.match(validatePricingConfig({ ...DEFAULT_PRICING, night_start: '25:00' })[0], /night_start/);
  assert.match(validatePricingConfig({ ...DEFAULT_PRICING, base_fare: Number.NaN })[0], /base_fare must be a number/);
});

test('Fare floor: no price is ever below N$15', () => {
  assert.equal(PLATFORM_MIN_FARE, 15);
  // Even a config with every price at zero and the biggest discount cannot go under N$15.
  const cheap = { ...cfg, base_fare: 0, per_km: 0, per_min: 0, min_fare: 1, min_base: 0, min_per_km: 0, min_per_min: 0, round_to: 1, min_multiplier: 0.5, low_demand_multiplier: 0.5 };
  const lowDemand = { at: TUE_1100, openRequests: 0, onlineDrivers: 10 };
  for (const km of [0, 0.1, 0.5, 1]) {
    const q = calculateFare(cheap, km, minsFor(km), lowDemand);
    assert.ok(q.minimum >= 15, `minimum ${q.minimum} at ${km} km`);
    assert.ok(q.recommended >= 15, `recommended ${q.recommended} at ${km} km`);
  }
  assert.match(validatePricingConfig({ ...cfg, min_fare: 10 })[0], /min_fare must be at least 15/);
  assert.deepEqual(validatePricingConfig({ ...cfg, min_fare: 15 }), []);
  // A trip whose stored minimum is below the floor (or missing) still rejects anything under N$15.
  const weak = { recommended: 10, minimum: 1, max_offer: 100, max_counter: 100 };
  assert.equal(validatePassengerOffer(weak, 14).ok, false);
  assert.equal(validatePassengerOffer(weak, 15).ok, true);
  assert.equal(canDriverAccept(weak, 12, null).ok, false);
  assert.equal(validateCounter(weak, 20, 14, null, 0, 3).ok, false);
});
