// Insights: her rating and her minimum fare. Rates and demand by hour and area arrive in step D8.
import { Text } from 'react-native';
import { RatingBadge } from '../../../components/Stars';
import { MinimumFare } from '../../../driver/components/MinimumFare';
import { useDriver } from '../../../driver/hooks/useDriver';
import { dc, space, type } from '../../../driver/theme';
import { DriverScreen } from '../../../driver/ui/DriverScreen';
import { Hint, KeyValue, Section } from '../../../driver/ui/Section';
import { ComingLater } from '../../../driver/ui/States';
import { useAuth } from '../../../lib/auth';
import { usePricingConfig } from '../../../pricing/useQuote';

export default function Insights() {
  const { driver } = useDriver();
  const { profile } = useAuth();
  const pricing = usePricingConfig();
  if (!driver || !profile) return null;
  return (
    <DriverScreen>
      <Text accessibilityRole="header" style={{ fontSize: type.title, fontWeight: '800', color: dc.ink, marginBottom: space.s }}>Insights</Text>
      <Section title="Your rating">
        <KeyValue label="From riders" value={<RatingBadge avg={profile.rating_avg} count={profile.rating_count} />} />
        <Hint>The average of the stars riders gave you after trips.</Hint>
      </Section>
      <MinimumFare driver={driver} pricing={pricing} />
      <ComingLater step="D8" title="Your rates and busy times" body="Acceptance, cancellation and completion rates, and when and where riders ask for rides." />
    </DriverScreen>
  );
}
