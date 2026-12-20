// The go-online check list (Task D3). Shown when driver_go_online refuses: every check, passed or failed,
// each failed one with its reason from the server and a way to fix it. Nothing here decides anything:
// the server runs the checks; the phone only adds why it could not find a position.
import { router } from 'expo-router';
import { Linking, Platform, Text, View } from 'react-native';
import type { FailedCheck, GoOnlineResult } from '../hooks/useDriverWork';
import { dc, space, type } from '../theme';
import { BigButton } from '../ui/BigButton';
import { Icon } from '../ui/Icon';
import { Hint, Notice, Section } from '../ui/Section';

const CHECKS: { key: FailedCheck['check']; label: string }[] = [
  { key: 'approved', label: 'Approved by the team' },
  { key: 'account', label: 'Account active' },
  { key: 'documents', label: 'Documents in date' },
  { key: 'location', label: 'Location found' },
];

function phoneReason(r: Extract<GoOnlineResult, { online: false }>) {
  if (!r.fix || r.fix.ok) return null;
  if (r.fix.reason === 'denied')
    return r.fix.canAskAgain ? 'You did not allow location for this app.' : 'Location is turned off for this app in your phone settings.';
  return 'Your phone could not find your position. Move near a window or outside and try again.';
}

export function GoOnlineSheet({ result, onRetry, retrying, onClose }: {
  result: Extract<GoOnlineResult, { online: false }>;
  onRetry: () => void;
  retrying: boolean;
  onClose: () => void;
}) {
  const failed = new Map(result.failed.map((f) => [f.check, f.message]));
  const phone = phoneReason(result);
  if (phone) failed.set('location', phone);
  const denied = result.fix && !result.fix.ok && result.fix.reason === 'denied';

  return (
    <Section title="You can't go online yet">
      {result.error ? <Notice tone="error">{`Could not reach the server: ${result.error}`}</Notice> : null}
      {CHECKS.map((c) => {
        const why = failed.get(c.key);
        const ok = !why && !result.error;
        return (
          <View key={c.key} style={{ flexDirection: 'row', gap: space.m, paddingVertical: space.s, borderBottomWidth: 1, borderColor: dc.line }}
            accessible accessibilityLabel={`${c.label}: ${ok ? 'passed' : why ?? 'not checked'}`}>
            <Icon name={ok ? 'check-circle' : why ? 'close-circle' : 'help-circle-outline'} color={ok ? dc.accentText : why ? dc.danger : dc.grey} size={24} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: dc.ink, fontSize: type.body, fontWeight: '700' }}>{c.label}</Text>
              {why ? <Text style={{ color: dc.ink, fontSize: type.body, marginTop: 2, lineHeight: 21 }}>{why}</Text> : null}
              {why && c.key === 'documents' ? (
                <BigButton title="Update my documents" kind="secondary" size="normal" icon="file-document-outline" onPress={() => router.push('/driver/apply')} />
              ) : null}
              {why && c.key === 'location' && denied && Platform.OS !== 'web' ? (
                <BigButton title="Open phone settings" kind="secondary" size="normal" icon="cog-outline" onPress={() => Linking.openSettings()} />
              ) : null}
              {why && (c.key === 'approved' || c.key === 'account') ? (
                <Hint>The team will contact you. There is no support phone line yet.</Hint>
              ) : null}
            </View>
          </View>
        );
      })}
      <BigButton title="Try again" icon="refresh" busy={retrying} onPress={onRetry} style={{ marginTop: space.m }} />
      <BigButton title="Close" kind="secondary" size="normal" onPress={onClose} />
    </Section>
  );
}
