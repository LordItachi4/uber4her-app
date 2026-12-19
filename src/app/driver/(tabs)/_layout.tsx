// The five driver tabs (Task D1). Only approved drivers get here; others go to apply or status.
// Uses Expo Router's built-in JavaScript tabs (expo-router/js-tabs), so no extra navigation package.
// DriverWorkProvider lives here so ride requests, live updates and location sharing keep running on every tab.
import { Redirect, router } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { Pressable, Text, View } from 'react-native';
import { useDriver } from '../../../driver/hooks/useDriver';
import { DriverWorkProvider } from '../../../driver/hooks/useDriverWork';
import { dc } from '../../../driver/theme';
import { Icon, type IconName } from '../../../driver/ui/Icon';
import { LoadingState } from '../../../driver/ui/States';
import { useAuth } from '../../../lib/auth';

const tabIcon = (name: IconName) => ({ color }: { color: unknown }) => <Icon name={name} color={String(color)} size={26} />;

function OnlinePill({ online }: { online: boolean }) {
  return (
    <View
      style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginRight: 4, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, borderWidth: 1, borderColor: online ? dc.accent : dc.onDarkMuted }}
      accessibilityLabel={online ? 'You are online' : 'You are offline'}
    >
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: online ? dc.accent : dc.onDarkMuted }} />
      <Text style={{ color: online ? dc.accent : dc.onDarkMuted, fontSize: 13, fontWeight: '700' }}>{online ? 'Online' : 'Offline'}</Text>
    </View>
  );
}

// Shield button: opens the Safety screen (SOS, share trip, contacts, report) from every tab (Task D2).
function SafetyButton() {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Safety and SOS"
      onPress={() => router.push('/driver/safety')}
      hitSlop={8}
      style={({ pressed }) => ({ width: 48, height: 48, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}
    >
      <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: dc.danger, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="shield-alert" color="#FFFFFF" size={22} />
      </View>
    </Pressable>
  );
}

export default function DriverTabs() {
  const { driver } = useDriver();
  const { profile } = useAuth();
  if (driver === undefined || !profile) return <LoadingState />;
  if (driver === null) return <Redirect href="/driver/apply" />;
  if (driver.status !== 'approved') return <Redirect href="/driver/status" />;

  return (
    <DriverWorkProvider driver={driver} me={profile}>
      <Tabs
        screenOptions={{
          headerStyle: { backgroundColor: dc.dark },
          headerTintColor: dc.onDark,
          headerTitleStyle: { color: dc.onDark, fontWeight: '700' },
          headerShadowVisible: false,
          headerRight: () => (
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <OnlinePill online={driver.is_online} />
              <SafetyButton />
            </View>
          ),
          tabBarStyle: { backgroundColor: dc.dark, borderTopColor: dc.dark, minHeight: 64 },
          tabBarActiveTintColor: dc.accent,
          tabBarInactiveTintColor: dc.onDarkMuted,
          tabBarLabelStyle: { fontSize: 12, fontWeight: '600' },
          sceneStyle: { backgroundColor: dc.page },
        }}
      >
        <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: tabIcon('home-variant') }} />
        <Tabs.Screen name="trips" options={{ title: 'Trips', tabBarIcon: tabIcon('car-clock') }} />
        <Tabs.Screen name="earnings" options={{ title: 'Earnings', tabBarIcon: tabIcon('wallet-outline') }} />
        <Tabs.Screen name="insights" options={{ title: 'Insights', tabBarIcon: tabIcon('chart-box-outline') }} />
        <Tabs.Screen name="account" options={{ title: 'Account', tabBarIcon: tabIcon('account-circle-outline') }} />
      </Tabs>
    </DriverWorkProvider>
  );
}
