// The current ride, filling Home while she has one. Same steps and server calls as before D1:
// advance_ride (arrived, in_progress, completed) and cancel_ride with the two listed reasons.
// SOS and Share use the D2 safety flow (raise_sos, create_trip_share). The PIN check is D5.
import { Text, View } from 'react-native';
import { RatingBadge } from '../../components/Stars';
import { openLink, showDialog } from '../../lib/dialog';
import { money } from '../../lib/fares';
import { mapsLink } from '../../lib/location';
import { loadContacts, raiseSos, shareTripLink } from '../../lib/safety';
import { supabase } from '../../lib/supabase';
import { PASSENGER_LABEL, PAYMENT_LABEL, type Profile, type Ride } from '../../lib/types';
import { dc, radius, space, type } from '../theme';
import { BigButton } from '../ui/BigButton';
import { Icon } from '../ui/Icon';
import { KeyValue } from '../ui/Section';

const STEP_LABEL: Record<string, { title: string; hint: string }> = {
  accepted: { title: 'Driving to pickup', hint: 'Tap "I have arrived" when you are at the pickup.' },
  arrived: { title: 'At the pickup', hint: 'Check every passenger against the names below before you start.' },
  in_progress: { title: 'Trip in progress', hint: 'Complete the trip at the drop-off and collect the fare.' },
};

export function TripCard({ ride, rider, me, busy, act }: {
  ride: Ride; rider: Profile | null; me: Profile; busy: string | null;
  act: (key: string, fn: () => PromiseLike<{ error: unknown }>) => void;
}) {
  const step = STEP_LABEL[ride.status] ?? { title: ride.status, hint: '' };

  function refuse() {
    showDialog(
      'Refuse this ride?',
      'Use this if someone is trying to ride who is not on the booking, or you feel unsafe.',
      [
        { text: 'Back', style: 'cancel' },
        {
          text: 'Passenger not on booking',
          style: 'destructive',
          onPress: () => act('refuse', () => supabase.rpc('cancel_ride', { ride: ride.id, reason: 'Passenger not listed on the booking' })),
        },
        {
          text: 'I feel unsafe',
          style: 'destructive',
          onPress: () => act('refuse', () => supabase.rpc('cancel_ride', { ride: ride.id, reason: 'Driver felt unsafe' })),
        },
      ],
    );
  }

  return (
    <View style={{ borderRadius: radius, overflow: 'hidden', borderWidth: 2, borderColor: dc.accent, backgroundColor: dc.card, marginBottom: space.m }}>
      <View style={{ backgroundColor: dc.dark, padding: space.l }}>
        <Text style={{ color: dc.accent, fontSize: type.small, fontWeight: '700' }}>CURRENT RIDE · {ride.code}</Text>
        <Text accessibilityRole="header" style={{ color: dc.onDark, fontSize: type.title, fontWeight: '800', marginTop: 2 }}>{step.title}</Text>
        <Text style={{ color: dc.onDarkMuted, fontSize: type.body, marginTop: 4 }}>{step.hint}</Text>
      </View>

      <View style={{ padding: space.l }}>
        {/* The one main action for this step comes first, at full width. */}
        {ride.status === 'accepted' && (
          <>
            <BigButton title="I have arrived" icon="map-marker-outline" busy={busy === 'adv'} onPress={() => act('adv', () => supabase.rpc('advance_ride', { ride: ride.id, new_status: 'arrived' }))} />
            <BigButton title="Navigate to pickup" kind="dark" size="normal" icon="navigation-variant" onPress={() => openLink(mapsLink(ride.pickup_lat, ride.pickup_lng, ride.pickup_text))} />
          </>
        )}
        {ride.status === 'arrived' && (
          <BigButton
            title="Names checked: start trip"
            icon="check-circle"
            busy={busy === 'adv'}
            onPress={() => act('adv', () => supabase.rpc('advance_ride', { ride: ride.id, new_status: 'in_progress' }))}
          />
        )}
        {ride.status === 'in_progress' && (
          <>
            <BigButton
              title={`Complete trip · collect ${money(ride.fare)}`}
              icon="flag-checkered"
              busy={busy === 'adv'}
              onPress={() => act('adv', () => supabase.rpc('advance_ride', { ride: ride.id, new_status: 'completed' }))}
            />
            <BigButton title="Navigate to drop-off" kind="dark" size="normal" icon="navigation-variant" onPress={() => openLink(mapsLink(ride.dropoff_lat, ride.dropoff_lng, ride.dropoff_text))} />
          </>
        )}

        <View style={{ marginTop: space.l }}>
          <KeyValue label="Rider" value={rider?.full_name ?? '…'} />
          <KeyValue label="Rider rating" value={<RatingBadge avg={rider?.rating_avg} count={rider?.rating_count} />} />
          <KeyValue label="Pickup" value={ride.pickup_text} />
          <KeyValue label="Drop-off" value={ride.dropoff_text} />
          <KeyValue label="Payment" value={PAYMENT_LABEL[ride.payment_method]} />
          <KeyValue label="Agreed fare" value={money(ride.fare)} money strong />
          {ride.driver_earnings != null && <KeyValue label="You keep" value={`${money(ride.driver_earnings)} after ${ride.commission_pct ?? 0}%`} money />}
          {ride.notes ? <KeyValue label="Notes" value={ride.notes} /> : null}
        </View>

        <View style={{ backgroundColor: dc.page, borderRadius: 10, padding: space.m, marginTop: space.m }}>
          <Text style={{ color: dc.ink, fontSize: type.body, fontWeight: '700', marginBottom: 6 }}>Only these people may ride:</Text>
          {ride.passengers.map((p, i) => (
            <Text key={i} style={{ color: dc.ink, fontSize: type.large, paddingVertical: 2 }}>
              {i + 1}. {p.name} – {PASSENGER_LABEL[p.type]}
            </Text>
          ))}
        </View>

        {rider && <BigButton title="Call rider" kind="secondary" size="normal" icon="phone" onPress={() => openLink(`tel:${rider.phone}`, `Call ${rider.phone}`)} />}
        {ride.status !== 'in_progress' && <BigButton title="Refuse ride" kind="secondary" size="normal" busy={busy === 'refuse'} onPress={refuse} />}

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: space.l }}>
          <Icon name="shield-alert" color={dc.danger} size={18} />
          <Text style={{ color: dc.grey, fontSize: type.small, flex: 1 }}>SOS alerts the safety team with your location, then offers the police.</Text>
        </View>
        <BigButton title="SOS – I need help" kind="danger" icon="alert-octagon" onPress={() => raiseSos(ride)} />
        <BigButton
          title="Share trip"
          kind="secondary"
          size="normal"
          icon="share-variant"
          onPress={async () => {
            const contacts = await loadContacts();
            shareTripLink(ride, `I'm driving a ride (booking ${ride.code}) from ${ride.pickup_area ?? ride.pickup_text} to ${ride.dropoff_area ?? ride.dropoff_text}.`, contacts.map((c) => c.phone));
          }}
        />
      </View>
    </View>
  );
}
