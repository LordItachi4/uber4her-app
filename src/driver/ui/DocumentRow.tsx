// One document with its expiry date and a status badge: valid, expires soon (30 days), expired.
import { Text, View } from 'react-native';
import { dc, space, type } from '../theme';
import { StatusBadge, type BadgeTone } from './StatusBadge';

const DAY = 864e5;

export function expiryState(date: string | null | undefined, now = Date.now()): { text: string; tone: BadgeTone } {
  if (!date) return { text: 'Missing', tone: 'bad' };
  const left = new Date(`${date}T23:59:59`).getTime() - now;
  if (left < 0) return { text: 'Expired', tone: 'bad' };
  if (left < 30 * DAY) return { text: `Expires in ${Math.max(1, Math.ceil(left / DAY))} days`, tone: 'warn' };
  return { text: 'Valid', tone: 'good' };
}

export function formatDate(date: string | null | undefined) {
  if (!date) return '–';
  return new Date(`${date}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function DocumentRow({ label, date, note, state }: { label: string; date: string | null | undefined; note?: string; state?: { text: string; tone: BadgeTone } }) {
  const st = state ?? expiryState(date);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.m, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: dc.line, minHeight: 56 }}>
      <View style={{ flexShrink: 1 }}>
        <Text style={{ color: dc.ink, fontSize: type.body, fontWeight: '600' }}>{label}</Text>
        <Text style={{ color: dc.grey, fontSize: type.small, marginTop: 2 }}>{note ?? `Expires ${formatDate(date)}`}</Text>
      </View>
      <StatusBadge text={st.text} tone={st.tone} />
    </View>
  );
}
