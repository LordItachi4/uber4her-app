// Apply to drive (no driver row yet) or update documents (from Account or the status screen).
import { router } from 'expo-router';
import { ApplicationForm } from '../../driver/components/ApplicationForm';
import { useDriver } from '../../driver/hooks/useDriver';
import { BigButton } from '../../driver/ui/BigButton';
import { DriverScreen } from '../../driver/ui/DriverScreen';
import { LoadingState } from '../../driver/ui/States';
import { useAuth } from '../../lib/auth';

export default function Apply() {
  const { driver, reload } = useDriver();
  const { signOut, switchAccount } = useAuth();
  if (driver === undefined) return <LoadingState />;
  return (
    <DriverScreen>
      <ApplicationForm
        existing={driver}
        onDone={async () => {
          await reload();
          router.replace('/driver');
        }}
      />
      {driver ? (
        <BigButton title="Cancel" kind="secondary" size="normal" onPress={() => (router.canGoBack() ? router.back() : router.replace('/driver'))} />
      ) : (
        <>
          {switchAccount ? <BigButton title="Use another account in this tab" kind="secondary" size="normal" onPress={switchAccount} style={{ marginTop: 24 }} /> : null}
          <BigButton title="Sign out" kind="secondary" size="normal" onPress={signOut} style={{ marginTop: 24 }} />
        </>
      )}
    </DriverScreen>
  );
}
