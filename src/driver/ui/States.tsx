// One look for loading, nothing yet, failed to load, and "arrives in a later step".
import { ActivityIndicator, Text, View } from 'react-native';
import { dc, space, type } from '../theme';
import { BigButton } from './BigButton';
import { Icon, type IconName } from './Icon';

export function LoadingState({ label = 'Loading…' }: { label?: string }) {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xxl, backgroundColor: dc.page }} accessibilityLabel={label}>
      <ActivityIndicator color={dc.accentText} size="large" />
      <Text style={{ color: dc.grey, marginTop: space.m, fontSize: type.body }}>{label}</Text>
    </View>
  );
}

export function EmptyState({ icon = 'information-outline', title, body }: { icon?: IconName; title: string; body?: string }) {
  return (
    <View style={{ alignItems: 'center', paddingVertical: space.xl, paddingHorizontal: space.l }}>
      <Icon name={icon} color={dc.grey} size={32} />
      <Text style={{ color: dc.ink, fontSize: type.large, fontWeight: '700', marginTop: space.s, textAlign: 'center' }}>{title}</Text>
      {body ? <Text style={{ color: dc.grey, fontSize: type.body, marginTop: 4, textAlign: 'center', lineHeight: 21 }}>{body}</Text> : null}
    </View>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View style={{ paddingVertical: space.l }}>
      <EmptyState icon="alert-circle-outline" title="Could not load this" body={message} />
      {onRetry ? <BigButton title="Try again" kind="secondary" size="normal" onPress={onRetry} /> : null}
    </View>
  );
}

/** A clearly labelled placeholder for a part that a later task (D2 to D9) builds. Never shows numbers. */
export function ComingLater({ step, title, body }: { step: string; title: string; body: string }) {
  return (
    <View style={{ borderRadius: 12, borderWidth: 1, borderStyle: 'dashed', borderColor: dc.line, padding: space.l, marginBottom: space.m, backgroundColor: dc.card }}>
      <Text style={{ color: dc.grey, fontSize: type.small, fontWeight: '700' }}>COMING IN STEP {step}</Text>
      <Text style={{ color: dc.ink, fontSize: type.large, fontWeight: '700', marginTop: 4 }}>{title}</Text>
      <Text style={{ color: dc.grey, fontSize: type.body, marginTop: 4, lineHeight: 21 }}>{body}</Text>
    </View>
  );
}
