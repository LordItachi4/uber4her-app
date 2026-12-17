// Phone app (Android/iOS) version of the admin area. The dashboard exists only on the web
// (AdminLayout.web.tsx), so an admin who signs in on the phone app only sees this message.
import { Text } from 'react-native';
import { Button, s, Screen } from '../components/ui';
import { useAuth } from '../lib/auth';

export default function AdminLayout() {
  const { signOut } = useAuth();
  return (
    <Screen>
      <Text style={s.h1}>Admin tools are on the web dashboard</Text>
      <Text style={s.p}>Open the dashboard in a browser on your computer or phone and sign in there with your password and authenticator code.</Text>
      <Button title="Sign out" kind="secondary" onPress={signOut} />
    </Screen>
  );
}
