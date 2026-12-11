import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

export const colors = {
  // Brand: forest green and charcoal.
  ink: '#2b3035', // charcoal text
  charcoal: '#36454f', // header and dark surfaces
  muted: '#5f676e',
  line: '#dde3de',
  bg: '#f4f6f3',
  card: '#ffffff',
  accent: '#1f6b3a', // forest green (buttons, links, highlights)
  accentSoft: '#e5f0e7',
  danger: '#b00020',
  warnBg: '#fff4e0',
  warn: '#8a4b00',
  ok: '#1d7a46',
};

export function Screen({ children, scroll = true }: { children: ReactNode; scroll?: boolean }) {
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['bottom', 'left', 'right']}>
      {scroll ? (
        <ScrollView contentContainerStyle={s.screen} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      ) : (
        <View style={[s.screen, { flex: 1 }]}>{children}</View>
      )}
    </SafeAreaView>
  );
}

export function Card({ title, children, style }: { title?: string; children: ReactNode; style?: ViewStyle }) {
  return (
    <View style={[s.card, style]}>
      {title ? <Text style={s.cardTitle}>{title}</Text> : null}
      {children}
    </View>
  );
}

export function Field({ label, hint, ...props }: TextInputProps & { label: string; hint?: string }) {
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={s.label}>{label}</Text>
      <TextInput placeholderTextColor="#9aa19c" style={s.input} accessibilityLabel={label} {...props} />
      {hint ? <Text style={s.hint}>{hint}</Text> : null}
    </View>
  );
}

type ButtonProps = {
  title: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary' | 'danger';
  busy?: boolean;
  disabled?: boolean;
  style?: ViewStyle;
};
export function Button({ title, onPress, kind = 'primary', busy, disabled, style }: ButtonProps) {
  const bg = kind === 'primary' ? colors.accent : kind === 'danger' ? colors.danger : colors.card;
  const fg = kind === 'secondary' ? colors.ink : '#fff';
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled || busy}
      style={({ pressed }) => [
        s.button,
        { backgroundColor: bg, borderWidth: kind === 'secondary' ? 1 : 0, opacity: disabled ? 0.5 : 1 },
        pressed && { transform: [{ scale: 0.98 }] },
        style,
      ]}
    >
      {busy ? <ActivityIndicator color={fg} /> : <Text style={[s.buttonText, { color: fg }]}>{title}</Text>}
    </Pressable>
  );
}

export function Choice<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <View style={s.choiceRow}>
      {options.map((o) => (
        <Pressable
          key={o.value}
          onPress={() => onChange(o.value)}
          style={[s.chip, value === o.value && s.chipOn]}
          accessibilityState={{ selected: value === o.value }}
        >
          <Text style={[s.chipText, value === o.value && { color: '#fff' }]}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function Check({ checked, onToggle, label }: { checked: boolean; onToggle: () => void; label: string }) {
  return (
    <Pressable onPress={onToggle} style={s.checkRow} accessibilityRole="checkbox" accessibilityState={{ checked }}>
      <View style={[s.box, checked && { backgroundColor: colors.accent, borderColor: colors.accent }]}>
        {checked ? <Text style={{ color: '#fff', fontWeight: '700' }}>✓</Text> : null}
      </View>
      <Text style={{ flex: 1, color: colors.ink }}>{label}</Text>
    </Pressable>
  );
}

export function Note({ children, tone = 'warn' }: { children: ReactNode; tone?: 'warn' | 'info' | 'error' }) {
  const bg = tone === 'warn' ? colors.warnBg : tone === 'error' ? '#fde7ea' : colors.accentSoft;
  const fg = tone === 'warn' ? colors.warn : tone === 'error' ? colors.danger : colors.accent;
  return (
    <View style={{ backgroundColor: bg, borderRadius: 8, padding: 12, marginBottom: 12 }}>
      <Text style={{ color: fg }}>{children}</Text>
    </View>
  );
}

export function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <View style={s.row}>
      <Text style={{ color: colors.muted }}>{label}</Text>
      <Text style={{ color: colors.ink, fontWeight: '500', flexShrink: 1, textAlign: 'right' }}>{value}</Text>
    </View>
  );
}

export const s = StyleSheet.create({
  screen: { padding: 16, paddingBottom: 48, gap: 4 },
  card: { backgroundColor: colors.card, borderRadius: 12, borderWidth: 1, borderColor: colors.line, padding: 16, marginBottom: 14 },
  cardTitle: { fontSize: 16, fontWeight: '600', color: colors.ink, marginBottom: 10 },
  h1: { fontSize: 24, fontWeight: '700', color: colors.ink, marginBottom: 4 },
  p: { color: colors.muted, marginBottom: 12, lineHeight: 21 },
  label: { fontSize: 14, fontWeight: '500', color: colors.ink, marginBottom: 4 },
  hint: { fontSize: 13, color: colors.muted, marginTop: 4 },
  input: { borderWidth: 1, borderColor: colors.line, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16, color: colors.ink, backgroundColor: '#fff' },
  button: { borderRadius: 10, borderColor: colors.line, paddingVertical: 14, paddingHorizontal: 16, alignItems: 'center', marginTop: 6 },
  buttonText: { fontSize: 16, fontWeight: '600' },
  choiceRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  chip: { borderWidth: 1, borderColor: colors.line, borderRadius: 999, paddingVertical: 8, paddingHorizontal: 14, backgroundColor: '#fff' },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { color: colors.ink, fontWeight: '500' },
  checkRow: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', marginVertical: 8 },
  box: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: colors.muted, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 6 },
  stepBtn: { width: 48, height: 48, borderRadius: 24, borderWidth: 1, borderColor: colors.line, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
});

// Fare input with quick -/+ N$10 buttons, used for offers and counter-offers.
export function FareStepper({ value, onChange, step = 10, min = 0, max = Infinity }: { value: string; onChange: (v: string) => void; step?: number; min?: number; max?: number }) {
  const n = Number(value) || 0;
  const btn = (label: string, d: number) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${d > 0 ? 'Add' : 'Subtract'} N$${Math.abs(d)}`}
      onPress={() => onChange(String(Math.min(max, Math.max(min, n + d))))}
      disabled={(d < 0 && n <= min) || (d > 0 && n >= max)}
      style={({ pressed }) => [s.stepBtn, (pressed || (d < 0 && n <= min) || (d > 0 && n >= max)) && { opacity: 0.4 }]}
    >
      <Text style={{ fontSize: 18, fontWeight: '600', color: colors.accent }}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 }}>
      {btn('−', -step)}
      <View style={[s.input, { flex: 1, flexDirection: 'row', alignItems: 'center', paddingVertical: 6 }]}>
        <Text style={{ fontSize: 22, fontWeight: '700', color: colors.ink }}>N$</Text>
        <TextInput
          value={value}
          onChangeText={(t) => onChange(t.replace(/[^0-9]/g, ''))}
          keyboardType="number-pad"
          style={{ flex: 1, fontSize: 22, fontWeight: '700', color: colors.ink, paddingVertical: 4, marginLeft: 4 }}
          accessibilityLabel="Fare in Namibian dollars"
        />
      </View>
      {btn('+', step)}
    </View>
  );
}
