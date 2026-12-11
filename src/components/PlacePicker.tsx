import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Modal, Pressable, Text, TextInput, View } from 'react-native';
import { MAP_CENTER } from '../lib/config';
import { currentPosition } from '../lib/location';
import { describePoint, searchPlaces, type Place } from '../lib/places';
import { LiveMap } from './LiveMap';
import { Button, colors, s } from './ui';

// Pick a pickup or drop-off: search a street or landmark, use GPS, or tap the map.
export function PlacePicker({
  label,
  value,
  onChange,
  allowGps,
  pinColor,
}: {
  label: string;
  value: Place | null;
  onChange: (p: Place) => void;
  allowGps?: boolean;
  pinColor?: string;
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'search' | 'map'>('search');
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Place[]>([]);
  const [loading, setLoading] = useState(false);
  const [pin, setPin] = useState<Place | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    clearTimeout(timer.current);
    if (!q.trim()) {
      setResults([]);
      return;
    }
    setLoading(true);
    timer.current = setTimeout(async () => {
      setResults(await searchPlaces(q));
      setLoading(false);
    }, 350);
    return () => clearTimeout(timer.current);
  }, [q]);

  function choose(p: Place) {
    onChange(p);
    setOpen(false);
    setQ('');
    setMode('search');
    setPin(null);
  }

  async function useGps() {
    setLoading(true);
    const pos = await currentPosition();
    setLoading(false);
    if (pos) {
      const place = await describePoint(pos.lat, pos.lng);
      choose({ ...place, name: `My location: ${place.name}` });
    }
  }

  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={s.label}>{label}</Text>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          setPin(value);
          setOpen(true);
        }}
        style={[s.input, { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }]}
      >
        <View style={{ flexShrink: 1 }}>
          <Text style={{ fontSize: 16, color: value ? colors.ink : '#9aa19c' }} numberOfLines={1}>
            {value ? value.name : 'Search a street or landmark'}
          </Text>
          {value?.detail ? (
            <Text style={{ fontSize: 13, color: colors.muted }} numberOfLines={1}>
              {value.detail}
            </Text>
          ) : null}
        </View>
        <Text style={{ color: colors.muted, marginLeft: 8 }}>⌕</Text>
      </Pressable>

      <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)}>
        <View style={{ flex: 1, backgroundColor: colors.bg, padding: 16, paddingTop: 48 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <Text style={s.h1}>{label}</Text>
            <Pressable onPress={() => setOpen(false)} hitSlop={12}>
              <Text style={{ color: colors.accent, fontSize: 16, fontWeight: '600' }}>Close</Text>
            </Pressable>
          </View>
          <View style={s.choiceRow}>
            {(['search', 'map'] as const).map((m) => (
              <Pressable key={m} onPress={() => setMode(m)} style={[s.chip, mode === m && s.chipOn]}>
                <Text style={[s.chipText, mode === m && { color: '#fff' }]}>{m === 'search' ? 'Search' : 'Pick on map'}</Text>
              </Pressable>
            ))}
          </View>

          {mode === 'search' ? (
            <>
              <TextInput
                style={[s.input, { marginBottom: 10 }]}
                placeholder="e.g. Sam Nujoma Dr, Maerua Mall, Katutura Hospital"
                placeholderTextColor="#9aa19c"
                value={q}
                onChangeText={setQ}
                autoFocus
              />
              {allowGps && <Button title="Use my current location" kind="secondary" onPress={useGps} style={{ marginBottom: 8 }} />}
              {loading && <ActivityIndicator color={colors.accent} style={{ marginVertical: 8 }} />}
              <FlatList
                data={results}
                keyExtractor={(p, i) => `${p.name}-${i}`}
                keyboardShouldPersistTaps="handled"
                ListEmptyComponent={
                  q.trim() && !loading ? <Text style={s.p}>No matches. Try another spelling, or pick the spot on the map.</Text> : undefined
                }
                renderItem={({ item }) => (
                  <Pressable
                    onPress={() => choose(item)}
                    style={({ pressed }) => ({ paddingVertical: 12, borderBottomWidth: 1, borderColor: colors.line, opacity: pressed ? 0.6 : 1 })}
                  >
                    <Text style={{ fontSize: 16, color: colors.ink }}>{item.name}</Text>
                    {item.detail ? <Text style={{ fontSize: 13, color: colors.muted }}>{item.detail}</Text> : null}
                  </Pressable>
                )}
              />
            </>
          ) : (
            <>
              <Text style={s.hint}>Tap the map where you want to be picked up or dropped off. Zoom in to see street names.</Text>
              <View style={{ height: 12 }} />
              <LiveMap
                height={380}
                fit={false}
                pins={
                  pin
                    ? [{ id: 'pin', lat: pin.lat, lng: pin.lng, label: pin.name, color: pinColor }]
                    : [{ id: 'center', lat: MAP_CENTER.lat, lng: MAP_CENTER.lng, label: 'Tap to place pin', color: '#9a9f88' }]
                }
                onPick={async (lat, lng) => {
                  setPin({ name: 'Finding street…', detail: '', lat, lng });
                  setPin(await describePoint(lat, lng));
                }}
              />
              {pin && <Text style={[s.p, { color: colors.ink }]}>{pin.name}{pin.detail ? ` · ${pin.detail}` : ''}</Text>}
              <Button title="Use this spot" disabled={!pin} onPress={() => pin && choose(pin)} />
            </>
          )}
        </View>
      </Modal>
    </View>
  );
}
