// In-app alerts: a banner at the top of the screen for new requests, offers and ride updates.
// Works everywhere (including the web preview); phones also get push notifications.
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Animated, Pressable, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '../components/ui';
import { useAuth } from './auth';
import { money } from './fares';
import { listenForPushTaps, registerForPush } from './push';
import { supabase } from './supabase';
import type { Ride, RideOffer } from './types';

type Toast = { id: number; title: string; body?: string; href?: string };
let push: ((t: Omit<Toast, 'id'>) => void) | null = null;
export const toast = (t: Omit<Toast, 'id'>) => push?.(t);

const RIDER_UPDATES: Partial<Record<Ride['status'], string>> = {
  accepted: 'Driver on the way',
  arrived: 'Your driver has arrived. Check the plate.',
  completed: 'Trip complete',
  cancelled: 'Your ride was cancelled',
};

export function AlertsHost() {
  const { profile } = useAuth();
  const insets = useSafeAreaInsets();
  const [current, setCurrent] = useState<Toast | null>(null);
  const y = useRef(new Animated.Value(-160)).current;
  const seen = useRef(new Set<string>());

  useEffect(() => {
    let n = 0;
    let hide: ReturnType<typeof setTimeout> | undefined;
    push = (t) => {
      setCurrent({ ...t, id: ++n });
      Animated.spring(y, { toValue: 0, useNativeDriver: true, bounciness: 4 }).start();
      clearTimeout(hide);
      hide = setTimeout(() => Animated.timing(y, { toValue: -160, duration: 220, useNativeDriver: true }).start(), 5000);
    };
    return () => {
      push = null;
      clearTimeout(hide);
    };
  }, [y]);

  // Listen for events that matter to this person.
  useEffect(() => {
    if (!profile) return;
    registerForPush(profile.id);
    const stopTaps = listenForPushTaps();
    const once = (key: string, fn: () => void) => {
      if (seen.current.has(key)) return;
      seen.current.add(key);
      fn();
    };
    const ch = supabase.channel(`alerts-${profile.id}`);

    if (profile.role === 'rider') {
      ch.on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'rides', filter: `rider_id=eq.${profile.id}` }, (pl) => {
        const r = pl.new as Ride;
        const title = RIDER_UPDATES[r.status];
        if (title)
          once(`${r.id}:${r.status}`, () =>
            toast({ title, body: r.status === 'cancelled' ? r.cancel_reason ?? undefined : `Booking ${r.code}`, href: `/rider/ride/${r.id}` }),
          );
      });
      ch.on('postgres_changes', { event: '*', schema: 'public', table: 'ride_offers' }, (pl) => {
        const o = pl.new as RideOffer;
        if (o.status === 'pending')
          once(`${o.id}:${o.amount}`, () => toast({ title: 'New offer for your ride', body: money(o.amount), href: `/rider/ride/${o.ride_id}` }));
      });
    }

    if (profile.role === 'driver') {
      ch.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'rides' }, (pl) => {
        const r = pl.new as Ride;
        once(`new:${r.id}`, () =>
          toast({ title: 'New ride request', body: `${r.pickup_area ?? r.pickup_text} → ${r.dropoff_area ?? r.dropoff_text} · ${money(r.offered_fare)}`, href: '/driver' }),
        );
      });
      ch.on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'ride_offers', filter: `driver_id=eq.${profile.id}` }, (pl) => {
        const o = pl.new as RideOffer;
        if (o.status === 'chosen') once(`chosen:${o.id}`, () => toast({ title: 'Your offer was accepted', body: `${money(o.amount)}. Head to the pickup.`, href: '/driver' }));
      });
      ch.on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'rides', filter: `driver_id=eq.${profile.id}` }, (pl) => {
        const r = pl.new as Ride;
        if (r.status === 'cancelled' && r.cancelled_by !== 'driver')
          once(`${r.id}:cancelled`, () => toast({ title: 'Ride cancelled', body: `Booking ${r.code} was cancelled`, href: '/driver' }));
      });
    }

    ch.subscribe();
    return () => {
      stopTaps();
      supabase.removeChannel(ch);
    };
  }, [profile]);

  if (!current) return null;
  return (
    <Animated.View
      pointerEvents="box-none"
      style={{ position: 'absolute', top: insets.top + 8, left: 12, right: 12, transform: [{ translateY: y }], zIndex: 100 }}
    >
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          Animated.timing(y, { toValue: -160, duration: 200, useNativeDriver: true }).start();
          if (current.href) router.push(current.href as never);
        }}
        style={{
          backgroundColor: colors.ink,
          borderRadius: 14,
          padding: 14,
          maxWidth: 520,
          alignSelf: 'center',
          width: '100%',
          shadowColor: '#000',
          shadowOpacity: 0.2,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 4 },
          elevation: 6,
        }}
      >
        <Text style={{ color: '#fff', fontWeight: '700', fontSize: 15 }}>{current.title}</Text>
        {current.body ? <Text style={{ color: '#dde3de', marginTop: 2 }}>{current.body}</Text> : null}
      </Pressable>
    </Animated.View>
  );
}
