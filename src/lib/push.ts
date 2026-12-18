// Phone push notifications through Expo's free push service.
// The database sends them (see "Phone notifications" in supabase/schema.sql); the app only
// registers this phone's token and opens the right screen when a notification is tapped.
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { Platform } from 'react-native';
import { DEMO, supabase } from './supabase';

const enabled = Platform.OS !== 'web' && !DEMO;

if (enabled) {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

export async function registerForPush(userId: string) {
  if (!enabled || !Device.isDevice) return;
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('rides', {
        name: 'Rides',
        importance: Notifications.AndroidImportance.HIGH,
        sound: 'default',
      });
    }
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
    if (status !== 'granted') return;

    // Set by `npx eas-cli@latest init` (free Expo account). Without it, phones get no push token.
    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    if (!projectId) {
      console.warn('Push notifications off: no EAS projectId in app.json yet. See README.');
      return;
    }
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    await supabase.from('push_tokens').upsert({ token, user_id: userId, updated_at: new Date().toISOString() });
  } catch (e) {
    console.warn('Push registration failed', e);
  }
}

// Open the screen a notification points to when it is tapped.
export function listenForPushTaps() {
  if (!enabled) return () => {};
  const sub = Notifications.addNotificationResponseReceivedListener((res) => {
    const data = res.notification.request.content.data as { screen?: string; ride?: string };
    if (data.screen === 'ride' && data.ride) router.push(`/rider/ride/${data.ride}`);
    else if (data.screen === 'driver') router.push('/driver');
    else if (data.screen === 'messages') router.push('/'); // the Messages card is on the rider and driver home
    else if (data.screen === 'admin') router.push('/admin');
  });
  return () => sub.remove();
}
