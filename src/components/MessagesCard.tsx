// Messages from the Uber4Her team (Task A11). Shows unread messages sent from the admin Notifications page,
// with "Got it" to mark them read. Reads only the signed-in person's own messages (my_messages() in
// supabase/migrations/021_admin_notifications.sql). Shows nothing when there is nothing unread or on any error,
// so it never gets in the way of booking or driving.
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { supabase } from '../lib/supabase';
import { Button, Card, colors, s } from './ui';

type Message = { id: string; created_at: string; title: string; body: string; read_at: string | null };

export function MessagesCard() {
  const [unread, setUnread] = useState<Message[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    let live = true;
    supabase.rpc('my_messages').then(({ data, error }) => {
      if (!live || error || !Array.isArray(data)) return;
      setUnread((data as Message[]).filter((m) => !m.read_at));
    });
    return () => { live = false; };
  }, []);
  useFocusEffect(load);

  if (!unread.length) return null;
  const when = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Africa/Windhoek' });

  async function gotIt() {
    setBusy(true);
    const ids = unread.map((m) => m.id);
    const { error } = await supabase.rpc('mark_messages_read', { ids });
    setBusy(false);
    if (!error) setUnread([]);
  }

  return (
    <Card title={unread.length === 1 ? 'Message from Uber4Her' : `${unread.length} messages from Uber4Her`} style={{ borderColor: colors.accent }}>
      {unread.slice(0, 3).map((m, i) => (
        <View key={m.id} style={{ marginTop: i ? 12 : 0 }}>
          <Text style={{ color: colors.ink, fontWeight: '600' }}>{m.title}</Text>
          <Text style={{ color: colors.ink, marginTop: 2 }}>{m.body}</Text>
          <Text style={s.hint}>{when(m.created_at)}</Text>
        </View>
      ))}
      {unread.length > 3 ? <Text style={[s.hint, { marginTop: 8 }]}>and {unread.length - 3} older</Text> : null}
      <Button title="Got it" kind="secondary" busy={busy} onPress={gotIt} style={{ marginTop: 12 }} />
    </Card>
  );
}
