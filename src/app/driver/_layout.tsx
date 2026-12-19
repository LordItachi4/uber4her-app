// Driver section (Task D1). Loads her driver row once for every driver screen, then:
//   (tabs)  approved drivers: Home, Trips, Earnings, Insights, Account
//   apply   apply to drive, or update documents
//   status  pending review or paused
//   safety, contacts, report  SOS, trip sharing, emergency contacts, reports (Task D2)
import { Stack } from 'expo-router';
import { DriverProvider } from '../../driver/hooks/useDriver';
import { dc } from '../../driver/theme';

export default function DriverLayout() {
  return (
    <DriverProvider>
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: dc.dark },
          headerTintColor: dc.onDark,
          headerTitleStyle: { color: dc.onDark, fontWeight: '700' },
          contentStyle: { backgroundColor: dc.page },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="apply" options={{ title: 'Driver application' }} />
        <Stack.Screen name="status" options={{ title: 'Your application', headerBackVisible: false }} />
        <Stack.Screen name="safety" options={{ title: 'Safety' }} />
        <Stack.Screen name="contacts" options={{ title: 'Emergency contacts' }} />
        <Stack.Screen name="report" options={{ title: 'Report a problem' }} />
      </Stack>
    </DriverProvider>
  );
}
