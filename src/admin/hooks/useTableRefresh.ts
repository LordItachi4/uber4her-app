import { useEffect, useRef } from 'react';
import { supabase } from '../../lib/supabase';

/** Tables that have a change signal (017_admin_live.sql). */
export type SignalTopic = 'rides' | 'ride_offers' | 'drivers' | 'profiles' | 'incidents';

/**
 * Calls onChange when one of the given tables changes. Since Task A7 admins cannot read those tables directly, so
 * this listens (realtime) to admin_signals, a table that only says "rides changed at 21:40", never the row itself.
 * Driver position updates are not signalled; pages that show positions also refresh on a timer.
 * Returns a function that stops listening.
 */
export function listenToSignals(name: string, topics: SignalTopic[], onChange: () => void) {
  const ch = supabase
    .channel(name)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'admin_signals' }, (p: { new?: { topic?: string } }) => {
      if (!p.new?.topic || topics.includes(p.new.topic as SignalTopic)) onChange();
    })
    .subscribe();
  return () => {
    supabase.removeChannel(ch);
  };
}

/** Calls refresh 1.5 s after any change to the given tables, so lists stay current. */
export function useTableRefresh(name: string, tables: SignalTopic[], refresh: () => void) {
  const fn = useRef(refresh);
  fn.current = refresh;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(() => fn.current(), 1500);
    };
    const stop = listenToSignals(name, tables, soon);
    return () => {
      clearTimeout(timer);
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name]);
}
