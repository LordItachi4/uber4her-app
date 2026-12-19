// Emergency contacts (Task D2): up to 3 people she trusts. Stored in emergency_contacts, which only she
// can read or change (row level security). The server checks the phone format and the limit of 3.
import { useCallback, useEffect, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { dc, radius, space, type } from '../../driver/theme';
import { BigButton } from '../../driver/ui/BigButton';
import { DriverScreen } from '../../driver/ui/DriverScreen';
import { Hint, Notice, Section } from '../../driver/ui/Section';
import { LoadingState } from '../../driver/ui/States';
import { showDialog } from '../../lib/dialog';
import { loadContacts, type EmergencyContact } from '../../lib/safety';
import { errorText, supabase } from '../../lib/supabase';

const PHONE = /^\+?[0-9][0-9 ]{6,18}[0-9]$/; // the same rule as the database check

function Input({ label, ...p }: { label: string; value: string; onChangeText: (v: string) => void; placeholder?: string; keyboardType?: 'phone-pad'; maxLength: number }) {
  return (
    <View style={{ marginBottom: space.m }}>
      <Text style={{ color: dc.ink, fontSize: type.body, fontWeight: '700', marginBottom: 4 }}>{label}</Text>
      <TextInput accessibilityLabel={label} placeholderTextColor={dc.grey} {...p}
        style={{ minHeight: 48, borderWidth: 1, borderColor: dc.line, borderRadius: radius, backgroundColor: dc.card, paddingHorizontal: space.m, fontSize: type.large, color: dc.ink }} />
    </View>
  );
}

export default function Contacts() {
  const [list, setList] = useState<EmergencyContact[] | null>(null);
  const [editing, setEditing] = useState<EmergencyContact | 'new' | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [relationship, setRelationship] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const reload = useCallback(() => loadContacts().then(setList), []);
  useEffect(() => {
    reload();
  }, [reload]);

  function open(c: EmergencyContact | 'new') {
    setEditing(c);
    setProblem(null);
    setName(c === 'new' ? '' : c.name);
    setPhone(c === 'new' ? '' : c.phone);
    setRelationship(c === 'new' ? '' : c.relationship ?? '');
  }

  async function save() {
    const row = { name: name.trim(), phone: phone.trim(), relationship: relationship.trim() || null };
    if (!row.name) return setProblem('Write a name.');
    if (!PHONE.test(row.phone)) return setProblem('Write the phone number with digits only, for example 081 234 5678 or +264 81 234 5678.');
    setBusy(true);
    const { error } = editing === 'new'
      ? await supabase.from('emergency_contacts').insert(row)
      : await supabase.from('emergency_contacts').update(row).eq('id', (editing as EmergencyContact).id);
    setBusy(false);
    if (error) return setProblem(errorText(error));
    setEditing(null);
    reload();
  }

  function remove(c: EmergencyContact) {
    showDialog(`Remove ${c.name}?`, 'They will no longer get your SOS location message.', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          const { error } = await supabase.from('emergency_contacts').delete().eq('id', c.id);
          if (error) showDialog('Could not remove', errorText(error));
          reload();
        },
      },
    ]);
  }

  if (!list) return <LoadingState />;
  return (
    <DriverScreen>
      <Notice tone="info" icon="information-outline">
        Up to 3 people you trust. After an SOS you can send them your location in one tap. The message goes from your own phone's SMS app; we never message them, and only you can see this list.
      </Notice>

      {list.map((c) => (
        <Section key={c.id} title={c.name} right={c.relationship ? <Text style={{ color: dc.grey, fontSize: type.small }}>{c.relationship}</Text> : undefined}>
          <Text style={{ color: dc.ink, fontSize: type.large, fontVariant: ['tabular-nums'] }}>{c.phone}</Text>
          <View style={{ flexDirection: 'row', gap: space.s }}>
            <BigButton title="Edit" kind="secondary" size="normal" icon="pencil-outline" onPress={() => open(c)} style={{ flex: 1 }} />
            <BigButton title="Remove" kind="secondary" size="normal" icon="trash-can-outline" onPress={() => remove(c)} style={{ flex: 1 }} />
          </View>
        </Section>
      ))}

      {editing ? (
        <Section title={editing === 'new' ? 'New contact' : `Edit ${editing.name}`}>
          <Input label="Name" value={name} onChangeText={setName} placeholder="e.g. Ester" maxLength={60} />
          <Input label="Phone number" value={phone} onChangeText={setPhone} placeholder="081 234 5678" keyboardType="phone-pad" maxLength={20} />
          <Input label="Relationship (optional)" value={relationship} onChangeText={setRelationship} placeholder="e.g. sister" maxLength={40} />
          {problem ? <Notice tone="error">{problem}</Notice> : null}
          <BigButton title="Save contact" icon="content-save-outline" busy={busy} onPress={save} />
          <BigButton title="Cancel" kind="secondary" size="normal" onPress={() => setEditing(null)} />
        </Section>
      ) : list.length < 3 ? (
        <BigButton title={list.length ? 'Add another contact' : 'Add a contact'} icon="account-plus-outline" onPress={() => open('new')} />
      ) : (
        <Hint>You have 3 contacts, the most allowed. Remove one to add someone else.</Hint>
      )}
    </DriverScreen>
  );
}
