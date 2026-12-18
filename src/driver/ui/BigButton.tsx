// The driver app's buttons. Main actions are 56 points tall and full width; every button is at least 48.
// Green buttons carry black labels: white on #16A36A is only 3.0:1 contrast.
import { ActivityIndicator, Pressable, Text, View, type ViewStyle } from 'react-native';
import { dc, radius, touch, type } from '../theme';
import { Icon, type IconName } from './Icon';

type Kind = 'primary' | 'secondary' | 'danger' | 'dark';
const LOOK: Record<Kind, { bg: string; fg: string; border?: string }> = {
  primary: { bg: dc.accent, fg: dc.ink },
  secondary: { bg: dc.card, fg: dc.ink, border: dc.line },
  danger: { bg: dc.danger, fg: '#FFFFFF' },
  dark: { bg: dc.dark, fg: dc.onDark },
};

export function BigButton({ title, onPress, kind = 'primary', busy, disabled, icon, size = 'main', style, accessibilityHint }: {
  title: string;
  onPress: () => void;
  kind?: Kind;
  busy?: boolean;
  disabled?: boolean;
  icon?: IconName;
  /** main = 56 points (the one action on a screen); normal = 48 points. */
  size?: 'main' | 'normal';
  style?: ViewStyle;
  accessibilityHint?: string;
}) {
  const look = LOOK[kind];
  const off = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!off, busy: !!busy }}
      onPress={onPress}
      disabled={off}
      style={({ pressed }) => [
        {
          minHeight: size === 'main' ? touch.main : touch.min,
          borderRadius: radius,
          backgroundColor: look.bg,
          borderWidth: look.border ? 1 : 0,
          borderColor: look.border,
          paddingHorizontal: 16,
          alignItems: 'center',
          justifyContent: 'center',
          marginTop: 8,
          opacity: disabled ? 0.45 : pressed ? 0.85 : 1,
        },
        style,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={look.fg} />
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {icon ? <Icon name={icon} color={look.fg} size={20} /> : null}
          <Text style={{ color: look.fg, fontSize: type.large, fontWeight: '700', textAlign: 'center' }}>{title}</Text>
        </View>
      )}
    </Pressable>
  );
}
