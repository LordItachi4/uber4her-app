// After a trip: confirm the fare was paid and rate the rider. Same server calls as before D1
// (confirm_payment, rate_ride).
import { useState } from 'react';
import { View } from 'react-native';
import { RateBox } from '../../components/Stars';
import { showDialog } from '../../lib/dialog';
import { money } from '../../lib/fares';
import { errorText, supabase } from '../../lib/supabase';
import { PAYMENT_LABEL, type Partner, type Ride } from '../../lib/types';
import { space } from '../theme';
import { BigButton } from '../ui/BigButton';
import { Hint, KeyValue, Notice, Section } from '../ui/Section';

export function FinishUp({ ride, rider, rated, onDone }: { ride: Ride; rider?: Partner; rated: boolean; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <Section title={`Finish up · ${ride.code}`}>
      <KeyValue label="Rider" value={rider?.first_name ?? '…'} />
      <KeyValue label="Trip" value={`${ride.pickup_area ?? ride.pickup_text} → ${ride.dropoff_area ?? ride.dropoff_text}`} />
      <KeyValue label="Fare" value={`${money(ride.fare)} · ${PAYMENT_LABEL[ride.payment_method]}`} money />
      {!ride.paid ? (
        <>
          <BigButton
            title={`I received ${money(ride.fare)}`}
            busy={busy}
            onPress={async () => {
              setBusy(true);
              const { error } = await supabase.rpc('confirm_payment', { ride: ride.id });
              setBusy(false);
              if (error) showDialog('Could not confirm', errorText(error));
              onDone();
            }}
          />
          <Hint>Not paid? Leave this open and tell support; the team will follow up.</Hint>
        </>
      ) : (
        <View style={{ marginTop: space.s }}>
          <Notice tone="info" icon="check-circle">Payment confirmed.</Notice>
        </View>
      )}
      {!rated && (
        <View style={{ marginTop: space.m }}>
          <RateBox
            title={`Rate ${rider?.first_name ?? 'the rider'}`}
            onSubmit={async (stars, comment) => {
              const { error } = await supabase.rpc('rate_ride', { ride: ride.id, stars, comment });
              if (error) showDialog('Could not send rating', errorText(error));
              onDone();
            }}
          />
        </View>
      )}
    </Section>
  );
}
