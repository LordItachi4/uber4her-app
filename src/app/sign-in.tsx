import { router } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';
import { Button, Card, Check, Choice, Field, Note, s, Screen } from '../components/ui';
import { BRAND, CITY } from '../lib/config';
import { DEMO_ACCOUNTS } from '../lib/demo';
import { DEMO, errorText, supabase } from '../lib/supabase';

export default function SignIn() {
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [role, setRole] = useState<'rider' | 'driver'>('rider');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [isWoman, setIsWoman] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'error' | 'info'; text: string } | null>(null);

  async function submit() {
    setMsg(null);
    if (!email.trim() || password.length < 8) {
      setMsg({ tone: 'error', text: 'Enter your email and a password of at least 8 characters.' });
      return;
    }
    setBusy(true);
    try {
      if (mode === 'in') {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
        router.replace('/');
      } else {
        if (!name.trim() || !phone.trim()) throw new Error('Please add your name and phone number.');
        if (!isWoman) throw new Error(`${BRAND} accounts are for women only.`);
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: { data: { full_name: name.trim(), phone: phone.trim(), role } },
        });
        if (error) throw error;
        if (data.session) router.replace('/');
        else setMsg({ tone: 'info', text: 'Check your email to confirm your account, then sign in.' });
      }
    } catch (e) {
      setMsg({ tone: 'error', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Text style={s.h1}>{BRAND}</Text>
      <Text style={s.p}>Rides in {CITY} by women drivers, for women riders.</Text>
      {DEMO && (
        <Card title="Try the preview as">
          {DEMO_ACCOUNTS.map((a) => (
            <Button
              key={a.email}
              title={a.label}
              kind="secondary"
              onPress={async () => {
                await supabase.auth.signInWithPassword({ email: a.email, password: 'demo' });
                router.replace('/');
              }}
            />
          ))}
          <Text style={[s.hint, { marginTop: 10 }]}>
            Tip: book a ride as Anna and a driver accepts it and drives to you. Sign out to switch roles; your bookings stay until you reload.
          </Text>
        </Card>
      )}
      <Choice
        options={[{ value: 'in', label: 'Sign in' }, { value: 'up', label: 'Create account' }]}
        value={mode}
        onChange={setMode}
      />
      <Card>
        {mode === 'up' && (
          <>
            <Text style={s.label}>I want to</Text>
            <Choice
              options={[{ value: 'rider', label: 'Book rides' }, { value: 'driver', label: 'Drive' }]}
              value={role}
              onChange={setRole}
            />
            <Field label="Full name" value={name} onChangeText={setName} autoComplete="name" />
            <Field label="Phone (WhatsApp)" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="+264 81 ..." />
          </>
        )}
        <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoComplete="email" />
        <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete={mode === 'in' ? 'current-password' : 'new-password'} />
        {mode === 'up' && (
          <Check checked={isWoman} onToggle={() => setIsWoman(!isWoman)} label="I confirm I am a woman. Accounts found to be misused are closed." />
        )}
        {mode === 'up' && role === 'driver' && (
          <Note tone="info">After signing up you'll add your car and permit details. You can drive once we have checked your documents.</Note>
        )}
        {msg ? <Note tone={msg.tone}>{msg.text}</Note> : null}
        <Button title={mode === 'in' ? 'Sign in' : 'Create account'} onPress={submit} busy={busy} />
      </Card>
    </Screen>
  );
}
