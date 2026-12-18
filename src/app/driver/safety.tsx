// Safety screen (Task D2). Opened from the shield button in the top bar, online or offline.
import { useAuth } from '../../lib/auth';
import { SafetySheet } from '../../driver/components/SafetySheet';
import { DriverScreen } from '../../driver/ui/DriverScreen';
import { LoadingState } from '../../driver/ui/States';

export default function Safety() {
  const { profile } = useAuth();
  if (!profile) return <LoadingState />;
  return (
    <DriverScreen>
      <SafetySheet driverId={profile.id} />
    </DriverScreen>
  );
}
