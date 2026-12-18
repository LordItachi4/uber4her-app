// Everything the on-duty driver needs while approved: open requests, her offers, her current ride, her
// completed rides and ratings. Moved unchanged from OnDuty in the old src/app/driver/index.tsx, and lifted to
// the tabs layout so requests, live updates and location sharing keep running whichever tab she has open.
//
// Server calls (same as before D1): rides (her own, RLS), open_ride_requests(), ride_offers (her own),
// ratings (her own), ride_partners(ids), profiles (her current rider, RLS "see the other person during an
// active ride"), drivers update of lat/lng/location_at and is_online (guarded by guard_driver_update).
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from '../../lib/alerts';
import { showDialog } from '../../lib/dialog';
import { money } from '../../lib/fares';
import { watchPosition } from '../../lib/location';
import { errorText, supabase } from '../../lib/supabase';
import type { Driver, OpenRequest, Partner, Profile, Rating, Ride, RideOffer } from '../../lib/types';

type Work = {
  open: OpenRequest[];
  current: Ride | null;
  rider: Profile | null;
  myOffers: RideOffer[];
  done: Ride[];
  ratedRides: Set<string>;
  people: Record<string, Partner>;
  loaded: boolean;
  load: () => Promise<void>;
  setOnline: (v: boolean) => Promise<void>;
};

const Ctx = createContext<Work | null>(null);

export function DriverWorkProvider({ driver, me, children }: { driver: Driver; me: Profile; children: ReactNode }) {
  const [open, setOpen] = useState<OpenRequest[]>([]);
  const [current, setCurrent] = useState<Ride | null>(null);
  const [rider, setRider] = useState<Profile | null>(null);
  const [myOffers, setMyOffers] = useState<RideOffer[]>([]);
  const [done, setDone] = useState<Ride[]>([]);
  const [ratedRides, setRatedRides] = useState<Set<string>>(new Set());
  const [people, setPeople] = useState<Record<string, Partner>>({});
  const [loaded, setLoaded] = useState(false);
  const seenRequests = useRef<Set<string> | null>(null);

  const load = useCallback(async () => {
    const [{ data }, { data: openData }] = await Promise.all([
      supabase.from('rides').select('*').eq('driver_id', me.id).in('status', ['accepted', 'arrived', 'in_progress']).order('created_at'),
      supabase.rpc('open_ride_requests'),
    ]);
    const mine = ((data as Ride[]) ?? [])[0] ?? null;
    setCurrent(mine);
    const requests = (openData as OpenRequest[] | null) ?? [];
    // A banner for requests that appeared since the last check (not for the ones already there on opening).
    if (seenRequests.current) {
      for (const r of requests)
        if (!seenRequests.current.has(r.id))
          toast({ title: 'New ride request', body: `${r.pickup_area ?? 'Pickup'} → ${r.dropoff_area ?? 'Drop-off'} · ${money(r.offered_fare)}`, href: '/driver' });
    }
    seenRequests.current = new Set(requests.map((r) => r.id));
    setOpen(requests);
    const { data: offers } = await supabase.from('ride_offers').select('*').eq('driver_id', me.id);
    setMyOffers((offers as RideOffer[]) ?? []);
    const [{ data: completed }, { data: myRatings }] = await Promise.all([
      supabase.from('rides').select('*').eq('driver_id', me.id).eq('status', 'completed').order('created_at', { ascending: false }).limit(100),
      supabase.from('ratings').select('*').eq('rater_id', me.id),
    ]);
    const doneList = (completed as Ride[]) ?? [];
    setDone(doneList);
    setRatedRides(new Set(((myRatings as Rating[]) ?? []).map((x) => x.ride_id)));
    const riderIds = [...new Set(doneList.map((r) => r.rider_id))];
    if (riderIds.length) {
      const { data: ps } = await supabase.rpc('ride_partners', { ids: riderIds });
      setPeople(Object.fromEntries(((ps as Partner[] | null) ?? []).map((p) => [p.id, p])));
    }
    if (mine) {
      const { data: p } = await supabase.from('profiles').select('*').eq('id', mine.rider_id).maybeSingle();
      setRider(p as Profile | null);
    } else setRider(null);
    setLoaded(true);
  }, [me.id]);

  useEffect(() => {
    load();
    const ch = supabase
      .channel('driver-rides')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rides', filter: `driver_id=eq.${me.id}` }, () => load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'ride_offers', filter: `driver_id=eq.${me.id}` }, () => load())
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [load, me.id]);

  // Drivers cannot subscribe to other people's rides, so new requests are checked every 10 seconds
  // while she is online (and phones also get a push notification for each new request).
  useEffect(() => {
    if (!driver.is_online) return;
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, [driver.is_online, load]);

  // Share live location while online (only while the app is open). Step D3 moves this to a server function.
  useEffect(() => {
    if (!driver.is_online) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    watchPosition(({ lat, lng }) => {
      supabase.from('drivers').update({ lat, lng, location_at: new Date().toISOString() }).eq('id', driver.id).then();
    }).then((fn) => {
      if (cancelled) fn();
      else stop = fn;
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [driver.is_online, driver.id]);

  // The database refuses this unless she is approved, not blocked and every document is valid
  // (guard_driver_update). Step D3 replaces it with driver_go_online and clear reasons.
  const setOnline = useCallback(async (v: boolean) => {
    const { error } = await supabase.from('drivers').update({ is_online: v }).eq('id', driver.id);
    if (error) showDialog('Could not change status', errorText(error));
  }, [driver.id]);

  return (
    <Ctx.Provider value={{ open, current, rider, myOffers, done, ratedRides, people, loaded, load, setOnline }}>{children}</Ctx.Provider>
  );
}

export function useDriverWork() {
  const w = useContext(Ctx);
  if (!w) throw new Error('useDriverWork outside DriverWorkProvider');
  return w;
}

/** Runs a server call with a busy flag, shows its error, then reloads. Same as act() in the old screen. */
export function useAct(load: () => Promise<void>) {
  const [busy, setBusy] = useState<string | null>(null);
  const act = useCallback(async (key: string, fn: () => PromiseLike<{ error: unknown }>) => {
    setBusy(key);
    const { error } = await fn();
    setBusy(null);
    if (error) showDialog('Something went wrong', errorText(error));
    load();
  }, [load]);
  return { busy, act };
}
