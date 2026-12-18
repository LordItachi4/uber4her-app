// Confirmation for any action that changes data. Cancel has focus first, Escape closes it,
// and an optional written reason is required before the action can run (the reason goes into the audit log).
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { errorText } from '../../lib/supabase';

type Props = {
  open: boolean;
  title: string;
  message: string; // says exactly what will happen
  details?: ReactNode; // e.g. the list of changes, shown under the message
  confirmLabel: string;
  cancelLabel?: string; // default "Cancel"; change it when the action itself is a cancel
  danger?: boolean;
  reason?: { label: string; minLength?: number; multiline?: boolean; hint?: string }; // ask for a written reason
  choice?: { label: string; options: { value: string; label: string }[] }; // ask to pick one (required)
  onConfirm: (reason: string, choice: string) => Promise<void> | void;
  onClose: () => void;
};

export function ConfirmDialog({ open, title, message, details, confirmLabel, cancelLabel = 'Cancel', danger, reason, choice, onConfirm, onClose }: Props) {
  const [text, setText] = useState('');
  const [picked, setPicked] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const min = reason?.minLength ?? 5;
  const reasonError = reason && text.trim().length < min ? `Write at least ${min} characters.` : null;
  const choiceError = choice && !picked ? `Choose ${choice.label.toLowerCase()}.` : null;

  useEffect(() => {
    if (!open) return;
    setText('');
    setPicked('');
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
    if (reasonError || choiceError) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(text.trim(), picked);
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
        {details}
        {error ? <div className="adm-alert adm-alert-error" role="alert">{error}</div> : null}
        {choice ? (
          <div className="adm-field">
            <label htmlFor="adm-dlg-choice">{choice.label}</label>
            <select id="adm-dlg-choice" className="adm-input" value={picked} onChange={(e) => setPicked(e.target.value)}
              aria-invalid={touched && !!choiceError}>
              <option value="">Choose…</option>
              {choice.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            {touched && choiceError ? <span className="adm-field-error">{choiceError}</span> : null}
          </div>
        ) : null}
        {reason ? (
          <div className="adm-field">
            <label htmlFor="adm-dlg-reason">{reason.label}</label>
            {reason.multiline ? (
              <textarea id="adm-dlg-reason" className="adm-input adm-textarea" rows={3} value={text} onChange={(e) => setText(e.target.value)}
                aria-invalid={touched && !!reasonError} onBlur={() => setTouched(true)} maxLength={1000} />
            ) : (
              <input id="adm-dlg-reason" className="adm-input" value={text} onChange={(e) => setText(e.target.value)}
                aria-invalid={touched && !!reasonError} onBlur={() => setTouched(true)} />
            )}
            {reason.hint ? <span className="adm-field-hint">{reason.hint}</span> : null}
            {touched && reasonError ? <span className="adm-field-error">{reasonError}</span> : null}
          </div>
        ) : null}
        <div className="adm-dialog-actions">
          <button ref={cancelRef} className="adm-btn adm-btn-secondary" onClick={onClose} disabled={busy}>{cancelLabel}</button>
          <button className={`adm-btn ${danger ? 'adm-btn-danger' : 'adm-btn-primary'}`} onClick={run} disabled={busy}>
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
