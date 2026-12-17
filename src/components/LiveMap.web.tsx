import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { MAP_CENTER } from '../lib/config';
import { LANDMARKS } from '../lib/places';
import { colors } from './ui';

export type MapPin = { id: string; lat: number; lng: number; label: string; color?: string };
// onPinPress and selected are used by the admin Live Operations page (web only).
type Props = { pins: MapPin[]; height?: number; onPick?: (lat: number, lng: number) => void; fit?: boolean;
  onPinPress?: (id: string) => void; selected?: string | null };

// A public web build (EXPO_PUBLIC_REAL_MAP=1) shows the real OpenStreetMap with every street name.
// The private Claude preview cannot load map images, so it draws a simple map with landmarks instead.
const REAL_MAP = process.env.EXPO_PUBLIC_REAL_MAP === '1';

export function LiveMap(props: Props) {
  return REAL_MAP ? <RealMap {...props} /> : <DrawnMap {...props} />;
}

// ---------- Real OpenStreetMap (Leaflet in the page) ----------

// Leaflet is bundled (no CDN), so the public demo only needs the OpenStreetMap tile server.
type LeafletMap = L.Map;
type LeafletMarker = L.CircleMarker;
type LeafletGlobal = typeof L;
function loadLeaflet(): Promise<LeafletGlobal> {
  return Promise.resolve(L);
}

function RealMap({ pins, height = 260, onPick, fit = true, onPinPress, selected }: Props) {
  const box = useRef<unknown>(null);
  const map = useRef<LeafletMap | null>(null);
  const L = useRef<LeafletGlobal | null>(null);
  const markers = useRef<Record<string, LeafletMarker>>({});
  const pick = useRef(onPick);
  pick.current = onPick;
  const press = useRef(onPinPress);
  press.current = onPinPress;
  const lastShape = useRef('');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let dead = false;
    loadLeaflet().then((lib) => {
      if (dead || !box.current) return;
      L.current = lib;
      const m = lib.map(box.current as unknown as HTMLElement).setView([MAP_CENTER.lat, MAP_CENTER.lng], 13);
      lib.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors' }).addTo(m);
      m.on('click', (e: L.LeafletMouseEvent) => pick.current?.(e.latlng.lat, e.latlng.lng));
      map.current = m;
      setReady(true);
    });
    return () => {
      dead = true;
      map.current?.remove();
      map.current = null;
      markers.current = {};
    };
  }, []);

  useEffect(() => {
    const m = map.current;
    const lib = L.current;
    if (!ready || !m || !lib) return;
    const seen = new Set<string>();
    for (const p of pins) {
      seen.add(p.id);
      const existing = markers.current[p.id];
      const style = { radius: p.id === selected ? 12 : 9, color: p.id === selected ? colors.ink : '#fff', weight: 3, fillColor: p.color ?? colors.accent, fillOpacity: 1 };
      if (existing) {
        existing.setLatLng([p.lat, p.lng]);
        existing.setStyle(style);
        existing.setRadius(style.radius);
        existing.setTooltipContent(p.label);
      } else {
        const id = p.id;
        markers.current[id] = lib
          .circleMarker([p.lat, p.lng], style)
          .addTo(m)
          .bindTooltip(p.label, { permanent: true, direction: 'top', offset: [0, -8] })
          .on('click', (e: L.LeafletMouseEvent) => {
            if (!press.current) return;
            L.current?.DomEvent.stopPropagation(e);
            press.current(id);
          });
      }
    }
    for (const id of Object.keys(markers.current))
      if (!seen.has(id)) {
        m.removeLayer(markers.current[id]);
        delete markers.current[id];
      }
    const shape = pins.map((p) => p.id).join(',');
    if (fit && shape !== lastShape.current) {
      if (pins.length === 1) m.setView([pins[0].lat, pins[0].lng], 16);
      else if (pins.length > 1) m.fitBounds(pins.map((p) => [p.lat, p.lng]), { padding: [50, 50], maxZoom: 16 });
    }
    lastShape.current = shape;
  }, [pins, ready, fit, selected]);

  return (
    <View style={{ height, borderRadius: 12, overflow: 'hidden', borderWidth: 1, borderColor: colors.line, marginBottom: 14 }}>
      <View ref={box as never} style={{ flex: 1 }} />
    </View>
  );
}

// ---------- Drawn map for the private preview ----------

const SPAN = 0.05; // degrees shown around the pins

function DrawnMap({ pins, height = 260, onPick, onPinPress, selected }: Props) {
  const el = useRef<unknown>(null);
  const lats = pins.map((p) => p.lat);
  const lngs = pins.map((p) => p.lng);
  const cLat = pins.length ? (Math.min(...lats) + Math.max(...lats)) / 2 : MAP_CENTER.lat;
  const cLng = pins.length ? (Math.min(...lngs) + Math.max(...lngs)) / 2 : MAP_CENTER.lng;
  const spread = pins.length ? Math.max(Math.max(...lats) - Math.min(...lats), Math.max(...lngs) - Math.min(...lngs)) * 1.4 : 0;
  const span = Math.max(SPAN, spread);
  const fx = (lng: number) => 0.5 + (lng - cLng) / span;
  const fy = (lat: number) => 0.5 - (lat - cLat) / span;
  const inView = (p: { lat: number; lng: number }) => fx(p.lng) > 0.02 && fx(p.lng) < 0.9 && fy(p.lat) > 0.04 && fy(p.lat) < 0.94;
  const labels = LANDMARKS.filter((l) => l.detail !== 'Area' && inView(l)).slice(0, 14);

  return (
    <Pressable
      disabled={!onPick}
      ref={el as never}
      onPress={(e) => {
        if (!onPick) return;
        // Work out the tapped point from the page position and the map box on screen.
        const box = (el.current as HTMLElement | null)?.getBoundingClientRect();
        const ev = e.nativeEvent as unknown as { clientX?: number; clientY?: number; pageX: number; pageY: number };
        if (!box) return;
        const x = ((ev.clientX ?? ev.pageX) - box.left) / box.width;
        const y = ((ev.clientY ?? ev.pageY) - box.top) / box.height;
        if (Number.isFinite(x) && Number.isFinite(y)) onPick(cLat - (y - 0.5) * span, cLng + (x - 0.5) * span);
      }}
      style={{ height, borderRadius: 12, overflow: 'hidden', borderWidth: 1, borderColor: colors.line, marginBottom: 14, backgroundColor: '#eef0e8' }}
    >
      {[20, 40, 60, 80].map((p) => (
        <View key={`h${p}`} pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: `${p}%`, height: 5, backgroundColor: '#fff' }} />
      ))}
      {[25, 55, 80].map((p) => (
        <View key={`v${p}`} pointerEvents="none" style={{ position: 'absolute', top: 0, bottom: 0, left: `${p}%`, width: 5, backgroundColor: '#fff' }} />
      ))}
      {labels.map((l) => (
        <View key={l.name} pointerEvents="none" style={{ position: 'absolute', left: `${fx(l.lng) * 100}%`, top: `${fy(l.lat) * 100}%`, flexDirection: 'row', alignItems: 'center', gap: 3 }}>
          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: '#9a9f88' }} />
          <Text style={{ fontSize: 10, color: '#6f7462' }} numberOfLines={1}>
            {l.name}
          </Text>
        </View>
      ))}
      {pins.map((p) => (
        <Pressable
          key={p.id}
          disabled={!onPinPress}
          pointerEvents={onPinPress ? 'auto' : 'none'}
          onPress={() => onPinPress?.(p.id)}
          accessibilityRole={onPinPress ? 'button' : undefined}
          accessibilityLabel={onPinPress ? p.label : undefined}
          style={{ position: 'absolute', left: `${fx(p.lng) * 100}%`, top: `${fy(p.lat) * 100}%`, transform: [{ translateX: -9 }, { translateY: -9 }], alignItems: 'center', transitionProperty: 'left, top', transitionDuration: '1.2s', zIndex: p.id === selected ? 2 : 1 } as object}
        >
          <View style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: p.color ?? colors.accent, borderWidth: 3, borderColor: p.id === selected ? colors.ink : '#fff' }} />
          <Text style={{ marginTop: 2, backgroundColor: '#fff', paddingHorizontal: 6, borderRadius: 4, fontSize: 12, fontWeight: '600', color: colors.ink }}>{p.label}</Text>
        </Pressable>
      ))}
      <Text pointerEvents="none" style={{ position: 'absolute', right: 8, bottom: 6, fontSize: 11, color: '#8a8f7a' }}>
        Preview map · phones show the full street map
      </Text>
    </Pressable>
  );
}
