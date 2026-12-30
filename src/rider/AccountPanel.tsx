// Her rides and account, opened from the buttons on the map.
import { router } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '../driver/ui/Icon';
import { useAuth } from '../lib/auth';
import { STATUS_LABEL, type Ride } from '../lib/types';
import { rc } from './theme';
import { Overlay, SoftButton, T, Tap } from './ui';

export function AccountPanel({ wide, rides, onClose }: { wide: boolean; rides: Ride[]; onClose: () => void }) {
  const { profile, signOut, switchAccount } = useAuth();
  const insets = useSafeAreaInsets();
  const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Africa/Windhoek' });
  return (
    <Overlay wide={wide} side="right" onClose={onClose}>
        <View style={{ flexDirection: 'row', alignItems: 'center', padding: 16, paddingTop: 16 + (wide ? 0 : insets.top), paddingBottom: 8, paddingLeft: 24 }}>
          <View style={{ flex: 1 }}>
            <T heading size={22} weight="bold" lines={1}>{profile?.full_name}</T>
            {profile?.phone ? <T size={15} color={rc.grey}>{profile.phone}</T> : null}
          </View>
          <Tap onPress={onClose} label="Close" style={{ width: 44, alignItems: 'center' }}>
            <Icon name="close" size={24} color={rc.ink} />
          </Tap>
        </View>
        <ScrollView style={wide ? { flexGrow: 0, flexShrink: 1 } : undefined} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 + insets.bottom }}>
          <T heading size={17} weight="bold" style={{ marginTop: 12, marginBottom: 4, marginLeft: 8 }}>My rides</T>
          {rides.length ? (
            rides.map((r) => (
              <Tap key={r.id} onPress={() => { onClose(); router.push(`/rider/ride/${r.id}`); }} style={{ minHeight: 60, paddingHorizontal: 8 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <View style={{ flex: 1 }}>
                    <T weight="semi" lines={1}>{r.dropoff_text}</T>
                    <T size={14} color={rc.grey}>{day(r.created_at)}, {STATUS_LABEL[r.status].toLowerCase()}</T>
                  </View>
                  <Icon name="chevron-right" size={22} color={rc.grey} />
                </View>
              </Tap>
            ))
          ) : (
            <T size={15} color={rc.grey} style={{ marginLeft: 8 }}>Your rides will show here.</T>
          )}
          <View style={{ gap: 8, marginTop: 20, marginLeft: 8 }}>
            {switchAccount ? <SoftButton title="Use another account in this tab" onPress={switchAccount} /> : null}
            <SoftButton title="Sign out" icon="logout" onPress={signOut} />
          </View>
        </ScrollView>
    </Overlay>
  );
}
