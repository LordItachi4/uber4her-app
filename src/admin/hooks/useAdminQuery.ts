import { useCallback, useEffect, useRef, useState } from 'react';
import { errorText } from '../../lib/supabase';

export type QueryState<T> = { data: T | undefined; loading: boolean; error: string | null; retry: () => void };

/**
 * Runs an admin database call and tracks loading and error states.
 * `key` re-runs the call when it changes (for example the session token after MFA).
 * Pass `enabled: false` to wait (for example until the user is signed in).
 */
export function useAdminQuery<T>(fn: () => Promise<T>, key: unknown[], enabled = true): QueryState<T> {
  const [data, setData] = useState<T>();
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  // Forget the old answer when the key changes (another user signs in), so it is never shown for the new one.
  useEffect(() => setData(undefined), [enabled, ...key]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    let live = true;
    setLoading(true);
    setError(null);
    fnRef
      .current()
      .then((d) => live && setData(d))
      .catch((e) => live && setError(errorText(e)))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, tick, ...key]);

  const retry = useCallback(() => setTick((n) => n + 1), []);
  return { data, loading, error, retry };
}
