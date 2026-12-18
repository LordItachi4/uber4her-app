// Report a problem that is not an emergency (Task D2). Sends report_incident (023_safety.sql): the server
// checks she belongs to the ride, the category and the length, and allows at most 5 reports an hour.
// Used by the driver Report screen and, inline, by the rider's ride screen.
import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { EMERGENCY_NUMBER } from '../../lib/config';
import { REPORT_CATEGORIES, callPolice } from '../../lib/safety';
import { errorText, supabase } from '../../lib/supabase';
import { dc, radius, space, touch, type } from '../theme';
import { BigButton } from '../ui/BigButton';
import { Hint, Notice } from '../ui/Section';

export function ReportForm({ rideId, rideCode, as, onSent }: { rideId: string | null; rideCode?: string | null; as: 'rider' | 'driver'; onSent?: () => void }) {
  const [category, setCategory] = useState<string | null>(null);
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [sentAt, setSentAt] = useState<string | null>(null);
  const len = details.trim().length;

  async function send() {
    setProblem(null);
    if (!category) return setProblem('Choose what the report is about.');
    if (len < 10) return setProblem('Describe what happened in at least 10 characters.');
    setBusy(true);
    const { data, error } = await supabase.rpc('report_incident', { p_ride: rideId, p_category: category, p_details: details.trim() });
    setBusy(false);
    if (error) return setProblem(errorText(error));
    setSentAt((data as { created_at: string }).created_at);
    onSent?.();
  }

  if (sentAt) {
    return (
      <Notice tone="info" icon="check-circle-outline">
        {`Report received by the team at ${new Date(sentAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. The safety team reviews every report.`}
      </Notice>
    );
  }

  return (
    <View>
      <Notice tone="warn" icon="alert-octagon">{`Not for emergencies. If you are in danger now, press SOS or call the police on ${EMERGENCY_NUMBER}.`}</Notice>
      {rideCode ? <Hint style={{ marginBottom: space.s }}>{`About ride ${rideCode}.`}</Hint> : null}
      <Text style={{ color: dc.ink, fontSize: type.body, fontWeight: '700', marginBottom: space.s }}>What is it about?</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s, marginBottom: space.m }} accessibilityRole="radiogroup">
        {REPORT_CATEGORIES.filter((c) => c.for.includes(as)).map((c) => {
          const on = category === c.key;
          return (
            <Pressable
              key={c.key}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              onPress={() => setCategory(c.key)}
              style={{ minHeight: touch.min, justifyContent: 'center', paddingHorizontal: space.m, borderRadius: 999, borderWidth: 2,
                borderColor: on ? dc.ink : dc.line, backgroundColor: on ? dc.accentSoft : dc.card }}
            >
              <Text style={{ color: dc.ink, fontSize: type.body, fontWeight: on ? '700' : '500' }}>{c.label}</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={{ color: dc.ink, fontSize: type.body, fontWeight: '700', marginBottom: space.s }}>What happened?</Text>
      <TextInput
        accessibilityLabel="What happened"
        multiline
        maxLength={1000}
        value={details}
        onChangeText={setDetails}
        placeholder="When, where and what happened. Do not include anyone's ID number."
        placeholderTextColor={dc.grey}
        style={{ minHeight: 120, textAlignVertical: 'top', borderWidth: 1, borderColor: dc.line, borderRadius: radius, backgroundColor: dc.card,
          padding: space.m, fontSize: type.body, color: dc.ink }}
      />
      <Hint>{`${len} of 1000 characters. Only the safety team reads reports.`}</Hint>
      {problem ? <View style={{ marginTop: space.m }}><Notice tone="error">{problem}</Notice></View> : null}
      <BigButton title="Send report" icon="send" busy={busy} onPress={send} style={{ marginTop: space.m }} />
      <BigButton title={`Call police (${EMERGENCY_NUMBER})`} kind="secondary" size="normal" icon="phone" onPress={callPolice} />
    </View>
  );
}
