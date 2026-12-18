// One number with its label, for the today strip and earnings.
import { Text, View } from 'react-native';
import { dc, radius, space, type } from '../theme';

export function StatTile({ label, value, sub, tone = 'light' }: { label: string; value: string; sub?: string; tone?: 'light' | 'dark' }) {
  const dark = tone === 'dark';
  return (
    <View
      style={{ flex: 1, minWidth: 96, backgroundColor: dark ? 'rgba(248,248,244,0.06)' : dc.card, borderRadius: radius, borderWidth: dark ? 0 : 1, borderColor: dc.line, padding: space.m }}
      accessible
      accessibilityLabel={`${label}: ${value}${sub ? `, ${sub}` : ''}`}
    >
      <Text style={{ color: dark ? dc.onDarkMuted : dc.grey, fontSize: type.small }}>{label}</Text>
      <Text style={{ color: dark ? dc.onDark : dc.ink, fontSize: type.title, fontWeight: '700', fontVariant: ['tabular-nums'], marginTop: 2 }}>{value}</Text>
      {sub ? <Text style={{ color: dark ? dc.onDarkMuted : dc.grey, fontSize: type.small, marginTop: 2 }}>{sub}</Text> : null}
    </View>
  );
}
