// Full-size map behind the rider booking screen (web).
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { LiveMap } from '../components/LiveMap';
import { MAP_CENTER } from '../lib/config';
import type { Place } from '../lib/places';
import { ATTRIBUTION, MAP_CSS, MIN_FIT, TILES, type RouteMapProps } from './routeMap.shared';

// The private single-file preview cannot load map images, so it keeps the simple drawn map.
const REAL_MAP = process.env.EXPO_PUBLIC_REAL_MAP === '1' || process.env.EXPO_PUBLIC_DEMO !== '1';

export function RouteMap(props: RouteMapProps) {
  return REAL_MAP ? <StreetMap {...props} /> : <Drawn {...props} />;
}

function Drawn({ from, to }: RouteMapProps) {
  const [h, setH] = useState(0);
  const pins = [
    ...(from ? [{ id: 'from', lat: from.lat, lng: from.lng, label: from.name, color: '#192923' }] : []),
    ...(to ? [{ id: 'to', lat: to.lat, lng: to.lng, label: to.name, color: '#192923' }] : []),
  ];
  return <View style={{ flex: 1 }} onLayout={(e) => setH(e.nativeEvent.layout.height)}>{h ? <LiveMap pins={pins} height={h} /> : null}</View>;
}

function label(p: Place) {
  const el = document.createElement('span'); // text only: place names come from a public search service
  el.textContent = p.name;
  return el;
}

function StreetMap({ from, to, pad, covered = 0 }: RouteMapProps) {
  const box = useRef<unknown>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const fit = useRef(() => {});

  fit.current = () => {
    const m = map.current;
    if (!m) return;
    const pts = [from, to].filter((p): p is Place => !!p).map((p) => [p.lat, p.lng] as [number, number]);
    const size = m.getSize();
    const free = size.y - covered;
    if (size.x < 50 || free < 50) return;
    const tight = size.y - pad.top - pad.bottom < MIN_FIT;
    m.getContainer().classList.toggle('tight', tight);
    m.fitBounds(L.latLngBounds(pts.length ? pts : [[MAP_CENTER.lat, MAP_CENTER.lng]]), {
      paddingTopLeft: [pad.left, tight ? 18 : pad.top],
      paddingBottomRight: [pad.right, tight ? covered + 18 : pad.bottom],
      maxZoom: pts.length === 0 ? 13 : pts.length === 1 ? 15 : 16,
      animate: false,
    });
  };

  useEffect(() => {
    const el = box.current as HTMLElement;
    const m = L.map(el, { zoomControl: false, zoomSnap: 0.5 }).setView([MAP_CENTER.lat, MAP_CENTER.lng], 13);
    L.control.zoom({ position: 'bottomright' }).addTo(m);
    L.tileLayer(TILES, { maxZoom: 19, attribution: ATTRIBUTION }).addTo(m);
    map.current = m;
    layer.current = L.layerGroup().addTo(m);
    let moved = false; // once she has moved the map herself, a resize no longer moves it back
    m.on('dragstart', () => { moved = true; });
    const ro = new ResizeObserver(() => { m.invalidateSize({ animate: false }); if (!moved) fit.current(); });
    ro.observe(el);
    return () => {
      ro.disconnect();
      m.remove();
      map.current = null;
    };
  }, []);

  useEffect(() => {
    const g = layer.current;
    if (!g) return;
    g.clearLayers();
    if (from && to) {
      const line: [number, number][] = [[from.lat, from.lng], [to.lat, to.lng]];
      L.polyline(line, { color: '#fff', weight: 8, opacity: 0.9, interactive: false }).addTo(g);
      L.polyline(line, { color: '#192923', weight: 4, dashArray: '1 9', interactive: false }).addTo(g);
    }
    // The southern place gets its name underneath, so the two names never sit on the line or on each other.
    const under = (p: Place) => !!from && !!to && p.lat === Math.min(from.lat, to.lat) && from.lat !== to.lat;
    for (const [p, cls] of [[from, 'pin-from'], [to, 'pin-to']] as const)
      if (p)
        L.marker([p.lat, p.lng], { icon: L.divIcon({ className: `pin ${cls}`, iconSize: [20, 20] }), interactive: false, keyboard: false })
          .bindTooltip(label(p), { permanent: true, direction: under(p) ? 'bottom' : 'top', offset: [0, under(p) ? 12 : -12], className: 'pin-label' })
          .addTo(g);
    fit.current();
  }, [from, to, pad.top, pad.right, pad.bottom, pad.left]);

  return (
    <View style={{ flex: 1 }}>
      <style>{MAP_CSS + `.rider-map .leaflet-bottom{bottom:${covered}px}`}</style>
      {/* Its own stacking level keeps Leaflet's high z-index values under the panel. */}
      <div ref={box as never} className="rider-map" role="region" aria-label="Map of your trip" style={{ flex: 1, zIndex: 0, position: 'relative', isolation: 'isolate' }} />
    </View>
  );
}
