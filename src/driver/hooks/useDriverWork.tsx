// Everything the on-duty driver needs while approved: open requests, her offers, her current ride, her
// completed rides and ratings. Moved unchanged from OnDuty in the old src/app/driver/index.tsx, and lifted to
// the tabs layout so requests, live updates and location sharing keep running whichever tab she has open.
//
// Server calls (same as before D1): rides (her own, RLS), open_ride_requests(), ride_offers (her own),
// ratings (her own), ride_partners(ids), profiles (her current rider, RLS "see the other person during an
// active ride"). Since D3: driver_go_online, driver_go_offline, driver_update_location and driver_online_today
// (024_driver_online.sql); the phone no longer writes is_online or its position itself.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from '../../lib/alerts';
import { showDialog } from '../../lib/dialog';
import { money } from '../../lib/fares';
import { getFix, watchPosition, type Fix } from '../../lib/location';
import { useDriver } from './useDriver';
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
  goOnline: () => Promise<GoOnlineResult>;
  goOffline: () => Promise<boolean>;
  /** Her last position as the phone saw it, for the Home map. */
  myPos: { lat: number; lng: number } | null;
  /** Set when the server would not save her position, cleared on the next save. */
  locationIssue: string | null;
  minutesOnlineToday: number | null;
};

export type FailedCheck = { check: 'approved' | 'account' | 'documents' | 'location'; message: string };
export type GoOnlineResult = { online: true } | { online: false; failed: FailedCheck[]; fix: Fix | null; error?: string };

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

  const { reload } = useDriver();
  const [myPos, setMyPos] = useState<{ lat: number; lng: number } | null>(
    driver.lat != null && driver.lng != null ? { lat: driver.lat, lng: driver.lng } : null,
  );
  const [locationIssue, setLocationIssue] = useState<string | null>(null);
  const [minutesOnlineToday, setMinutes] = useState<number | null>(null);
  const sharing = driver.is_online || !!current;

  // Share her position while online or on a ride (only while the app is open). The server decides what it
  // saves: at most every 5 seconds, inside Namibia, no impossible jumps (driver_update_location).
  useEffect(() => {
    if (!sharing) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    watchPosition(async ({ lat, lng, accuracy }) => {
      setMyPos({ lat, lng });
      const { data, error } = await supabase.rpc('driver_update_location', { p_lat: lat, p_lng: lng, p_accuracy: accuracy != null ? Math.round(accuracy) : null });
      const res = data as { saved: boolean; reason?: string } | null;
      if (error) setLocationIssue(errorText(error));
      else if (res?.saved) setLocationIssue(null);
      else if (res?.reason === 'jump') setLocationIssue('Your phone reported a position too far from the last one, so it was not shared. It will retry by itself.');
      else if (res?.reason === 'not_eligible') {
        toast({ title: 'You are offline', body: 'A document has expired or your account was paused. Check Account.', href: '/driver/account' });
        reload();
      }
    }).then((fn) => {
      if (cancelled) fn();
      else stop = fn;
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [sharing, reload]);

  // Minutes online today (driver_online_today), refreshed every minute while online.
  const loadMinutes = useCallback(async () => {
    const { data } = await supabase.rpc('driver_online_today');
    if (typeof data === 'number') setMinutes(data);
  }, []);
  useEffect(() => {
    loadMinutes();
    if (!driver.is_online) return;
    const t = setInterval(loadMinutes, 60000);
    return () => clearInterval(t);
  }, [driver.is_online, loadMinutes]);

  // Going online: the phone finds her position first, then the server checks everything and returns every
  // failed check at once (driver_go_online). A missing position is still sent, so she sees all the reasons.
  const goOnline = useCallback(async (): Promise<GoOnlineResult> => {
    const fix = await getFix();
    const { data, error } = await supabase.rpc('driver_go_online', {
      p_lat: fix.ok ? fix.lat : null,
      p_lng: fix.ok ? fix.lng : null,
      p_accuracy: fix.ok && fix.accuracy != null ? Math.round(fix.accuracy) : null,
    });
    if (error) return { online: false, failed: [], fix, error: errorText(error) };
    const res = data as { online: boolean; failed?: FailedCheck[] };
    if (res.online) {
      if (fix.ok) setMyPos({ lat: fix.lat, lng: fix.lng });
      setLocationIssue(null);
      await reload();
      loadMinutes();
      return { online: true };
    }
    return { online: false, failed: res.failed ?? [], fix };
  }, [reload, loadMinutes]);

  const goOffline = useCallback(async () => {
    const { error } = await supabase.rpc('driver_go_offline');
    if (error) {
      showDialog('Could not go offline', errorText(error));
      return false;
    }
    setMyPos(null);
    await reload();
    loadMinutes();
    return true;
  }, [reload, loadMinutes]);

  return (
    <Ctx.Provider value={{ open, current, rider, myOffers, done, ratedRides, people, loaded, load, goOnline, goOffline, myPos, locationIssue, minutesOnlineToday }}>{children}</Ctx.Provider>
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
