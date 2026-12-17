import { useEffect, useRef } from 'react';
import { supabase } from '../../lib/supabase';

/** Calls refresh 1.5 s after any change to the given tables (realtime), so lists stay current. */
export function useTableRefresh(name: string, tables: string[], refresh: () => void) {
  const fn = useRef(refresh);
  fn.current = refresh;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(() => fn.current(), 1500);
    };
    let ch = supabase.channel(name);
    for (const table of tables) ch = ch.on('postgres_changes', { event: '*', schema: 'public', table }, soon);
    ch.subscribe();
    return () => {
      clearTimeout(timer);
      supabase.removeChannel(ch);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name]);
}
