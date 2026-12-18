// A coloured badge that always carries words, so colour is never the only signal.
import { Text, View } from 'react-native';
import { dc, type } from '../theme';

export type BadgeTone = 'good' | 'warn' | 'bad' | 'neutral';
const TONE: Record<BadgeTone, { bg: string; fg: string }> = {
  good: { bg: dc.accentSoft, fg: dc.accentText },
  warn: { bg: dc.warnSoft, fg: dc.warn },
  bad: { bg: dc.dangerSoft, fg: dc.danger },
  neutral: { bg: '#ECEDE7', fg: dc.grey },
};

export function StatusBadge({ text, tone }: { text: string; tone: BadgeTone }) {
  const t = TONE[tone];
  return (
    <View style={{ backgroundColor: t.bg, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, alignSelf: 'flex-start' }}>
      <Text style={{ color: t.fg, fontSize: type.small, fontWeight: '700' }}>{text}</Text>
    </View>
  );
}
