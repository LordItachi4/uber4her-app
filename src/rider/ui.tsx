// Small building blocks for the rider booking screen.
import type { ReactNode } from 'react';
import { ActivityIndicator, Modal, Pressable, Text, TextInput, View, type StyleProp, type TextInputProps, type TextStyle, type ViewStyle } from 'react-native';
import { Icon, type IconName } from '../driver/ui/Icon';
import { font, PANEL, rc, shadow } from './theme';

// A panel on top of the booking screen: over the map on computers, the whole screen on phones.
export function Overlay({ wide, side, onClose, children }: { wide: boolean; side: 'left' | 'right'; onClose: () => void; children: ReactNode }) {
  if (!wide) return <Modal visible animationType="slide" onRequestClose={onClose}><View style={{ flex: 1, backgroundColor: rc.card }}>{children}</View></Modal>;
  return (
    <View style={[{ position: 'absolute', top: 24, bottom: 24, width: PANEL }, side === 'left' ? { left: 24 } : { right: 24 }]} pointerEvents="box-none">
      <View style={{ maxHeight: '100%', backgroundColor: rc.card, borderRadius: 24, overflow: 'hidden', ...shadow }}>{children}</View>
    </View>
  );
}

type TProps = { children: ReactNode; size?: number; line?: number; weight?: keyof typeof font; color?: string; style?: StyleProp<TextStyle>; lines?: number; heading?: boolean };
export function T({ children, size = 16, line, weight = 'regular', color = rc.ink, style, lines, heading }: TProps) {
  return (
    <Text numberOfLines={lines} accessibilityRole={heading ? 'header' : undefined} style={[{ fontFamily: font[weight], fontSize: size, lineHeight: line ?? Math.round(size * 1.35), color }, style]}>
      {children}
    </Text>
  );
}

type PressState = { pressed: boolean; hovered?: boolean };
type TapProps = { onPress: () => void; label?: string; children: ReactNode; style?: StyleProp<ViewStyle>; tint?: string; expanded?: boolean; selected?: boolean; disabled?: boolean };
// A pressable area with a hover and press tint.
export function Tap({ onPress, label, children, style, tint = '#F4F4EF', expanded, selected, disabled }: TapProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ expanded, selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={(st) => [{ borderRadius: 12, minHeight: 44, justifyContent: 'center' }, style, ((st as PressState).hovered || st.pressed) && { backgroundColor: tint }, disabled && { opacity: 0.4 }]}
    >
      {children}
    </Pressable>
  );
}

export function MainButton({ title, onPress, busy, disabled }: { title: string; onPress: () => void; busy?: boolean; disabled?: boolean }) {
  return (
    <Tap onPress={onPress} disabled={disabled || busy} tint="#1BB276" style={{ backgroundColor: rc.accent, borderRadius: 16, minHeight: 56, alignItems: 'center', paddingHorizontal: 16 }}>
      {busy ? <ActivityIndicator color={rc.ink} /> : <T size={17} weight="bold">{title}</T>}
    </Tap>
  );
}

export function SoftButton({ title, onPress, icon }: { title: string; onPress: () => void; icon?: IconName }) {
  return (
    <Tap onPress={onPress} tint="#E2E4DA" style={{ backgroundColor: rc.soft, paddingHorizontal: 18, alignSelf: 'flex-start', minHeight: 46 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {icon ? <Icon name={icon} size={20} color={rc.ink} /> : null}
        <T size={15} weight="semi">{title}</T>
      </View>
    </Tap>
  );
}

export function Chips<V extends string>({ options, value, onChange }: { options: { value: V; label: string }[]; value: V; onChange: (v: V) => void }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Tap key={o.value} selected={on} onPress={() => onChange(o.value)} tint={on ? rc.dark : '#E2E4DA'} style={{ backgroundColor: on ? rc.dark : rc.soft, paddingHorizontal: 18 }}>
            <T size={15} weight="semi" color={on ? rc.onDark : rc.ink}>{o.label}</T>
          </Tap>
        );
      })}
    </View>
  );
}

export function Input({ label, hideLabel, style, ...props }: TextInputProps & { label: string; hideLabel?: boolean }) {
  return (
    <View style={{ marginBottom: 10 }}>
      {hideLabel ? null : <T size={14} color={rc.grey} style={{ marginBottom: 4 }}>{label}</T>}
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={rc.grey}
        style={[{ height: 48, borderWidth: 1, borderColor: rc.field, borderRadius: 12, paddingHorizontal: 12, fontSize: 16, fontFamily: font.regular, color: rc.ink, backgroundColor: rc.card }, style]}
        {...props}
      />
    </View>
  );
}

export function Alert({ children }: { children: ReactNode }) {
  return (
    <View accessibilityRole="alert" style={{ backgroundColor: rc.dangerSoft, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 14, marginBottom: 10 }}>
      <T size={15} color={rc.danger}>{children}</T>
    </View>
  );
}

// One line for an option: name on the left, current value on the right. Opens its settings underneath.
export function OptionRow({ label, value, open, onPress, last, children }: { label: string; value: string; open: boolean; onPress: () => void; last?: boolean; children: ReactNode }) {
  return (
    <View style={{ borderBottomWidth: last ? 0 : 1, borderColor: rc.hair }}>
      <Tap onPress={onPress} expanded={open} label={`${label}: ${value}`} style={{ minHeight: 50, paddingHorizontal: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <T color={rc.grey}>{label}</T>
          <T weight="semi" lines={1} style={{ flex: 1, textAlign: 'right' }}>{value}</T>
          <Icon name={open ? 'chevron-up' : 'chevron-down'} size={20} color={rc.grey} />
        </View>
      </Tap>
      {open ? <View style={{ paddingHorizontal: 8, paddingTop: 4, paddingBottom: 14 }}>{children}</View> : null}
    </View>
  );
}

export function OptionTile({ label, value, open, onPress }: { label: string; value: string; open: boolean; onPress: () => void }) {
  return (
    <Tap onPress={onPress} expanded={open} label={`${label}: ${value}`} tint="#E2E4DA" style={{ flex: 1, backgroundColor: rc.soft, borderRadius: 14, minHeight: 58, paddingHorizontal: 12, borderWidth: 2, borderColor: open ? rc.dark : rc.soft }}>
      <T size={13} color="#54595D">{label}</T>
      <T weight="semi" lines={1}>{value}</T>
    </Tap>
  );
}
