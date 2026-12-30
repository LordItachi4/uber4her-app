// Search for a pickup or drop-off: a street or landmark, her location, or a tap on the map.
// Phones: the whole screen. Computers: a panel in the same place as the booking panel.
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LiveMap } from '../components/LiveMap';
import { Icon, type IconName } from './Icon';
import { MAP_CENTER } from '../lib/config';
import { currentPosition } from '../lib/location';
import { describePoint, searchPlaces, type Place } from '../lib/places';
import { font, rc } from './theme';
import { Alert, MainButton, Overlay, T, Tap } from './ui';

export function PlaceLine({ place, icon, onPress }: { place: Place; icon: IconName; onPress: () => void }) {
  return (
    <Tap onPress={onPress} label={place.detail && place.detail !== 'Area' ? `${place.name}, ${place.detail}` : place.name} style={{ minHeight: 60, paddingHorizontal: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <Icon name={icon} size={22} color={rc.grey} />
        <View style={{ flex: 1 }}>
          <T size={17} weight="semi" lines={1}>{place.name}</T>
          {place.detail ? <T size={14} color={rc.grey} lines={1}>{place.detail === 'Area' ? 'Windhoek' : place.detail}</T> : null}
        </View>
      </View>
    </Tap>
  );
}

type Props = { kind: 'from' | 'to'; wide: boolean; suggestions: Place[]; onChoose: (p: Place) => void; onClose: () => void };

export function PlaceSearch({ kind, wide, suggestions, onChoose, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Place[]>([]);
  const [loading, setLoading] = useState(false);
  const [locating, setLocating] = useState(false);
  const [err, setErr] = useState('');
  const [onMap, setOnMap] = useState(false);
  const [pin, setPin] = useState<Place | null>(null);
  const run = useRef(0);

  useEffect(() => {
    const mine = ++run.current; // a slow answer to an older search must not replace a newer one
    if (!q.trim()) {
      setResults([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const t = setTimeout(async () => {
      const found = await searchPlaces(q);
      if (run.current !== mine) return;
      setResults(found);
      setLoading(false);
    }, 350);
    return () => clearTimeout(t);
  }, [q]);

  async function useGps() {
    setErr('');
    setLocating(true);
    try {
      const pos = await currentPosition();
      if (!pos) return setErr('We could not use your location. Allow it for this app, or search for the street instead.');
      const place = await describePoint(pos.lat, pos.lng);
      onChoose({ ...place, name: `My location: ${place.name}` });
    } catch {
      setErr('We could not find your location. Search for the street instead.');
    } finally {
      setLocating(false);
    }
  }

  const title = kind === 'from' ? 'Where should we pick you up?' : 'Where are you going?';
  const typed = !!q.trim();
  return (
    <Overlay wide={wide} side="left" onClose={onClose}>
        <View style={{ backgroundColor: rc.dark, padding: 16, paddingTop: wide ? 16 : insets.top + 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 12 }}>
            <Tap onPress={onMap ? () => setOnMap(false) : onClose} label="Back" tint="#24382F" style={{ width: 44, alignItems: 'center', marginLeft: -8 }}>
              <Icon name="arrow-left" size={24} color={rc.onDark} />
            </Tap>
            <T heading size={20} weight="bold" color={rc.onDark} style={{ flex: 1 }}>{title}</T>
          </View>
          {onMap ? (
            <T size={15} color={rc.onDarkMuted}>Tap the exact spot. Zoom in to see street names.</T>
          ) : (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: rc.card, borderRadius: 16, paddingHorizontal: 14, height: 54 }}>
              <Icon name="magnify" size={24} color={rc.ink} />
              <TextInput
                autoFocus
                value={q}
                onChangeText={setQ}
                placeholder="Street or landmark"
                placeholderTextColor={rc.grey}
                accessibilityLabel={title}
                style={{ flex: 1, minWidth: 0, height: 54, fontSize: 17, fontFamily: font.regular, color: rc.ink, outlineStyle: 'none' } as object}
              />
              {loading ? <ActivityIndicator color={rc.accentText} /> : null}
            </View>
          )}
        </View>

        {onMap ? (
          <ScrollView style={wide ? { flexGrow: 0, flexShrink: 1 } : undefined} contentContainerStyle={{ padding: 16 }}>
            <LiveMap
              height={wide ? 440 : 400}
              fit={false}
              pins={[pin ? { id: 'pin', lat: pin.lat, lng: pin.lng, label: pin.name, color: rc.dark } : { id: 'center', lat: MAP_CENTER.lat, lng: MAP_CENTER.lng, label: 'Tap to place pin', color: '#9a9f88' }]}
              onPick={async (lat, lng) => {
                const mine = ++run.current;
                setPin({ name: 'Finding street…', detail: '', lat, lng });
                const found = await describePoint(lat, lng);
                if (run.current === mine) setPin(found);
              }}
            />
            {pin ? <T weight="semi" style={{ marginBottom: 12 }}>{pin.detail ? `${pin.name}, ${pin.detail}` : pin.name}</T> : null}
            <MainButton title="Use this spot" disabled={!pin || pin.name === 'Finding street…'} onPress={() => pin && onChoose(pin)} />
          </ScrollView>
        ) : (
          <ScrollView style={wide ? { flexGrow: 0, flexShrink: 1 } : undefined} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 12, paddingBottom: 24 + insets.bottom }}>
            {err ? <Alert>{err}</Alert> : null}
            {typed ? (
              <>
                {results.map((p, i) => <PlaceLine key={`${p.name}-${p.lat}-${i}`} place={p} icon="map-marker-outline" onPress={() => onChoose(p)} />)}
                {!results.length && !loading ? <T size={15} color={rc.grey} style={{ padding: 8 }}>No matches. Try another spelling, or choose the spot on the map.</T> : null}
              </>
            ) : null}
            {!typed && kind === 'from' ? (
              <Tap onPress={useGps} disabled={locating} style={{ minHeight: 56, paddingHorizontal: 8 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                  <Icon name="crosshairs-gps" size={22} color={rc.accentText} />
                  <T size={17} weight="semi">{locating ? 'Finding you…' : 'Use my current location'}</T>
                </View>
              </Tap>
            ) : null}
            <Tap onPress={() => setOnMap(true)} style={{ minHeight: 56, paddingHorizontal: 8 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                <Icon name="map-outline" size={22} color={rc.accentText} />
                <T size={17} weight="semi">Choose on the map</T>
              </View>
            </Tap>
            {!typed ? suggestions.map((p) => <PlaceLine key={`${p.name}-${p.lat}`} place={p} icon="map-marker-outline" onPress={() => onChoose(p)} />) : null}
          </ScrollView>
        )}
    </Overlay>
  );
}
