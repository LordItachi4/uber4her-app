// Admin sign-in, step 2 of 2: the 6-digit code from an authenticator app (Supabase Auth TOTP MFA).
// First visit: shows a QR code to add the account to the app. Later visits: just asks for the code.
// After a correct code the session is "aal2", which the database requires for every admin rule.
import { Redirect, router } from 'expo-router';
import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../../lib/auth';
import { errorText, supabase } from '../../lib/supabase';
import { adminSignOut } from '../AdminLayout.web';
import { whoami } from '../api';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { ErrorState, FullPageLoading } from '../ui/States.web';

type Setup = { factorId: string; qr?: string; secret?: string; enrolling: boolean };

export default function AdminMfa() {
  const { session, loading } = useAuth();
  const token = session?.access_token;
  const who = useAdminQuery(whoami, [session?.user.id, token], Boolean(session));
  const [setup, setSetup] = useState<Setup | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const needsSetup = Boolean(session && who.data?.is_admin_account && !who.data.mfa_done);

  useEffect(() => {
    if (!needsSetup) return;
    let live = true;
    (async () => {
      setSetupError(null);
      const { data, error: listErr } = await supabase.auth.mfa.listFactors();
      if (listErr) throw listErr;
      const verified = data.totp.find((f) => f.status === 'verified');
      if (verified) return live && setSetup({ factorId: verified.id, enrolling: false });
      // Remove half-finished setups from earlier visits, then start a new one.
      for (const f of data.all.filter((x) => x.factor_type === 'totp' && x.status !== 'verified')) {
        await supabase.auth.mfa.unenroll({ factorId: f.id });
      }
      const { data: en, error: enErr } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Admin dashboard' });
      if (enErr) throw enErr;
      if (live) setSetup({ factorId: en.id, qr: en.totp.qr_code, secret: en.totp.secret, enrolling: true });
    })().catch((e) => live && setSetupError(errorText(e)));
    return () => {
      live = false;
    };
  }, [needsSetup, attempt]);

  if (loading || (session && who.loading && !who.data)) return <FullPageLoading label="Checking your access" />;
  if (!session) return <Redirect href="/admin/sign-in" />;
  if (who.data?.mfa_done) return <Redirect href="/admin" />;
  if (who.data && !who.data.is_admin_account) return <Redirect href="/admin" />; // shows "No admin access"

  const codeError = !/^\d{6}$/.test(code) ? 'Enter the 6-digit code from your authenticator app.' : null;

  async function verify(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    setError(null);
    if (codeError || !setup) return;
    setBusy(true);
    try {
      const { error: err } = await supabase.auth.mfa.challengeAndVerify({ factorId: setup.factorId, code });
      if (err) throw err;
      router.replace('/admin');
    } catch (err) {
      const msg = errorText(err);
      setError(/invalid|expired/i.test(msg) ? 'That code is wrong or has expired. Enter the newest code from the app.' : msg);
      setCode('');
      setTouched(false);
      setBusy(false);
    }
  }

  return (
    <div className="adm-center">
      <div className="adm-authcard">
        <form className="adm-card" onSubmit={verify} noValidate>
          <h3 style={{ fontSize: 20, marginBottom: 4 }}>{setup?.enrolling ? 'Set up your authenticator' : 'Enter your code'}</h3>
          <p style={{ margin: '0 0 16px', color: '#5f676e' }}>Step 2 of 2. Admin access needs a code from an authenticator app, not only a password.</p>
          {who.error ? <ErrorState title="Could not check your admin access" message={who.error} onRetry={who.retry} /> : null}
          {setupError ? <ErrorState title="Could not start the authenticator step" message={setupError} onRetry={() => setAttempt((n) => n + 1)} /> : null}
          {!setup && !setupError && !who.error ? <FullPageLoadingInline /> : null}
          {setup?.enrolling ? (
            <>
              <ol className="adm-steps">
                <li>Open Google Authenticator, Microsoft Authenticator or a similar app on your phone.</li>
                <li>Add an account and scan this QR code.</li>
                <li>Type the 6-digit code it shows.</li>
              </ol>
              {setup.qr ? <div className="adm-qr"><img src={svgDataUrl(setup.qr)} alt="QR code for your authenticator app" /></div> : null}
              {setup.secret ? (
                <div className="adm-field">
                  <span className="adm-field-hint">Can't scan? Enter this key in the app instead:</span>
                  <span className="adm-secret">{setup.secret}</span>
                </div>
              ) : null}
            </>
          ) : null}
          {setup ? (
            <>
              {error ? <div className="adm-alert adm-alert-error" role="alert">{error}</div> : null}
              <div className="adm-field">
                <label htmlFor="adm-code">6-digit code</label>
                <input id="adm-code" className="adm-input adm-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6}
                  autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  aria-invalid={touched && !!codeError} />
                {touched && codeError ? <span className="adm-field-error">{codeError}</span> : null}
              </div>
              <button type="submit" className="adm-btn adm-btn-primary adm-btn-block" disabled={busy}>
                {busy ? 'Checking…' : setup.enrolling ? 'Turn on and continue' : 'Verify'}
              </button>
            </>
          ) : null}
          <button type="button" className="adm-btn adm-btn-ghost adm-btn-block" style={{ marginTop: 8 }} onClick={() => adminSignOut()}>
            Use a different account
          </button>
        </form>
        <p style={{ fontSize: 13, color: '#5f676e', textAlign: 'center', marginTop: 16 }}>
          Lost your phone? Another owner (or the Supabase dashboard) can reset your authenticator.
        </p>
      </div>
    </div>
  );
}

function FullPageLoadingInline() {
  return (
    <div role="status" aria-live="polite" style={{ padding: '12px 0' }}>
      <div className="adm-skel" style={{ height: 180, width: 180, margin: '0 auto 12px' }} />
      <div className="adm-skel" style={{ height: 14 }} />
    </div>
  );
}

// Supabase returns the QR code as "data:image/svg+xml;utf-8,<svg…>" with raw SVG text. Rebuild it as a
// standard, encoded data URL so every browser shows it.
function svgDataUrl(qr: string) {
  const i = qr.indexOf(',');
  if (!qr.startsWith('data:image/svg+xml') || i < 0) return qr;
  let svg = qr.slice(i + 1);
  try {
    svg = decodeURIComponent(svg);
  } catch {
    // raw SVG text, use as is
  }
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
