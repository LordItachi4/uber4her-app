import { Linking, Platform, Share } from 'react-native';
import { openLink, showDialog } from './dialog';
import { ADMIN_WHATSAPP, BRAND, EMERGENCY_NUMBER } from './config';
import { currentPosition } from './location';
import { supabase } from './supabase';
import type { Driver, Profile, Ride } from './types';

export function tripText(ride: Ride, driver: Driver | null, driverProfile: Profile | null) {
  const lines = [
    `I'm taking a ${BRAND} ride (booking ${ride.code}).`,
    `From: ${ride.pickup_text}`,
    `To: ${ride.dropoff_text}`,
  ];
  if (driver && driverProfile)
    lines.push(`Driver: ${driverProfile.full_name}, ${driver.car_colour} ${driver.car_make}, plate ${driver.plate}`);
  return lines.join('\n');
}

export async function shareTrip(text: string, phone?: string | null) {
  if (phone) {
    const sep = Platform.OS === 'ios' ? '&' : '?';
    const url = `sms:${phone.replace(/\s/g, '')}${sep}body=${encodeURIComponent(text)}`;
    try {
      if (await Linking.canOpenURL(url)) return await Linking.openURL(url);
    } catch {}
  }
  try {
    await Share.share({ message: text });
  } catch {
    showDialog('Trip details', text);
  }
}

// SOS: logs an incident with GPS for the admin, then offers police and the support line.
export async function sos(ride: Ride | null, reporterId: string) {
  const pos = await currentPosition().catch(() => null);
  await supabase.from('incidents').insert({
    ride_id: ride?.id ?? null,
    reporter_id: reporterId,
    kind: 'sos',
    lat: pos?.lat ?? null,
    lng: pos?.lng ?? null,
    description: ride ? `SOS during ride ${ride.code}` : 'SOS',
  });
  const where = pos ? `https://maps.google.com/?q=${pos.lat},${pos.lng}` : 'location unavailable';
  showDialog('Emergency', 'Your support team has been alerted.', [
    { text: `Call police (${EMERGENCY_NUMBER})`, style: 'destructive', onPress: () => openLink(`tel:${EMERGENCY_NUMBER}`, `Call ${EMERGENCY_NUMBER}`) },
    {
      text: 'WhatsApp support',
      onPress: () =>
        openLink(`https://wa.me/${ADMIN_WHATSAPP}?text=${encodeURIComponent(`SOS ${ride?.code ?? ''} ${where}`)}`),
    },
    { text: 'Close', style: 'cancel' },
  ]);
}
