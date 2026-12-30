// Account: profile, vehicle, documents with expiry and status, and sign out. All from her own rows.
// Safety (D2) links to the Safety and Emergency contacts screens; payment details, notification and security settings in D9.
import { router } from 'expo-router';
import { Text, View } from 'react-native';
import { DriverPhoto } from '../../../components/DriverPhoto';
import { MessagesCard } from '../../../components/MessagesCard';
import { DRIVING_DOCS, useDriver } from '../../../driver/hooks/useDriver';
import { dc, space, type } from '../../../driver/theme';
import { BigButton } from '../../../driver/ui/BigButton';
import { DocumentRow, formatDate } from '../../../driver/ui/DocumentRow';
import { DriverScreen } from '../../../driver/ui/DriverScreen';
import { Hint, KeyValue, Section } from '../../../driver/ui/Section';
import { StatusBadge } from '../../../driver/ui/StatusBadge';
import { ComingLater } from '../../../driver/ui/States';
import { useAuth } from '../../../lib/auth';

export default function Account() {
  const { driver } = useDriver();
  const { profile, signOut, switchAccount } = useAuth();
  if (!driver || !profile) return null;
  return (
    <DriverScreen>
      <Section>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.m }}>
          <DriverPhoto path={driver.selfie_path} name={profile.full_name} size={64} />
          <View style={{ flexShrink: 1 }}>
            <Text style={{ color: dc.ink, fontSize: type.title, fontWeight: '800' }}>{profile.full_name}</Text>
            <Text style={{ color: dc.grey, fontSize: type.body, marginTop: 2 }}>{profile.phone}</Text>
            <View style={{ marginTop: 6 }}>
              <StatusBadge text="Verified driver" tone="good" />
            </View>
          </View>
        </View>
        {driver.approved_at ? <Hint>Approved on {formatDate(driver.approved_at.slice(0, 10))}.</Hint> : null}
      </Section>

      <MessagesCard />

      <Section title="Vehicle">
        <KeyValue label="Car" value={`${driver.car_colour} ${driver.car_make}`} />
        <KeyValue label="Number plate" value={driver.plate} />
        <KeyValue label="Permit number" value={driver.permit_number} />
      </Section>

      <Section title="Documents">
        {DRIVING_DOCS.map((d) => (
          <DocumentRow key={d.key} label={d.label} date={driver[d.key]} />
        ))}
        <DocumentRow
          label="Police clearance"
          date={driver.police_clearance_date}
          note={`Issued ${formatDate(driver.police_clearance_date)} · checked when you were approved`}
          state={{ text: 'On file', tone: 'neutral' }}
        />
        <Hint>An expired document pauses you automatically. Changing a document sends your account back for a check.</Hint>
        <BigButton title="Update my documents" kind="secondary" size="normal" icon="file-document-outline" onPress={() => router.push('/driver/apply')} />
      </Section>

      <Section title="Safety">
        <Hint>SOS, sharing your trip, people to alert in an emergency, and reports.</Hint>
        <BigButton title="Safety and SOS" kind="secondary" size="normal" icon="shield-alert" onPress={() => router.push('/driver/safety')} />
        <BigButton title="Emergency contacts" kind="secondary" size="normal" icon="account-multiple-outline" onPress={() => router.push('/driver/contacts')} />
        <BigButton title="Report a problem" kind="secondary" size="normal" icon="flag-outline" onPress={() => router.push('/driver/report')} />
      </Section>
      <ComingLater step="D9" title="Payment details, notifications and security" body="Where payouts go once they exist, which alerts you get, and your password and sign-in settings." />

      {switchAccount ? <BigButton title="Use another account in this tab" kind="secondary" size="normal" onPress={switchAccount} style={{ marginTop: space.l }} /> : null}
      <BigButton title="Sign out" kind="secondary" size="normal" onPress={signOut} style={{ marginTop: space.l }} />
    </DriverScreen>
  );
}
