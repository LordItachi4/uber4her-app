// Shows a price quote: recommended fare, lowest allowed offer, distance, time and any adjustments.
import { Text, View } from 'react-native';
import { money } from '../lib/fares';
import type { Adjustment } from '../pricing/engine';
import { colors, s } from './ui';

type Q = {
  recommended: number;
  minimum: number;
  distance_km: number | string;
  duration_min: number | string;
  multiplier?: number | string;
  adjustments?: Adjustment[];
};

export function FareBreakdown({ quote, title = 'Price for this trip' }: { quote: Q; title?: string }) {
  const adj = quote.adjustments ?? [];
  const known = quote.adjustments != null;
  return (
    <View
      style={{ borderWidth: 1, borderColor: colors.line, borderRadius: 12, padding: 12, marginBottom: 12, backgroundColor: '#faf7fb' }}
      accessibilityLabel={`${title}: recommended ${money(quote.recommended)}, lowest offer ${money(quote.minimum)}`}
    >
      <Text style={[s.label, { marginBottom: 6 }]}>{title}</Text>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Stat label="Recommended" value={money(quote.recommended)} strong flex={1.25} />
        <Stat label="Lowest offer" value={money(quote.minimum)} />
        <Stat label="Trip" value={`${Number(quote.distance_km).toFixed(1)} km\n${Math.round(Number(quote.duration_min))} min`} />
      </View>
      {adj.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
          {adj.map((a) => (
            <Text key={a.reason} style={chip(a.multiplier)}>
              {a.reason} {a.multiplier >= 1 ? '+' : '−'}{Math.round(Math.abs(a.multiplier - 1) * 100)}%
            </Text>
          ))}
          {quote.multiplier != null && adj.length > 1 ? <Text style={s.hint}>Total ×{Number(quote.multiplier).toFixed(2)} (capped)</Text> : null}
        </View>
      ) : known ? (
        <Text style={[s.hint, { marginTop: 6 }]}>Normal price right now.</Text>
      ) : quote.multiplier != null && Number(quote.multiplier) !== 1 ? (
        <Text style={[s.hint, { marginTop: 6 }]}>
          Demand and time adjustment when booked: {Number(quote.multiplier) > 1 ? '+' : '−'}{Math.round(Math.abs(Number(quote.multiplier) - 1) * 100)}%
        </Text>
      ) : null}
    </View>
  );
}

function Stat({ label, value, strong, flex = 1 }: { label: string; value: string; strong?: boolean; flex?: number }) {
  return (
    <View style={{ flex }}>
      <Text style={s.hint}>{label}</Text>
      <Text style={{ fontSize: strong ? 20 : 16, fontWeight: strong ? '700' : '600', color: strong ? colors.accent : colors.ink }}>{value}</Text>
    </View>
  );
}

const chip = (m: number) => ({
  fontSize: 12,
  paddingHorizontal: 8,
  paddingVertical: 3,
  borderRadius: 10,
  overflow: 'hidden' as const,
  backgroundColor: m >= 1 ? '#fdecef' : '#e8f5ec',
  color: m >= 1 ? '#a3324a' : '#1d7a46',
});
