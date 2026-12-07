import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { colors } from '../components/ui';
import { AuthProvider } from '../lib/auth';
import { BRAND } from '../lib/config';

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <StatusBar style="dark" />
        <Stack
          screenOptions={{
            headerTintColor: colors.accent,
            headerTitleStyle: { color: colors.ink },
            contentStyle: { backgroundColor: colors.bg },
          }}
        >
          <Stack.Screen name="index" options={{ headerShown: false }} />
          <Stack.Screen name="sign-in" options={{ title: BRAND }} />
          <Stack.Screen name="rider/index" options={{ title: 'Book a ride', headerBackVisible: false }} />
          <Stack.Screen name="rider/ride/[id]" options={{ title: 'Your ride' }} />
          <Stack.Screen name="driver/index" options={{ title: 'Driver', headerBackVisible: false }} />
          <Stack.Screen name="admin/index" options={{ title: 'Admin', headerBackVisible: false }} />
        </Stack>
      </AuthProvider>
    </SafeAreaProvider>
  );
}
