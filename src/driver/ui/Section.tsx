// Cards, notices and label/value rows for the driver app.
import type { ReactNode } from 'react';
import { Text, View, type ViewStyle } from 'react-native';
import { dc, radius, space, type } from '../theme';
import { Icon, type IconName } from './Icon';

export function Section({ title, right, children, style, tone = 'light' }: {
  title?: string; right?: ReactNode; children: ReactNode; style?: ViewStyle; tone?: 'light' | 'dark';
}) {
  const dark = tone === 'dark';
  return (
    <View
      style={[
        { backgroundColor: dark ? dc.dark : dc.card, borderRadius: radius, borderWidth: dark ? 0 : 1, borderColor: dc.line, padding: space.l, marginBottom: space.m },
        style,
      ]}
    >
      {title || right ? (
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: space.s, gap: space.s }}>
          {title ? <Text accessibilityRole="header" style={{ fontSize: type.large, fontWeight: '700', color: dark ? dc.onDark : dc.ink, flexShrink: 1 }}>{title}</Text> : <View />}
          {right}
        </View>
      ) : null}
      {children}
    </View>
  );
}

const NOTICE = {
  info: { bg: dc.accentSoft, fg: dc.accentText, icon: 'information-outline' },
  warn: { bg: dc.warnSoft, fg: dc.warn, icon: 'alert-circle-outline' },
  error: { bg: dc.dangerSoft, fg: dc.danger, icon: 'close-circle-outline' },
} as const;

export function Notice({ children, tone = 'warn', icon }: { children: ReactNode; tone?: keyof typeof NOTICE; icon?: IconName }) {
  const n = NOTICE[tone];
  return (
    <View style={{ backgroundColor: n.bg, borderRadius: 10, padding: space.m, marginBottom: space.m, flexDirection: 'row', gap: space.s }}>
      <Icon name={icon ?? n.icon} color={n.fg} size={20} />
      <Text style={{ color: n.fg, fontSize: type.body, flex: 1, lineHeight: 21 }}>{children}</Text>
    </View>
  );
}

/** A label on the left and its value on the right. Money uses tabular numbers so amounts line up. */
export function KeyValue({ label, value, money, strong }: { label: string; value: ReactNode; money?: boolean; strong?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.m, paddingVertical: 7, minHeight: 32 }}>
      <Text style={{ color: dc.grey, fontSize: type.body }}>{label}</Text>
      <Text
        style={{
          color: dc.ink, fontSize: type.body, fontWeight: strong ? '700' : '500', flexShrink: 1, textAlign: 'right',
          fontVariant: money ? ['tabular-nums'] : undefined,
        }}
      >
        {value}
      </Text>
    </View>
  );
}

export function Hint({ children, style }: { children: ReactNode; style?: object }) {
  return <Text style={[{ color: dc.grey, fontSize: type.small, marginTop: 4, lineHeight: 18 }, style]}>{children}</Text>;
}

export function Heading({ children }: { children: ReactNode }) {
  return <Text accessibilityRole="header" style={{ fontSize: type.large, fontWeight: '700', color: dc.ink, marginTop: space.s, marginBottom: space.s }}>{children}</Text>;
}
