import { PERIODS, type PeriodKey } from '../format';

export function PeriodPicker({ value, onChange }: { value: PeriodKey; onChange: (p: PeriodKey) => void }) {
  return (
    <div className="adm-seg" role="group" aria-label="Period">
      {PERIODS.map((p) => (
        <button key={p.key} aria-pressed={value === p.key} onClick={() => onChange(p.key)}>{p.label}</button>
      ))}
    </div>
  );
}
