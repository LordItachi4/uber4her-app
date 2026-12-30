import type { Session } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { router } from 'expo-router';
import { supabase, webTab } from './supabase';
import type { Profile } from './types';

type AuthState = {
  session: Session | null;
  profile: Profile | null;
  loading: boolean;
  /** Set when the profile could not be loaded (network or permission problem). */
  profileError: string | null;
  refreshProfile: () => Promise<void>;
  signOut: () => Promise<void>;
  /** Web only: opens the sign-in screen in this tab and leaves other tabs signed in. Undefined where it can't work. */
  switchAccount?: () => void;
};

let restarting = false;
let signingOut = false;
/** Loads the page again at `path` with an empty sign-in for this tab only. */
function restartTab(path: string) {
  if (!webTab || restarting) return;
  restarting = true;
  webTab.leave();
  window.location.assign(`${process.env.EXPO_BASE_URL ?? ''}${path}`);
}
export const switchAccount = webTab ? (path = '/') => restartTab(path) : undefined;

/**
 * Signs out and goes to `path`. On the web the tab also leaves its saved sign-in, so that signing in here as someone
 * else does not change the other tabs.
 */
export async function signOutTo(path: string) {
  signingOut = true;
  try {
    await supabase.auth.signOut();
  } finally {
    signingOut = false;
  }
  if (webTab) {
    // Without internet Supabase can fail to sign out and keep the sign-in. Never leave it behind after "Sign out".
    webTab.storage.removeItem(webTab.storageKey);
    restartTab(path);
  } else router.replace(path as never);
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [profileError, setProfileError] = useState<string | null>(null);

  const loadProfile = useCallback(async (s: Session | null) => {
    if (!s) {
      setProfile(null);
      return;
    }
    try {
      const { data, error } = await supabase.from('profiles').select('*').eq('id', s.user.id).maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('Your account profile was not found.');
      setProfileError(null);
      setProfile(data as Profile);
    } catch (e) {
      setProfile(null);
      setProfileError(e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e));
    }
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      setSession(data.session);
      await loadProfile(data.session);
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      // Signed out from another tab, or the sign-in ended: start again with an own, empty sign-in.
      // The public trip page needs no sign-in, so it stays open.
      if (event === 'SIGNED_OUT' && webTab && !signingOut) {
        const at = window.location.pathname;
        if (!/\/share\/?$/.test(at)) restartTab(/\/admin(\/|$)/.test(at) ? '/admin/sign-in' : '/');
      }
      setSession(s);
      // Defer the query so it does not run inside the auth callback.
      setTimeout(() => loadProfile(s), 0);
    });
    return () => sub.subscription.unsubscribe();
  }, [loadProfile]);

  const value: AuthState = {
    session,
    profile,
    loading,
    profileError,
    refreshProfile: () => loadProfile(session),
    signOut: () => signOutTo(webTab ? '/' : '/sign-in'),
    switchAccount: switchAccount && (() => switchAccount('/')),
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
