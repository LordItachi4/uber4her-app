import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from './config';
import { demoClient } from './demo';
import { openTabSession } from './tabSession';

// Web preview runs on an in-memory demo backend with sample data.
export const DEMO = process.env.EXPO_PUBLIC_DEMO === '1';

// Web: each tab can be signed in as a different person. Null on phones, in the demo, and when the browser blocks storage.
function openWebTab() {
  if (Platform.OS !== 'web' || DEMO || typeof window === 'undefined' || !SUPABASE_URL) return null;
  try {
    // The same key Supabase uses by default, so nobody already signed in is signed out by the update.
    return openTabSession(window.localStorage, window.sessionStorage, `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`);
  } catch {
    return null;
  }
}
export const webTab = openWebTab();

const realClient = () => createClient(SUPABASE_URL || 'https://example.supabase.co', SUPABASE_ANON_KEY || 'missing', {
  auth: {
    storage: Platform.OS === 'web' ? webTab?.storage : AsyncStorage,
    ...(webTab ? { storageKey: webTab.storageKey } : {}),
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

export const supabase = DEMO ? (demoClient as unknown as ReturnType<typeof realClient>) : realClient();

export const isConfigured = DEMO || Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

// Only refresh the session while the app is in the foreground.
if (Platform.OS !== 'web' && !DEMO) {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') supabase.auth.startAutoRefresh();
    else supabase.auth.stopAutoRefresh();
  });
}

export function errorText(e: unknown): string {
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message);
  return 'Something went wrong. Please try again.';
}
