// Safety actions shared by riders and drivers (Task D2). Every step goes through a server function in
// 023_safety.sql; the phone never says "the team has your alert" unless the server returned the case.
//   raiseSos            raise_sos: one tap, no confirm, then the true result
//   sendLocationToContacts  opens the phone's own SMS app (there is no SMS provider on the server)
//   shareTripLink       create_trip_share: a 12-hour link to the public /share page
import { Linking, Platform, Share } from 'react-native';
import { openLink, showDialog } from './dialog';
import { BRAND, EMERGENCY_NUMBER, SHARE_URL } from './config';
import { quickPosition } from './location';
import { DEMO, errorText, supabase } from './supabase';
import type { Ride, RideDriver } from './types';

export type EmergencyContact = { id: string; name: string; phone: string; relationship: string | null; created_at?: string };
type Pos = { lat: number; lng: number; accuracy?: number | null } | null;
const ACTIVE = ['accepted', 'arrived', 'in_progress'];

export const callPolice = () => openLink(`tel:${EMERGENCY_NUMBER}`, `Call the police on ${EMERGENCY_NUMBER}`);
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const mapLink = (p: Pos) => (p ? `https://maps.google.com/?q=${p.lat.toFixed(5)},${p.lng.toFixed(5)}` : null);

export function tripText(ride: Ride, driver: RideDriver | null) {
  const lines = [
    `I'm taking a ${BRAND} ride (booking ${ride.code}).`,
    `From: ${ride.pickup_text}`,
    `To: ${ride.dropoff_text}`,
  ];
  if (driver) lines.push(`Driver: ${driver.name}, ${driver.car_colour} ${driver.car_make}, plate ${driver.plate}`);
  return lines.join('\n');
}

// The page a share link opens. The published demo opens its own copy, so the link works there too.
export function shareUrl(token: string) {
  let base = SHARE_URL;
  if (DEMO && Platform.OS === 'web' && typeof location !== 'undefined') {
    base = `${location.origin}${location.pathname.startsWith('/uber4her-demo') ? '/uber4her-demo' : ''}/share/`;
  }
  return `${base}?t=${token}`;
}

// sms: link for one or more numbers. Android takes a comma list; iOS uses the /open?addresses form.
function smsUrl(phones: string[], body: string) {
  const to = phones.map((p) => p.replace(/\s/g, '')).join(',');
  if (Platform.OS === 'ios') return phones.length > 1 ? `sms:/open?addresses=${to}&body=${encodeURIComponent(body)}` : `sms:${to}&body=${encodeURIComponent(body)}`;
  return `sms:${to}?body=${encodeURIComponent(body)}`;
}

async function sendText(text: string, phones: string[]) {
  if (phones.length) {
    const url = smsUrl(phones, text);
    try {
      if (Platform.OS === 'web' || (await Linking.canOpenURL(url))) return await Linking.openURL(url);
    } catch {}
  }
  try {
    await Share.share({ message: text });
  } catch {
    showDialog('Copy this message', text);
  }
}

// Old helper kept for callers that only have text (no ride to link).
export async function shareTrip(text: string, phone?: string | null) {
  return sendText(text, phone ? [phone] : []);
}

export async function loadContacts(): Promise<EmergencyContact[]> {
  const { data } = await supabase.from('emergency_contacts').select('id, name, phone, relationship, created_at').order('created_at');
  return (data as EmergencyContact[] | null) ?? [];
}

// Makes a share link for an active ride. Returns null (and the reason) if the server refused.
export async function createShareLink(rideId: string): Promise<{ url: string | null; error?: string }> {
  const { data, error } = await supabase.rpc('create_trip_share', { p_ride: rideId });
  if (error || !data) return { url: null, error: errorText(error) };
  return { url: shareUrl((data as { token: string }).token) };
}

// Share trip: makes a live link and opens the phone's SMS app (to her trusted people) or the share sheet.
export async function shareTripLink(ride: Ride, base: string, phones: string[] = []) {
  let text = base;
  if (ACTIVE.includes(ride.status)) {
    const link = await createShareLink(ride.id);
    if (link.url) text += `\nFollow the trip live for up to 12 hours: ${link.url}`;
    else {
      showDialog('Could not make a live link', `${link.error ?? 'Please try again.'}\nYou can still send the trip details without a link.`, [
        { text: 'Send without a link', onPress: () => sendText(base, phones) },
        { text: 'Close', style: 'cancel' },
      ]);
      return;
    }
  }
  return sendText(text, phones);
}

// Location to her emergency contacts through her own SMS app. Says plainly that the phone sends it.
export async function sendLocationToContacts(ride: Ride | null, pos?: Pos) {
  const p = pos === undefined ? await quickPosition(4000) : pos;
  const contacts = await loadContacts();
  const parts = [`SOS: I need help.`];
  const map = mapLink(p);
  parts.push(map ? `My location at ${hhmm(new Date().toISOString())}: ${map}` : 'My phone could not find my location.');
  if (ride && ACTIVE.includes(ride.status)) {
    const link = await createShareLink(ride.id);
    if (link.url) parts.push(`Follow my trip live: ${link.url}`);
    parts.push(`Booking ${ride.code}.`);
  }
  parts.push(`If I don't answer, call the police on ${EMERGENCY_NUMBER}.`);
  const text = parts.join('\n');
  if (!contacts.length) {
    showDialog('No emergency contacts yet', 'Add up to 3 people in Safety. You can still send this message to anyone from your phone.', [
      { text: 'Send with my phone', onPress: () => sendText(text, []) },
      { text: 'Close', style: 'cancel' },
    ]);
    return;
  }
  return sendText(text, contacts.map((c) => c.phone));
}

async function safeNow(incidentId: string) {
  const { error } = await supabase.rpc('sos_update', { p_incident: incidentId, p_message: 'I am safe now' });
  if (error) {
    showDialog('Message not sent', `${errorText(error)}\nIf you are in danger, call the police.`, [
      { text: `Call police (${EMERGENCY_NUMBER})`, style: 'destructive', onPress: callPolice },
      { text: 'Close', style: 'cancel' },
    ]);
  } else {
    showDialog('Message sent', 'The safety team can see that you are safe now. They will close the case after checking.');
  }
}

// SOS: one tap. Sends the alert with her position (if the phone gives one within 5 seconds) and then
// shows only what the server confirmed. A failed alert offers the police first and Try again.
export async function raiseSos(ride: Ride | null, onResult?: (ok: boolean) => void) {
  showDialog('Sending your alert…', 'Getting your location and contacting the safety team.', [
    { text: `Call police (${EMERGENCY_NUMBER})`, style: 'destructive', onPress: callPolice },
  ]);
  const pos = await quickPosition(5000);
  const { data, error } = await supabase.rpc('raise_sos', {
    p_ride: ride?.id ?? null,
    p_lat: pos?.lat ?? null,
    p_lng: pos?.lng ?? null,
    p_accuracy: pos?.accuracy != null ? Math.round(pos.accuracy) : null,
  });
  const res = data as { id: string; created_at: string; repeat: boolean } | null;
  if (error || !res?.id) {
    onResult?.(false);
    showDialog(
      'We could not reach the team',
      `Your alert did not go through${error ? ` (${errorText(error)})` : ''}. If you are in danger, call the police now.`,
      [
        { text: `Call police (${EMERGENCY_NUMBER})`, style: 'destructive', onPress: callPolice },
        { text: 'Try again', onPress: () => raiseSos(ride, onResult) },
        { text: 'Close', style: 'cancel' },
      ],
    );
    return;
  }
  onResult?.(true);
  const where = pos ? 'with your location' : 'without a location (your phone did not share it)';
  showDialog(
    `Alert received by the team at ${hhmm(res.created_at)}`,
    `${res.repeat ? 'This is added to the alert you just sent' : 'The safety team has your alert'}, ${where}. There is no phone line to the team yet: if you are in danger, call the police.`,
    [
      { text: `Call police (${EMERGENCY_NUMBER})`, style: 'destructive', onPress: callPolice },
      { text: 'Send my location to my emergency contacts', onPress: () => sendLocationToContacts(ride, pos) },
      { text: 'I am safe now', onPress: () => safeNow(res.id) },
      { text: 'Close', style: 'cancel' },
    ],
  );
}

export const REPORT_CATEGORIES: { key: string; label: string; for: ('rider' | 'driver')[] }[] = [
  { key: 'rider_behaviour', label: 'Passenger behaviour', for: ['driver'] },
  { key: 'driver_behaviour', label: 'Driver behaviour', for: ['rider'] },
  { key: 'harassment', label: 'Harassment', for: ['rider', 'driver'] },
  { key: 'unsafe_place', label: 'Unsafe place', for: ['rider', 'driver'] },
  { key: 'vehicle_damage', label: 'Damage to the car', for: ['driver'] },
  { key: 'payment', label: 'Payment', for: ['rider', 'driver'] },
  { key: 'other', label: 'Something else', for: ['rider', 'driver'] },
];
