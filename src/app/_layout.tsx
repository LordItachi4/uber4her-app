import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { colors } from '../components/ui';
import { Platform, Text, View } from 'react-native';
import { AlertsHost } from '../lib/alerts';
import { AuthProvider } from '../lib/auth';
import { DialogHost } from '../lib/dialog';
import { DEMO } from '../lib/supabase';
import { BRAND } from '../lib/config';

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <StatusBar style="light" />
        {DEMO && (
          <View style={{ backgroundColor: colors.accent, paddingVertical: 6, paddingHorizontal: 12 }}>
            <Text style={{ color: '#fff', fontSize: 13, textAlign: 'center' }}>Preview with sample data. Nothing is saved.</Text>
          </View>
        )}
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: colors.charcoal },
            headerTintColor: '#ffffff',
            headerTitleStyle: { color: '#ffffff' },
            contentStyle: { backgroundColor: colors.bg },
          }}
        >
          <Stack.Screen name="index" options={{ headerShown: false }} />
          <Stack.Screen name="sign-in" options={{ title: BRAND }} />
          <Stack.Screen name="rider/index" options={{ title: 'Book a ride', headerBackVisible: false }} />
          <Stack.Screen name="rider/ride/[id]" options={{ title: 'Your ride' }} />
          <Stack.Screen name="driver" options={{ headerShown: false }} />
          {/* Public page for a shared trip link (Task D2). No sign-in needed. */}
          <Stack.Screen name="share" options={{ title: 'Shared trip' }} />
          {/* Web: the admin dashboard draws its own frame. Phone app: only a "use the web dashboard" message. */}
          <Stack.Screen name="admin" options={{ title: 'Admin', headerShown: Platform.OS !== 'web', headerBackVisible: false }} />
        </Stack>
        <AlertsHost />
        <DialogHost />
      </AuthProvider>
    </SafeAreaProvider>
  );
}
