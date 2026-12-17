// A hidden value (ID number, phone) that an allowed admin can reveal for 60 seconds after giving a reason.
// The database writes every reveal to the audit log; this component never stores the value.
import { useEffect, useState } from 'react';
import { ConfirmDialog } from './ConfirmDialog.web';

export function MaskedValue({ masked, what, allowed, reveal }: {
  masked: string | null;
  what: string; // "ID number"
  allowed: boolean;
  reveal: (reason: string) => Promise<string | null>;
}) {
  const [shown, setShown] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (shown == null) return;
    const id = setTimeout(() => setShown(null), 60000);
    return () => clearTimeout(id);
  }, [shown]);
  if (!masked) return <span className="adm-field-hint">Not given</span>;
  return (
    <>
      <span className="adm-mono">{shown ?? masked}</span>
      {shown ? <span className="adm-field-hint">Hidden again in 60 seconds</span> : allowed ? (
        <button className="adm-linklike" onClick={() => setAsking(true)}>Show full {what}</button>
      ) : null}
      <ConfirmDialog open={asking} title={`Show the full ${what}?`} confirmLabel="Show"
        message={`Seeing the full ${what} is recorded in the audit log with your name and reason.`}
        reason={{ label: 'Why do you need it?', minLength: 10 }}
        onConfirm={async (why) => setShown((await reveal(why)) ?? '')} onClose={() => setAsking(false)} />
    </>
  );
}
