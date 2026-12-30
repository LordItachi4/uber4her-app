// Unit tests for separate sign-ins per browser tab (src/lib/tabSession.ts). Run: npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openTabSession } from '../src/lib/tabSession.ts';

const BASE = 'sb-test-auth-token';
const NOW = 1_800_000_000;
const store = (init = {}) => {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    key: (i) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
  };
};
const person = (who, expires_at = NOW + 3600) => JSON.stringify({ who, expires_at });
const open = (local, tab) => openTabSession(local, tab, BASE, NOW);
const who = (t) => JSON.parse(t.storage.getItem(t.storageKey) ?? 'null')?.who ?? null;
const signIn = (t, name) => t.storage.setItem(t.storageKey, person(name));

test('someone already signed in before the update stays signed in', () => {
  const t = open(store({ [BASE]: person('rider') }), store());
  assert.equal(t.storageKey, BASE);
  assert.equal(who(t), 'rider');
});

test('three tabs waiting at sign-in can hold three people, also after a reload', () => {
  const local = store();
  const tabs = ['rider', 'driver', 'admin'].map((name) => ({ name, tab: store() }));
  const opened = tabs.map(({ tab }) => open(local, tab));
  tabs.forEach(({ name }, i) => signIn(opened[i], name));
  for (const { name, tab } of tabs) assert.equal(who(open(local, tab)), name);
});

test('a new tab opens as the newest sign-in, and a token refresh does not change that', () => {
  const local = store();
  const a = open(local, store());
  const b = open(local, store());
  signIn(a, 'rider');
  signIn(b, 'driver');
  signIn(a, 'rider'); // refresh
  const c = open(local, store());
  assert.equal(who(c), 'driver');
  assert.equal(c.storageKey, b.storageKey); // shares it, so refresh tokens stay in step
});

test('leaving a sign-in keeps it for the other tabs', () => {
  const local = store();
  const a = open(local, store());
  signIn(a, 'rider');
  const tabB = store();
  open(local, tabB).leave();
  const b = open(local, tabB);
  assert.equal(who(b), null);
  signIn(b, 'driver');
  assert.equal(who(a), 'rider');
});

test('unused sign-ins are forgotten after a day; the newest and other data are kept', () => {
  const old = person('x', NOW - 2 * 24 * 3600);
  const local = store({ [`${BASE}.a`]: old, [`${BASE}.b`]: old, [`${BASE}.c`]: person('y'), [`${BASE}:last`]: 'b', other: 'keep' });
  assert.equal(who(open(local, store())), 'x');
  assert.equal(local.getItem(`${BASE}.a`), null);
  assert.ok(local.getItem(`${BASE}.c`));
  assert.equal(local.getItem('other'), 'keep');
});
