// Home: online switch, today, messages, then either her current ride or the open requests near her.
// Every action uses the same server calls as before D1. The map and nearby demand arrive in step D3.
import { useState } from 'react';
import { Text, View } from 'react-native';
import { DriverPhoto } from '../../../components/DriverPhoto';
import { MessagesCard } from '../../../components/MessagesCard';
import { FareChangeBox, NegotiationHistory } from '../../../components/Negotiation';
import { FinishUp } from '../../../driver/components/FinishUp';
import { RequestCard } from '../../../driver/components/RequestCard';
import { TripCard } from '../../../driver/components/TripCard';
import { expiringSoon, useDriver } from '../../../driver/hooks/useDriver';
import { useAct, useDriverWork } from '../../../driver/hooks/useDriverWork';
import { todayTotals } from '../../../driver/earnings';
import { dc, space, type } from '../../../driver/theme';
import { BigButton } from '../../../driver/ui/BigButton';
import { DriverScreen } from '../../../driver/ui/DriverScreen';
import { Heading, Hint, Notice, Section } from '../../../driver/ui/Section';
import { StatTile } from '../../../driver/ui/StatTile';
import { ComingLater, EmptyState } from '../../../driver/ui/States';
import { useAuth } from '../../../lib/auth';
import { money } from '../../../lib/fares';
import { usePricingConfig } from '../../../pricing/useQuote';

export default function Home() {
  const { driver } = useDriver();
  const { profile } = useAuth();
  const w = useDriverWork();
  const pricing = usePricingConfig();
  const { busy, act } = useAct(w.load);
  const [toggling, setToggling] = useState(false);
  if (!driver || !profile) return null;
  const me = profile;

  // Nearest pickups first; hide requests she passed on.
  const away = (r: { km_from_me: number | null }) => (r.km_from_me != null ? Number(r.km_from_me) : 999);
  const visibleOpen = w.open
    .filter((r) => w.myOffers.find((o) => o.ride_id === r.id)?.status !== 'rejected')
    .sort((a, b) => away(a) - away(b));
  const soon = expiringSoon(driver);
  const today = todayTotals(w.done);

  async function toggle() {
    setToggling(true);
    await w.setOnline(!driver!.is_online);
    setToggling(false);
  }

  return (
    <DriverScreen onRefresh={w.load}>
      <Section tone="dark">
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.m }}>
          <View style={{ borderWidth: 3, borderColor: driver.is_online ? dc.accent : 'transparent', borderRadius: 32, padding: 2 }}>
            <DriverPhoto path={driver.selfie_path} name={me.full_name} size={52} />
          </View>
          <View style={{ flexShrink: 1 }}>
            <Text style={{ color: dc.onDark, fontSize: type.title, fontWeight: '800' }}>{driver.is_online ? 'You are online' : 'You are offline'}</Text>
            <Text style={{ color: dc.onDarkMuted, fontSize: type.body, marginTop: 2 }}>{driver.car_colour} {driver.car_make} · {driver.plate}</Text>
          </View>
        </View>
        {!w.current && (
          <BigButton
            title={driver.is_online ? 'Go offline' : 'Go online'}
            kind={driver.is_online ? 'secondary' : 'primary'}
            icon="power"
            busy={toggling}
            onPress={toggle}
            style={{ marginTop: space.l }}
            accessibilityHint={driver.is_online ? 'Stops new ride requests' : 'Starts showing you ride requests and sharing your location'}
          />
        )}
        {driver.is_online && <Text style={{ color: dc.onDarkMuted, fontSize: type.small, marginTop: space.s }}>Keep the app open so riders can see where you are.</Text>}
        {/* During a trip the trip card comes straight after this, so today's totals step aside. */}
        {!w.current && (
          <>
            <View style={{ flexDirection: 'row', gap: space.s, marginTop: space.l }}>
              <StatTile tone="dark" label="Kept today" value={money(today.kept)} />
              <StatTile tone="dark" label="Trips today" value={String(today.trips)} />
            </View>
            <Text style={{ color: dc.onDarkMuted, fontSize: type.small, marginTop: space.s }}>From your completed trips. Step D7 moves this total to the server.</Text>
          </>
        )}
      </Section>

      {soon.length > 0 && (
        <Notice>{soon.map((d) => d.label).join(', ')} expire{soon.length === 1 ? 's' : ''} within 30 days. Renew and update your documents in Account so you are not paused.</Notice>
      )}

      <MessagesCard />

      {w.current ? (
        <>
          <TripCard ride={w.current} rider={w.rider} me={me} busy={busy} act={act} />
          <FareChangeBox ride={w.current} meId={me.id} />
          <NegotiationHistory rideId={w.current.id} refreshKey={`${w.current.fare}-${w.current.status}`} />
        </>
      ) : driver.is_online ? (
        <>
          <Heading>Ride requests near you</Heading>
          {!w.loaded ? (
            <Hint>Loading requests…</Hint>
          ) : visibleOpen.length === 0 ? (
            <Section>
              <EmptyState icon="car-outline" title="No requests right now" body="New requests appear here by themselves, and your phone also gets a notification." />
            </Section>
          ) : (
            visibleOpen.map((r) => (
              <RequestCard key={r.id} ride={r} myOffer={w.myOffers.find((o) => o.ride_id === r.id)} driver={driver} pricing={pricing} onDone={w.load} />
            ))
          )}
        </>
      ) : (
        <Section>
          <EmptyState icon="power" title="You are offline" body="Go online to see ride requests near you." />
        </Section>
      )}

      {w.done
        .filter((r) => !r.paid || !w.ratedRides.has(r.id))
        .slice(0, 5)
        .map((r) => (
          <FinishUp key={r.id} ride={r} rider={w.people[r.rider_id]} rated={w.ratedRides.has(r.id)} onDone={w.load} />
        ))}

      {!w.current && <ComingLater step="D3" title="Map and nearby demand" body="A map with your position and the areas where riders are asking for rides." />}
    </DriverScreen>
  );
}
