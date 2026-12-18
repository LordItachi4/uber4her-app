// Apply to drive, or update documents. Same fields, checks and writes as before D1 (insert or update of her
// own drivers row; the database guard sends her back to review when a document changes).
import { useState } from 'react';
import { Text, View } from 'react-native';
import { DriverPhoto } from '../../components/DriverPhoto';
import { Field } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { ageOn, CLEARANCE_MAX_MONTHS, clearanceTooOld, idBirthDate, MIN_DRIVER_AGE } from '../../lib/driverChecks';
import { takeSelfie, uploadSelfie } from '../../lib/selfie';
import { errorText, supabase } from '../../lib/supabase';
import type { Driver } from '../../lib/types';
import { dc, space, type } from '../theme';
import { BigButton } from '../ui/BigButton';
import { Hint, Notice, Section } from '../ui/Section';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
type DocField = { key: keyof Driver; label: string; date?: boolean };
const PERSONAL: DocField[] = [
  { key: 'id_number', label: 'Namibian ID number (11 digits)' },
  { key: 'licence_expiry', label: "Driver's licence expiry (YYYY-MM-DD)", date: true },
];
const VEHICLE: DocField[] = [
  { key: 'car_make', label: 'Car make and model' },
  { key: 'car_colour', label: 'Car colour' },
  { key: 'plate', label: 'Number plate' },
];
const DOCUMENTS: DocField[] = [
  { key: 'permit_number', label: 'Passenger transport permit number' },
  { key: 'permit_expiry', label: 'Permit expiry (YYYY-MM-DD)', date: true },
  { key: 'prdp_expiry', label: 'PrDP expiry (YYYY-MM-DD)', date: true },
  { key: 'roadworthy_expiry', label: 'Roadworthy / licence disc expiry (YYYY-MM-DD)', date: true },
  { key: 'insurance_expiry', label: 'Passenger insurance expiry (YYYY-MM-DD)', date: true },
  { key: 'police_clearance_date', label: 'Police clearance issue date (YYYY-MM-DD)', date: true },
];
const DOC_FIELDS = [...PERSONAL, ...VEHICLE, ...DOCUMENTS];

export function ApplicationForm({ existing, onDone }: { existing: Driver | null; onDone: () => void }) {
  const { profile } = useAuth();
  const [form, setForm] = useState<Record<string, string>>(() =>
    Object.fromEntries(DOC_FIELDS.map((f) => [f.key, existing ? String(existing[f.key] ?? '') : ''])),
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [selfie, setSelfie] = useState<string | null>(null); // new photo, not yet uploaded

  async function snap() {
    setErr('');
    try {
      const uri = await takeSelfie();
      if (uri) setSelfie(uri);
    } catch (e) {
      setErr(errorText(e));
    }
  }

  async function submit() {
    setErr('');
    if (!selfie && !existing?.selfie_path) return setErr('Please take a selfie. Riders use it to check who is picking them up.');
    for (const f of DOC_FIELDS) {
      const v = form[f.key]?.trim();
      if (!v) return setErr(`Please fill in: ${f.label}`);
      if (f.date && !DATE.test(v)) return setErr(`${f.label}: use the format 2027-03-31`);
    }
    const born = idBirthDate(form.id_number?.trim());
    if (!born) return setErr('Check your ID number: it should be the 11 digits on your Namibian ID card.');
    if (ageOn(born) < MIN_DRIVER_AGE) return setErr(`Drivers must be at least ${MIN_DRIVER_AGE}.`);
    if (clearanceTooOld(form.police_clearance_date.trim()))
      return setErr(`Your police clearance must be less than ${CLEARANCE_MAX_MONTHS} months old. Please get a new one first.`);
    const today = new Date().toISOString().slice(0, 10);
    const expired = DOC_FIELDS.filter((f) => f.date && f.key !== 'police_clearance_date' && form[f.key] < today);
    if (expired.length) return setErr(`Expired: ${expired.map((f) => f.label.split(' (')[0]).join(', ')}. Renew before applying.`);

    setBusy(true);
    const row: Record<string, string> = Object.fromEntries(DOC_FIELDS.map((f) => [f.key, form[f.key].trim()]));
    if (selfie) {
      try {
        row.selfie_path = await uploadSelfie(profile!.id, selfie);
      } catch (e) {
        setBusy(false);
        return setErr(`Could not upload your selfie: ${errorText(e)}`);
      }
    }
    const { error } = existing
      ? await supabase.from('drivers').update(row).eq('id', profile!.id)
      : await supabase.from('drivers').insert({ id: profile!.id, ...row });
    setBusy(false);
    if (error) setErr(errorText(error));
    else onDone();
  }

  const fields = (list: DocField[]) =>
    list.map((f) => (
      <Field
        key={f.key}
        label={f.label}
        value={form[f.key]}
        onChangeText={(t) => setForm({ ...form, [f.key]: t })}
        autoCapitalize={f.key === 'plate' ? 'characters' : 'sentences'}
        keyboardType={f.date ? 'numbers-and-punctuation' : f.key === 'id_number' ? 'number-pad' : 'default'}
        placeholder={f.date ? '2027-03-31' : undefined}
      />
    ));

  return (
    <>
      <Text accessibilityRole="header" style={{ fontSize: type.title + 4, fontWeight: '800', color: dc.ink }}>{existing ? 'Update documents' : 'Become a driver'}</Text>
      <Text style={{ color: dc.grey, fontSize: type.body, lineHeight: 21, marginTop: 4, marginBottom: space.l }}>
        Only drivers with a valid passenger transport permit can drive with us. Changing any document sends your account back for a check.
      </Text>
      <Section title="1. Your selfie">
        <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
          <DriverPhoto uri={selfie} path={existing?.selfie_path} name={profile?.full_name} size={88} />
          <Hint style={{ flex: 1, marginTop: 0 }}>
            Face the camera in good light, no sunglasses, hat or mask. The team compares it with your permit, and riders see it when you offer them a ride.
          </Hint>
        </View>
        <BigButton
          title={selfie || existing?.selfie_path ? 'Take a new selfie' : 'Take a selfie'}
          kind={selfie || existing?.selfie_path ? 'secondary' : 'primary'}
          size="normal"
          icon="account-circle-outline"
          onPress={snap}
        />
        {selfie && existing ? <Hint>A new selfie sends your account back for a quick check.</Hint> : null}
      </Section>
      <Section title="2. You and your licence">{fields(PERSONAL)}</Section>
      <Section title="3. Your car">{fields(VEHICLE)}</Section>
      <Section title="4. Permit and documents">{fields(DOCUMENTS)}</Section>
      {err ? <Notice tone="error">{err}</Notice> : null}
      <BigButton title={existing ? 'Save and resubmit' : 'Submit for checking'} onPress={submit} busy={busy} />
    </>
  );
}
