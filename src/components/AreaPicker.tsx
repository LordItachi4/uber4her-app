import { useState } from 'react';
import { FlatList, Modal, Pressable, Text, TextInput, View } from 'react-native';
import { AREAS } from '../lib/fares';
import { colors, s } from './ui';

export const OTHER_AREA = 'Other (not listed)';

// A searchable list of Windhoek areas, used for pickup and drop-off so we can estimate the fare.
export function AreaPicker({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const items = [...AREAS.map((a) => a.name), OTHER_AREA].filter((n) => n.toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={s.label}>{label}</Text>
      <Pressable
        accessibilityRole="button"
        onPress={() => setOpen(true)}
        style={[s.input, { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }]}
      >
        <Text style={{ fontSize: 16, color: value ? colors.ink : '#a39cab' }}>{value || 'Choose area'}</Text>
        <Text style={{ color: colors.muted }}>▾</Text>
      </Pressable>
      <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)}>
        <View style={{ flex: 1, backgroundColor: colors.bg, padding: 16, paddingTop: 48 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <Text style={s.h1}>{label}</Text>
            <Pressable onPress={() => setOpen(false)} hitSlop={12}>
              <Text style={{ color: colors.accent, fontSize: 16, fontWeight: '600' }}>Close</Text>
            </Pressable>
          </View>
          <TextInput style={[s.input, { marginBottom: 10 }]} placeholder="Search areas" value={q} onChangeText={setQ} autoFocus />
          <FlatList
            data={items}
            keyExtractor={(n) => n}
            keyboardShouldPersistTaps="handled"
            renderItem={({ item }) => (
              <Pressable
                onPress={() => {
                  onChange(item);
                  setOpen(false);
                  setQ('');
                }}
                style={({ pressed }) => ({
                  paddingVertical: 14,
                  borderBottomWidth: 1,
                  borderColor: colors.line,
                  opacity: pressed ? 0.6 : 1,
                })}
              >
                <Text style={{ fontSize: 16, color: item === value ? colors.accent : colors.ink, fontWeight: item === value ? '600' : '400' }}>
                  {item}
                </Text>
              </Pressable>
            )}
          />
        </View>
      </Modal>
    </View>
  );
}
