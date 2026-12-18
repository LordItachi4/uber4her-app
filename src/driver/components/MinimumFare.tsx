// Her own lowest fare. She is never asked to drive below it, and it can never be below the platform
// minimum for a trip (the higher of the two always applies). Same update as before D1.
import { useState } from 'react';
import { FareStepper } from '../../components/ui';
import { showDialog } from '../../lib/dialog';
import { money } from '../../lib/fares';
import { errorText, supabase } from '../../lib/supabase';
import type { Driver } from '../../lib/types';
import type { PricingConfig } from '../../pricing/engine';
import { BigButton } from '../ui/BigButton';
import { Hint, Section } from '../ui/Section';

export function MinimumFare({ driver, pricing }: { driver: Driver; pricing: PricingConfig }) {
  const [value, setValue] = useState(driver.min_fare != null ? String(driver.min_fare) : '');
  const [busy, setBusy] = useState(false);
  async function save(v: number | null) {
    setBusy(true);
    // The driver row updates live, so the screen picks up the new value by itself.
    const { error } = await supabase.from('drivers').update({ min_fare: v }).eq('id', driver.id);
    setBusy(false);
    if (error) return showDialog('Could not save', errorText(error));
    showDialog('Saved', v == null ? 'Your minimum is removed.' : `You will not be asked to accept rides below ${money(v)}.`);
  }
  return (
    <Section title="My minimum fare">
      <Hint style={{ marginTop: 0, marginBottom: 12 }}>
        You will not be offered Accept on rides below this amount. The platform minimum per trip (at least {money(pricing.min_fare)}) always applies too.
        {driver.min_fare != null ? ` Now: ${money(driver.min_fare)}.` : ' Not set.'}
      </Hint>
      <FareStepper value={value || String(pricing.min_fare)} min={pricing.min_fare} max={2000} step={5} onChange={setValue} />
      <BigButton title="Save my minimum" size="normal" busy={busy} onPress={() => save(Number(value || pricing.min_fare))} />
      {driver.min_fare != null && <BigButton title="Remove my minimum" kind="secondary" size="normal" onPress={() => { setValue(''); save(null); }} />}
    </Section>
  );
}
