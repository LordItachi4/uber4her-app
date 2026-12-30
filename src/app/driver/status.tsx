// Waiting for approval, or paused by the team. Shows the team's note and messages.
import { Redirect, router } from 'expo-router';
import { Text, View } from 'react-native';
import { MessagesCard } from '../../components/MessagesCard';
import { useDriver } from '../../driver/hooks/useDriver';
import { dc, space, type } from '../../driver/theme';
import { BigButton } from '../../driver/ui/BigButton';
import { DriverScreen } from '../../driver/ui/DriverScreen';
import { Icon } from '../../driver/ui/Icon';
import { Notice } from '../../driver/ui/Section';
import { LoadingState } from '../../driver/ui/States';
import { useAuth } from '../../lib/auth';

export default function Status() {
  const { driver } = useDriver();
  const { signOut, switchAccount } = useAuth();
  if (driver === undefined) return <LoadingState />;
  if (driver === null) return <Redirect href="/driver/apply" />;
  if (driver.status === 'approved') return <Redirect href="/driver" />;
  const pending = driver.status === 'pending';
  return (
    <DriverScreen>
      <View style={{ alignItems: 'center', paddingVertical: space.xl }}>
        <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: pending ? dc.accentSoft : dc.dangerSoft, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={pending ? 'clock-outline' : 'account-cancel'} size={36} color={pending ? dc.accentText : dc.danger} />
        </View>
        <Text accessibilityRole="header" style={{ fontSize: type.title + 4, fontWeight: '800', color: dc.ink, marginTop: space.m, textAlign: 'center' }}>
          {pending ? 'Checking your documents' : 'Account paused'}
        </Text>
        <Text style={{ color: dc.grey, fontSize: type.body, lineHeight: 22, marginTop: space.s, textAlign: 'center' }}>
          {pending
            ? 'We are checking your permit and documents. Bring the originals to your onboarding meeting. You can start driving once approved.'
            : 'You cannot take rides right now. Please contact support.'}
        </Text>
      </View>
      {driver.admin_note ? <Notice icon="message-text-outline">Note from the team: {driver.admin_note}</Notice> : null}
      <MessagesCard />
      <BigButton title="Update my documents" kind="secondary" size="normal" icon="file-document-outline" onPress={() => router.push('/driver/apply')} />
      {switchAccount ? <BigButton title="Use another account in this tab" kind="secondary" size="normal" onPress={switchAccount} style={{ marginTop: space.xl }} /> : null}
      <BigButton title="Sign out" kind="secondary" size="normal" onPress={signOut} style={{ marginTop: space.xl }} />
    </DriverScreen>
  );
}
