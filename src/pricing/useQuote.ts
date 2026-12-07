// App-side helpers that talk to the pricing API (Supabase RPCs) and keep the config live.
import { useEffect, useRef, useState } from 'react';
import { errorText, supabase } from '../lib/supabase';
import { DEFAULT_PRICING, type Adjustment, type PricingConfig } from './engine';

export type FareQuote = {
  id: string;
  distance_km: number;
  duration_min: number;
  multiplier: number;
  adjustments: Adjustment[];
  recommended: number;
  minimum: number;
  max_offer: number;
  max_counter: number;
  config_version: number;
  expires_at: string;
};

type Point = { lat: number; lng: number } | null;

// Ask the server for a price whenever pickup or drop-off changes. Re-quotes when the quote expires.
export function useQuote(from: Point, to: Point) {
  const [quote, setQuote] = useState<FareQuote | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);
  const key = from && to ? `${from.lat},${from.lng},${to.lat},${to.lng}` : '';
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    setQuote(null);
    setError('');
    if (!from || !to) return;
    let dead = false;
    setLoading(true);
    supabase
      .rpc('quote_trip', { pickup_lat: from.lat, pickup_lng: from.lng, dropoff_lat: to.lat, dropoff_lng: to.lng })
      .then(({ data, error: e }) => {
        if (dead) return;
        setLoading(false);
        if (e) return setError(errorText(e));
        const q = data as FareQuote;
        setQuote({ ...q, recommended: Number(q.recommended), minimum: Number(q.minimum), max_offer: Number(q.max_offer), max_counter: Number(q.max_counter) });
        // Refresh just before it expires so the rider never books on a stale price.
        clearTimeout(timer.current);
        const ms = new Date(q.expires_at).getTime() - Date.now() - 30_000;
        timer.current = setTimeout(() => setTick((t) => t + 1), Math.max(ms, 30_000));
      });
    return () => {
      dead = true;
      clearTimeout(timer.current);
    };
  }, [key, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  return { quote, error, loading, refresh: () => setTick((t) => t + 1) };
}

// Current pricing settings, updated live when an admin changes them.
export function usePricingConfig() {
  const [cfg, setCfg] = useState<PricingConfig>(DEFAULT_PRICING);
  useEffect(() => {
    const load = () =>
      supabase
        .from('pricing_config')
        .select('*')
        .eq('id', 1)
        .maybeSingle()
        .then(({ data }) => data && setCfg(normalize(data)));
    load();
    const ch = supabase
      .channel('pricing-config')
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'pricing_config' }, () => load())
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, []);
  return cfg;
}

// Postgres numerics arrive as strings; turn them into numbers.
export function normalize(row: Record<string, unknown>): PricingConfig {
  const out: Record<string, unknown> = { ...DEFAULT_PRICING };
  for (const [k, v] of Object.entries(row)) {
    if (!(k in DEFAULT_PRICING)) continue;
    const def = (DEFAULT_PRICING as Record<string, unknown>)[k];
    out[k] = typeof def === 'number' ? Number(v) : v;
  }
  return out as PricingConfig;
}
