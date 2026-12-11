// A driver's selfie, round. Shows initials while loading or when there is no photo.
import { Image, Text, View } from 'react-native';
import { useSelfieUrl } from '../lib/selfie';
import { colors } from './ui';

export function DriverPhoto({ path, name, size = 48, uri }: { path?: string | null; name?: string; size?: number; uri?: string | null }) {
  const signed = useSelfieUrl(uri ? null : path);
  const src = uri ?? signed;
  const initials = (name ?? '?')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
  const box = { width: size, height: size, borderRadius: size / 2 };
  return src ? (
    <Image source={{ uri: src }} style={[box, { backgroundColor: colors.line }]} accessibilityLabel={`Photo of ${name ?? 'the driver'}`} />
  ) : (
    <View style={[box, { backgroundColor: colors.charcoal, alignItems: 'center', justifyContent: 'center' }]} accessibilityLabel={`No photo of ${name ?? 'the driver'}`}>
      <Text style={{ color: '#fff', fontWeight: '700', fontSize: size * 0.36 }}>{initials}</Text>
    </View>
  );
}
