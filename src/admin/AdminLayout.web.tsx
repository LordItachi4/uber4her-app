// The admin dashboard frame (web only). It decides who may see the dashboard and draws the sidebar and top bar.
// This check is for a smooth experience only: the database refuses admin data to anyone who is not an
// active admin with MFA done (is_admin() in 011_admin_foundation.sql), whatever this code does.
import { Redirect, router, Slot, usePathname } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type MouseEvent } from 'react';
import { signOutTo, switchAccount, useAuth } from '../lib/auth';
import { sosAlerts, whoami, type SosAlert, type WhoAmI } from './api';
import { timeAgo } from './format';
import { useAdminQuery } from './hooks/useAdminQuery';
import { listenToSignals } from './hooks/useTableRefresh';
import { can, NAV, ROLE_LABEL, type Permission } from './permissions';
import { ConfirmDialog } from './ui/ConfirmDialog.web';
import { Icon } from './ui/Icons.web';
import { DataBadge, ErrorState, FullPageLoading, useAdminStyles } from './ui/States.web';

const IDLE_MINUTES = 30;
const PUBLIC_PAGES = ['/admin/sign-in', '/admin/mfa'];

type AdminCtx = { me: WhoAmI; can: (...p: Permission[]) => boolean; signOut: (message?: string) => Promise<void> };
const Ctx = createContext<AdminCtx | null>(null);
export function useAdmin() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAdmin must be used inside the admin layout');
  return c;
}

/** Signs out and returns to the admin sign-in page, optionally with a message. */
export async function adminSignOut(message?: string) {
  await signOutTo(message ? `/admin/sign-in?m=${encodeURIComponent(message)}` : '/admin/sign-in');
}

/** Full href for an admin path, including the site's base folder (GitHub Pages serves the app under a sub-folder). */
export function adminHref(path: string) {
  const base = typeof window === 'undefined' ? '' : window.location.pathname.split('/admin')[0].replace(/\/$/, '');
  return `${base}${path}`;
}

export function go(e: MouseEvent, path: string) {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; // let the browser open a new tab
  e.preventDefault();
  router.push(path as never);
}

export default function AdminLayout() {
  useAdminStyles();
  const path = usePathname();
  const { session, loading } = useAuth();
  const token = session?.access_token;
  const who = useAdminQuery(whoami, [session?.user.id, token], Boolean(session));

  if (PUBLIC_PAGES.includes(path)) {
    return (
      <div className="adm-root">
        <Slot />
      </div>
    );
  }
  if (loading || (session && who.loading && !who.data)) return <FullPageLoading label="Checking your access" />;
  if (!session) return <Redirect href="/admin/sign-in" />;
  if (who.error) {
    return (
      <div className="adm-root">
        <div className="adm-center">
          <div className="adm-card" style={{ maxWidth: 480 }}>
            <ErrorState title="Could not check your admin access" message={who.error} onRetry={who.retry} />
          </div>
        </div>
      </div>
    );
  }
  const me = who.data;
  if (!me?.is_admin_account) return <NoAccess />;
  if (!me.mfa_done) return <Redirect href="/admin/mfa" />;
  return <Shell me={me} />;
}

function NoAccess() {
  const { profile, session } = useAuth();
  return (
    <div className="adm-root">
      <div className="adm-center">
        <div className="adm-authcard">
          <div className="adm-card">
            <div className="adm-state" style={{ padding: '8px 0' }}>
              <div className="adm-state-icon"><Icon name="lock" size={22} /></div>
              <h3>No admin access</h3>
              <p>
                {profile?.full_name ?? session?.user.email ?? 'This account'} is not an active admin. If you should have access,
                ask the owner to add you.
              </p>
              {switchAccount ? (
                <button className="adm-btn adm-btn-primary" onClick={() => switchAccount?.('/admin/sign-in')} style={{ marginBottom: 8 }}>
                  Sign in as an admin in this tab
                </button>
              ) : null}
              <button className="adm-btn adm-btn-secondary" onClick={() => adminSignOut()}>Sign out</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Shell({ me }: { me: WhoAmI }) {
  const path = usePathname();
  const { profile, session } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false); // phone drawer
  const [userOpen, setUserOpen] = useState(false);
  const [confirmOut, setConfirmOut] = useState(false);
  const has = useCallback((...p: Permission[]) => can(me.permissions, p), [me.permissions]);
  const ctx: AdminCtx = { me, can: has, signOut: adminSignOut };
  // The section a page belongs to: /admin/drivers/<id> is still under Drivers.
  const inSection = (href: string) => path === href || (href !== '/admin' && path.startsWith(`${href}/`));
  const current = NAV.find((n) => inSection(`/admin${n.key ? `/${n.key}` : ''}`));
  const name = profile?.full_name || session?.user.email || 'Admin';

  useEffect(() => setMenuOpen(false), [path]);
  useIdleSignOut();

  const groups = [...new Set(NAV.map((n) => n.group))];

  return (
    <Ctx.Provider value={ctx}>
      <div className="adm-root">
        <div className={`adm-backdrop${menuOpen ? ' adm-open' : ''}`} onClick={() => setMenuOpen(false)} />
        <aside className={`adm-sidebar${menuOpen ? ' adm-open' : ''}`} aria-label="Admin sections">
          <div className="adm-brand">
            <span className="adm-brand-mark" aria-hidden>W</span>
            <span className="adm-brand-text">Admin</span>
          </div>
          <nav className="adm-nav">
            {groups.map((g) => {
              const items = NAV.filter((n) => n.group === g && has(...n.needs));
              if (!items.length) return null;
              return (
                <div key={g}>
                  <div className="adm-group">{g}</div>
                  <div className="adm-group-rule" />
                  {items.map((n) => {
                    const href = `/admin${n.key ? `/${n.key}` : ''}`;
                    return (
                      <a key={n.key} href={adminHref(href)} onClick={(e) => go(e, href)} className="adm-navitem"
                        aria-current={inSection(href) ? 'page' : undefined} title={n.label}>
                        <Icon name={n.icon} />
                        <span className="adm-navlabel">{n.label}</span>
                        {!n.built ? <span className="adm-soon">{n.task}</span> : null}
                      </a>
                    );
                  })}
                </div>
              );
            })}
          </nav>
        </aside>

        <div className="adm-main">
          {has('safety.view') ? <SosBanner path={path} /> : null}
          <header className="adm-topbar">
            <button className="adm-btn adm-btn-ghost adm-menu-btn" aria-label="Open menu" onClick={() => setMenuOpen(true)}>
              <Icon name="menu" />
            </button>
            <h1>{current?.label ?? 'Admin'}</h1>
            <span className="adm-hide-sm"><DataBadge /></span>
            <div className="adm-spacer" />
            <div style={{ position: 'relative' }}>
              <button className="adm-userbtn" aria-haspopup="menu" aria-expanded={userOpen} onClick={() => setUserOpen((v) => !v)}>
                <span className="adm-avatar" aria-hidden>{name.slice(0, 1).toUpperCase()}</span>
                <span className="adm-hide-sm" style={{ textAlign: 'left', lineHeight: 1.25 }}>
                  <span style={{ display: 'block', fontWeight: 500 }}>{name}</span>
                  <span style={{ display: 'block', fontSize: 12, color: '#5f676e' }}>{me.role ? ROLE_LABEL[me.role] : ''}</span>
                </span>
              </button>
              {userOpen ? (
                <div className="adm-popover" role="menu" onMouseLeave={() => setUserOpen(false)}>
                  <div style={{ padding: '6px 10px 10px', fontSize: 13, color: '#5f676e' }}>
                    Signed in with authenticator code. You are signed out after {IDLE_MINUTES} minutes without activity.
                  </div>
                  {switchAccount ? (
                    <button role="menuitem" className="adm-btn adm-btn-ghost" onClick={() => switchAccount?.('/')}>
                      Use another account in this tab
                    </button>
                  ) : null}
                  <button role="menuitem" className="adm-btn adm-btn-ghost" onClick={() => { setUserOpen(false); setConfirmOut(true); }}>
                    <Icon name="logout" /> Sign out
                  </button>
                </div>
              ) : null}
            </div>
          </header>
          <main className="adm-content">
            <div className="adm-page">
              <Slot />
            </div>
          </main>
        </div>
        <ConfirmDialog open={confirmOut} title="Sign out?" message="You will need your password and authenticator code to sign in again."
          confirmLabel="Sign out" onConfirm={() => adminSignOut()} onClose={() => setConfirmOut(false)} />
      </div>
    </Ctx.Provider>
  );
}

/**
 * Red banner on every admin page while an SOS is waiting for someone to take it on (Task A4). It updates live
 * through the incidents change signal (017), and every 30 seconds in case a live update is missed.
 */
function SosBanner({ path }: { path: string }) {
  const [state, setState] = useState<{ alerts: SosAlert[]; count: number } | null>(null);
  const [, tick] = useState(0);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => sosAlerts().then((s) => live && setState(s)).catch(() => undefined);
    const soon = () => { clearTimeout(timer); timer = setTimeout(load, 500); };
    load();
    const every = setInterval(() => { load(); tick((n) => n + 1); }, 30_000);
    const stop = listenToSignals('admin-sos-banner', ['incidents'], soon);
    return () => {
      live = false;
      clearTimeout(timer);
      clearInterval(every);
      stop();
    };
  }, []);
  if (!state || state.count === 0) return null;
  const first = state.alerts[0];
  const href = state.count === 1 && first ? `/admin/safety/${first.id}` : '/admin/safety?kind=sos';
  if (first && path === `/admin/safety/${first.id}` && state.count === 1) return null; // already on it
  return (
    <div className="adm-sos" role="alert">
      <span className="adm-sos-dot" aria-hidden />
      <span>
        <b>{state.count === 1 ? `SOS from ${first?.reporter_name ?? 'a user'}` : `${state.count} SOS alerts`}</b>
        {first ? ` · ${state.count === 1 ? '' : 'latest '}${timeAgo(first.created_at)}` : ''} · nobody has taken {state.count === 1 ? 'it' : 'them'} on yet
      </span>
      <a className="adm-btn" href={adminHref(href)} onClick={(e) => go(e, href)}>{state.count === 1 ? 'Open SOS' : 'Open SOS list'}</a>
    </div>
  );
}

/** Signs the admin out after 30 minutes without mouse or keyboard activity. */
function useIdleSignOut() {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    const reset = () => {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => adminSignOut(`You were signed out after ${IDLE_MINUTES} minutes without activity.`), IDLE_MINUTES * 60_000);
    };
    const events = ['mousemove', 'keydown', 'click', 'scroll', 'touchstart'] as const;
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    reset();
    return () => {
      clearTimeout(timer.current);
      events.forEach((e) => window.removeEventListener(e, reset));
    };
  }, []);
}
