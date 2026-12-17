// Confirmation for any action that changes data. Cancel has focus first, Escape closes it,
// and an optional written reason is required before the action can run (the reason goes into the audit log).
import { useEffect, useRef, useState } from 'react';
import { errorText } from '../../lib/supabase';

type Props = {
  open: boolean;
  title: string;
  message: string; // says exactly what will happen
  confirmLabel: string;
  danger?: boolean;
  reason?: { label: string; minLength?: number }; // ask for a written reason
  onConfirm: (reason: string) => Promise<void> | void;
  onClose: () => void;
};

export function ConfirmDialog({ open, title, message, confirmLabel, danger, reason, onConfirm, onClose }: Props) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const min = reason?.minLength ?? 5;
  const reasonError = reason && text.trim().length < min ? `Write at least ${min} characters.` : null;

  useEffect(() => {
    if (!open) return;
    setText('');
    setError(null);
    setTouched(false);
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  async function run() {
    setTouched(true);
    if (reasonError) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(text.trim());
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="adm-overlay" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="adm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="adm-dlg-title" aria-describedby="adm-dlg-msg">
        <h3 id="adm-dlg-title">{title}</h3>
        <p id="adm-dlg-msg">{message}</p>
        {error ? <div className="adm-alert adm-alert-error" role="alert">{error}</div> : null}
        {reason ? (
          <div className="adm-field">
            <label htmlFor="adm-dlg-reason">{reason.label}</label>
            <input id="adm-dlg-reason" className="adm-input" value={text} onChange={(e) => setText(e.target.value)}
              aria-invalid={touched && !!reasonError} onBlur={() => setTouched(true)} />
            {touched && reasonError ? <span className="adm-field-error">{reasonError}</span> : null}
          </div>
        ) : null}
        <div className="adm-dialog-actions">
          <button ref={cancelRef} className="adm-btn adm-btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button className={`adm-btn ${danger ? 'adm-btn-danger' : 'adm-btn-primary'}`} onClick={run} disabled={busy}>
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
