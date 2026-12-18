// Her own driver row, loaded once for the whole driver section and kept live (moved unchanged from the
// old src/app/driver/index.tsx). Reads only her own row: RLS "driver reads own" on public.drivers.
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useAuth } from '../../lib/auth';
import { supabase } from '../../lib/supabase';
import type { Driver } from '../../lib/types';

type DriverState = {
  /** undefined while loading, null when she has not applied yet. */
  driver: Driver | null | undefined;
  reload: () => Promise<void>;
};

const Ctx = createContext<DriverState>({ driver: undefined, reload: async () => {} });

export function DriverProvider({ children }: { children: ReactNode }) {
  const { profile } = useAuth();
  const [driver, setDriver] = useState<Driver | null | undefined>(undefined);
  const id = profile?.id;

  const reload = useCallback(async () => {
    if (!id) return;
    const { data } = await supabase.from('drivers').select('*').eq('id', id).maybeSingle();
    setDriver((data as Driver) ?? null);
  }, [id]);

  useEffect(() => {
    if (!id) return;
    reload();
    const ch = supabase
      .channel('me-driver')
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'drivers', filter: `id=eq.${id}` }, (pl) =>
        setDriver(pl.new as Driver),
      )
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [reload, id]);

  return <Ctx.Provider value={{ driver, reload }}>{children}</Ctx.Provider>;
}

export const useDriver = () => useContext(Ctx);

/** Documents that stop her from driving when expired (driver_is_eligible in the database). */
export const DRIVING_DOCS = [
  { key: 'licence_expiry', label: "Driver's licence" },
  { key: 'prdp_expiry', label: 'PrDP' },
  { key: 'permit_expiry', label: 'Passenger transport permit' },
  { key: 'roadworthy_expiry', label: 'Roadworthy / licence disc' },
  { key: 'insurance_expiry', label: 'Passenger insurance' },
] as const satisfies readonly { key: keyof Driver; label: string }[];

export function expiringSoon(driver: Driver) {
  return DRIVING_DOCS.filter((d) => driver[d.key] && new Date(driver[d.key]!).getTime() - Date.now() < 30 * 864e5);
}
