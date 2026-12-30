// Web only: lets each browser tab be signed in as a different person.
//
// A browser shares localStorage between all tabs, so with ONE saved sign-in, signing in or out in one tab changed
// every other tab. Now each sign-in is saved under its own key (a "slot"):
//   - sessionStorage (one per tab) remembers which slot this tab uses, so a reload keeps the same person;
//   - localStorage holds the sign-ins, so closing the browser does not sign anyone out;
//   - LAST names the newest sign-in. A new tab opens with that one, as before.
// Tabs opened from the same sign-in share its slot on purpose: Supabase replaces the refresh token each time it is
// used, so two separate copies of one sign-in would end up signing each other out.
//
// A slot is chosen once, when the page loads, because the Supabase client is tied to one key. Moving to another slot
// therefore means loading the page again (see restartTab in auth.tsx).

export type KeyValue = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

const TAB_SLOT = 'uber4her.tab-slot';
const DAY = 24 * 60 * 60;

const newSlot = () => Math.random().toString(36).slice(2, 12) + Date.now().toString(36);

/** The default Supabase key (slot '') is kept, so people already signed in stay signed in after the update. */
const keyFor = (base: string, slot: string) => (slot ? `${base}.${slot}` : base);

/** Forgets sign-ins that no new tab would open and that nobody has used for a day. */
function forgetUnused(local: KeyValue, base: string, keep: string[], nowSeconds: number) {
  const keys = Array.from({ length: local.length }, (_, i) => local.key(i)).filter(
    (k): k is string => k !== null && (k === base || k.startsWith(`${base}.`)) && !keep.includes(k),
  );
  for (const k of keys) {
    let expires = 0;
    try {
      expires = Number(JSON.parse(local.getItem(k) ?? '')?.expires_at) || 0;
    } catch {
      // Unreadable: remove it.
    }
    if (expires + DAY < nowSeconds) local.removeItem(k);
  }
}

export function openTabSession(local: KeyValue, tab: KeyValue, base: string, nowSeconds = Date.now() / 1000) {
  const lastKey = `${base}:last`;
  const last = local.getItem(lastKey) ?? '';
  let slot = tab.getItem(TAB_SLOT);
  if (slot === null) {
    // New tab: open as the newest sign-in. If nobody is signed in, take an own slot, so that signing in here
    // does not also sign in the other tabs that are waiting at the sign-in screen.
    slot = local.getItem(keyFor(base, last)) ? last : newSlot();
    tab.setItem(TAB_SLOT, slot);
  }
  const storageKey = keyFor(base, slot);
  forgetUnused(local, base, [storageKey, keyFor(base, last)], nowSeconds);

  return {
    storageKey,
    storage: {
      getItem: (k: string) => local.getItem(k),
      setItem: (k: string, v: string) => {
        // Nothing saved yet means a new sign-in, not a token refresh: new tabs now open as this person.
        if (k === storageKey && local.getItem(k) === null) local.setItem(lastKey, slot);
        local.setItem(k, v);
      },
      removeItem: (k: string) => local.removeItem(k),
    },
    /** Gives this tab an empty slot, without signing anyone out. Takes effect when the page loads again. */
    leave: () => tab.setItem(TAB_SLOT, newSlot()),
  };
}
