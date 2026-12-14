import { Redirect } from 'expo-router';
import { ActivityIndicator, Text, View } from 'react-native';
import { Button, colors, Note, s, Screen } from '../components/ui';
import { useAuth } from '../lib/auth';
import { isConfigured } from '../lib/supabase';

// Sends each person to the right home screen for their role.
export default function Index() {
  const { session, profile, loading, profileError, refreshProfile, signOut } = useAuth();

  if (!isConfigured) {
    return (
      <Screen>
        <Text style={s.h1}>Setup needed</Text>
        <Note>Add EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY to a .env file. See README.md.</Note>
      </Screen>
    );
  }
  if (!loading && session && !profile && profileError) {
    return (
      <Screen>
        <Text style={s.h1}>Could not load your account</Text>
        <Note>{profileError}</Note>
        <Text style={s.p}>Check your internet connection and try again. If it keeps happening, contact support.</Text>
        <Button title="Try again" onPress={refreshProfile} />
        <Button title="Sign out" kind="secondary" onPress={signOut} />
      </Screen>
    );
  }
  if (loading || (session && !profile)) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg }}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }
  if (!session) return <Redirect href="/sign-in" />;
  if (profile?.blocked) {
    return (
      <Screen>
        <Text style={s.h1}>Account paused</Text>
        <Text style={s.p}>Your account has been paused. Please contact support.</Text>
        <Button title="Sign out" kind="secondary" onPress={signOut} />
      </Screen>
    );
  }
  if (profile?.role === 'admin') return <Redirect href="/admin" />;
  if (profile?.role === 'driver') return <Redirect href="/driver" />;
  return <Redirect href="/rider" />;
}
