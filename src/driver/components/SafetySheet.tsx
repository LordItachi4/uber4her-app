// The driver Safety screen (Task D2), opened from the shield in the top bar on every tab.
// Everything here is real: SOS calls raise_sos, sharing calls create_trip_share, reports call
// report_incident. Messages to her contacts go out through her own SMS app; the screen says so.
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { EMERGENCY_NUMBER } from '../../lib/config';
import { callPolice, loadContacts, raiseSos, sendLocationToContacts, shareTripLink, tripText, type EmergencyContact } from '../../lib/safety';
import { supabase } from '../../lib/supabase';
import type { Ride } from '../../lib/types';
import { dc, radius, space, type } from '../theme';
import { BigButton } from '../ui/BigButton';
import { Icon } from '../ui/Icon';
import { Hint, KeyValue, Notice, Section } from '../ui/Section';

const ACTIVE = ['accepted', 'arrived', 'in_progress'];

// Her current ride, if any. The Safety screen sits outside the tabs, so it looks the ride up itself.
export function useMyActiveRide(driverId: string | undefined) {
  const [ride, setRide] = useState<Ride | null | undefined>(undefined);
  const load = useCallback(async () => {
    if (!driverId) return;
    const { data } = await supabase.from('rides').select('*').eq('driver_id', driverId).in('status', ACTIVE).order('created_at', { ascending: false }).limit(1);
    setRide(((data as Ride[] | null) ?? [])[0] ?? null);
  }, [driverId]);
  useEffect(() => {
    load();
  }, [load]);
  return { ride, reload: load };
}

export function SafetySheet({ driverId }: { driverId: string }) {
  const { ride } = useMyActiveRide(driverId);
  const [contacts, setContacts] = useState<EmergencyContact[] | null>(null);
  const [lastSos, setLastSos] = useState<'sent' | 'failed' | null>(null);
  useEffect(() => {
    loadContacts().then(setContacts);
  }, []);

  return (
    <View>
      <View style={{ backgroundColor: dc.dark, borderRadius: radius, padding: space.l, marginBottom: space.m }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s }}>
          <Icon name="shield-alert" color={dc.onDark} size={26} />
          <Text accessibilityRole="header" style={{ color: dc.onDark, fontSize: type.title, fontWeight: '800' }}>In danger?</Text>
        </View>
        <Text style={{ color: dc.onDarkMuted, fontSize: type.body, marginTop: 6, lineHeight: 21 }}>
          {ride ? `SOS alerts the safety team at once, with your location and ride ${ride.code}.` : 'SOS alerts the safety team at once, with your location.'} No confirm step.
        </Text>
        <BigButton title="SOS – I need help" kind="danger" icon="alert-octagon" onPress={() => raiseSos(ride ?? null, (ok) => setLastSos(ok ? 'sent' : 'failed'))} style={{ marginTop: space.m }} />
        <BigButton title={`Call police (${EMERGENCY_NUMBER})`} kind="secondary" size="normal" icon="phone" onPress={callPolice} />
      </View>
      {lastSos === 'sent' && <Notice tone="info" icon="check-circle-outline">The team has your alert. Press SOS again to add your newest location.</Notice>}
      {lastSos === 'failed' && <Notice tone="error">{`Your last alert did not reach the team. Call the police on ${EMERGENCY_NUMBER} if you are in danger.`}</Notice>}

      <Section title="Share your trip">
        {ride ? (
          <>
            <KeyValue label="Current ride" value={ride.code} />
            <Hint>Makes a link that shows your car, number plate, your position and the trip status. It works for 12 hours and stops when the trip ends. No phone numbers or addresses are shown.</Hint>
            <BigButton
              title={contacts?.length ? 'Send trip link to my contacts' : 'Share trip link'}
              kind="secondary"
              size="normal"
              icon="share-variant"
              onPress={() => shareTripLink(ride, `I'm driving a ride (booking ${ride.code}) from ${ride.pickup_area ?? ride.pickup_text} to ${ride.dropoff_area ?? ride.dropoff_text}.`, (contacts ?? []).map((c) => c.phone))}
            />
          </>
        ) : (
          <Hint>You can share a live link once you have accepted a ride.</Hint>
        )}
        <BigButton title="Text my location to contacts" kind="secondary" size="normal" icon="map-marker-radius" onPress={() => sendLocationToContacts(ride ?? null)} />
        <Hint>Messages go out from your own phone's SMS app, so normal SMS charges apply. We do not send them for you.</Hint>
      </Section>

      <Section title="Emergency contacts" right={<Text style={{ color: dc.grey, fontSize: type.small }}>{contacts ? `${contacts.length} of 3` : ''}</Text>}>
        {contacts?.length ? contacts.map((c) => <KeyValue key={c.id} label={c.relationship ? `${c.name} (${c.relationship})` : c.name} value={c.phone} />) : (
          <Hint>No contacts yet. Add up to 3 people you trust.</Hint>
        )}
        <BigButton title={contacts?.length ? 'Edit contacts' : 'Add contacts'} kind="secondary" size="normal" icon="account-multiple-plus-outline" onPress={() => router.push('/driver/contacts')} />
      </Section>

      <Section title="Report a problem">
        <Hint>For something that is not an emergency: a passenger's behaviour, harassment, an unsafe place, damage or payment.</Hint>
        <BigButton title="Report a problem" kind="secondary" size="normal" icon="flag-outline" onPress={() => router.push(ride ? `/driver/report?ride=${ride.id}` : '/driver/report')} />
      </Section>

      <Notice tone="warn">{`There is no support phone line yet. In an emergency, call the police on ${EMERGENCY_NUMBER}.`}</Notice>
    </View>
  );
}
