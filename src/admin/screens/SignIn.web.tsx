// Admin sign-in, step 1 of 2: email and password. Step 2 is the authenticator code (Mfa.web.tsx).
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useState, type FormEvent } from 'react';
import { useAuth } from '../../lib/auth';
import { DEMO, errorText, supabase } from '../../lib/supabase';
import { DataBadge } from '../ui/States.web';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function AdminSignIn() {
  const { session } = useAuth();
  const { m } = useLocalSearchParams<{ m?: string }>();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const emailError = !email.trim() ? 'Enter your email.' : !EMAIL.test(email.trim()) && !DEMO ? 'Enter a valid email address.' : null;
  const passwordError = !password ? 'Enter your password.' : null;

  // Already signed in: the dashboard decides between MFA, no access and the dashboard itself.
  if (session && !busy) return <Redirect href="/admin" />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    setError(null);
    if (emailError || passwordError) return;
    setBusy(true);
    try {
      const { error: err } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (err) throw err;
      router.replace('/admin');
    } catch (err) {
      const msg = errorText(err);
      setError(/invalid login/i.test(msg) ? 'Wrong email or password.' : msg);
      setBusy(false);
    }
  }

  return (
    <div className="adm-center">
      <div className="adm-authcard">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 20 }}>
          <span className="adm-brand-mark" style={{ color: '#fff' }} aria-hidden>W</span>
          <span style={{ fontWeight: 600, fontSize: 16 }}>Admin dashboard</span>
          <span style={{ marginLeft: 'auto' }}><DataBadge /></span>
        </div>
        <form className="adm-card" onSubmit={submit} noValidate>
          <h3 style={{ fontSize: 20, marginBottom: 4 }}>Sign in</h3>
          <p style={{ margin: '0 0 20px', color: '#5f676e' }}>Step 1 of 2. Next you enter the code from your authenticator app.</p>
          {m ? <div className="adm-alert adm-alert-info" role="status">{m}</div> : null}
          {error ? <div className="adm-alert adm-alert-error" role="alert">{error}</div> : null}
          {DEMO ? (
            <div className="adm-alert adm-alert-warning">Demo build: sign in as <strong>admin@demo</strong> with any password. Sample data only.</div>
          ) : null}
          <div className="adm-field">
            <label htmlFor="adm-email">Email</label>
            <input id="adm-email" className="adm-input" type="email" autoComplete="username" value={email}
              onChange={(e) => setEmail(e.target.value)} aria-invalid={touched && !!emailError} />
            {touched && emailError ? <span className="adm-field-error">{emailError}</span> : null}
          </div>
          <div className="adm-field">
            <label htmlFor="adm-password">Password</label>
            <input id="adm-password" className="adm-input" type="password" autoComplete="current-password" value={password}
              onChange={(e) => setPassword(e.target.value)} aria-invalid={touched && !!passwordError} />
            {touched && passwordError ? <span className="adm-field-error">{passwordError}</span> : null}
          </div>
          <button type="submit" className="adm-btn adm-btn-primary adm-btn-block" disabled={busy}>
            {busy ? 'Signing in…' : 'Continue'}
          </button>
        </form>
        <p style={{ fontSize: 13, color: '#5f676e', textAlign: 'center', marginTop: 16 }}>
          For admins only. Every admin action is recorded.
        </p>
      </div>
    </div>
  );
}
