import { Text, View } from 'react-native';
import { MAP_CENTER } from '../lib/config';
import { colors } from './ui';

export type MapPin = { id: string; lat: number; lng: number; label: string; color?: string };

// Web preview map. The preview cannot load map tiles, so this draws a simple
// schematic of Windhoek with live pins. The phone app shows a real OpenStreetMap.
const SPAN = 0.06; // degrees shown around the pins

export function LiveMap({ pins, height = 260 }: { pins: MapPin[]; height?: number }) {
  const lats = pins.map((p) => p.lat).concat(MAP_CENTER.lat);
  const lngs = pins.map((p) => p.lng).concat(MAP_CENTER.lng);
  const cLat = (Math.min(...lats) + Math.max(...lats)) / 2;
  const cLng = (Math.min(...lngs) + Math.max(...lngs)) / 2;
  const span = Math.max(SPAN, Math.max(...lats) - Math.min(...lats), Math.max(...lngs) - Math.min(...lngs)) * 1.3;
  const x = (lng: number) => `${50 + ((lng - cLng) / span) * 100}%`;
  const y = (lat: number) => `${50 - ((lat - cLat) / span) * 100}%`;

  return (
    <View style={{ height, borderRadius: 12, overflow: 'hidden', borderWidth: 1, borderColor: colors.line, marginBottom: 14, backgroundColor: '#eef0e8' }}>
      {[20, 40, 60, 80].map((p) => (
        <View key={`h${p}`} style={{ position: 'absolute', left: 0, right: 0, top: `${p}%`, height: 6, backgroundColor: '#fff', opacity: 0.9 }} />
      ))}
      {[25, 55, 80].map((p) => (
        <View key={`v${p}`} style={{ position: 'absolute', top: 0, bottom: 0, left: `${p}%`, width: 6, backgroundColor: '#fff', opacity: 0.9 }} />
      ))}
      <Text style={{ position: 'absolute', left: x(MAP_CENTER.lng), top: y(MAP_CENTER.lat), color: '#8a8f7a', fontSize: 12 }}>Windhoek CBD</Text>
      {pins.map((p) => (
        <View
          key={p.id}
          style={{ position: 'absolute', left: x(p.lng), top: y(p.lat), transform: [{ translateX: -9 }, { translateY: -9 }], alignItems: 'center', transitionProperty: 'left, top', transitionDuration: '1.4s' } as object}
        >
          <View style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: p.color ?? colors.accent, borderWidth: 3, borderColor: '#fff' }} />
          <Text style={{ marginTop: 2, backgroundColor: '#fff', paddingHorizontal: 6, borderRadius: 4, fontSize: 12, fontWeight: '600', color: colors.ink }}>{p.label}</Text>
        </View>
      ))}
      <Text style={{ position: 'absolute', right: 8, bottom: 6, fontSize: 11, color: '#8a8f7a' }}>Preview map · real map on phones</Text>
    </View>
  );
}
