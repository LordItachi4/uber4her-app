// Admin Users & Permissions (Task A10), from 020_admin_users.sql. Owners only.
// Three views: the admins (add, change role, switch off/on), the roles in plain words, and the audit log.
// The page only asks; the database checks the Owner role, MFA, the reason, "not yourself" and "keep one Owner".
import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { DEMO } from '../../lib/supabase';
import { adminHref, go, useAdmin } from '../AdminLayout.web';
import {
  addAdmin, adminUsers, auditExport, auditList, setAdminActive, setAdminRole,
  type AdminUser, type AdminUserTab, type AuditFilters, type AuditRow,
} from '../api';
import { dateTime, TZ, timeAgo } from '../format';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { PERMISSION_GROUPS, ROLE_LABEL, ROLE_PERMISSIONS, ROLE_SUMMARY, type AdminRole } from '../permissions';
import { ConfirmDialog } from '../ui/ConfirmDialog.web';
import { Pagination, SearchInput, Tabs } from '../ui/ListControls.web';
import { Badge } from '../ui/StatusBadge.web';
import { EmptyState, ErrorState, PageHeader, Skeleton } from '../ui/States.web';

const ROLES = Object.keys(ROLE_LABEL) as AdminRole[];
type View = 'admins' | 'roles' | 'audit';

export default function Admins() {
  const { can } = useAdmin();
  const params = useLocalSearchParams<{ view?: string }>();
  const mayManage = can('admins.manage');
  const mayAudit = can('audit.view');
  const views: { key: View; label: string }[] = [
    ...(mayManage ? [{ key: 'admins' as View, label: 'Admins' }, { key: 'roles' as View, label: 'Roles' }] : []),
    ...(mayAudit ? [{ key: 'audit' as View, label: 'Audit log' }] : []),
  ];
  if (!views.length) {
    return <div className="adm-card"><EmptyState icon="lock" title="Not available for your role">Only an Owner can manage admins and read the audit log.</EmptyState></div>;
  }
  const view = (views.some((v) => v.key === params.view) ? params.view : views[0].key) as View;

  return (
    <>
      <PageHeader title="Admin Users & Permissions"
        subtitle={`Who can use this dashboard, what each role may do, and every sensitive action taken here.${DEMO ? ' Sample data (not live).' : ''}`} />
      <Tabs label="Admin users view" value={view}
        onChange={(k) => router.setParams({ view: k === views[0].key ? undefined : k, tab: undefined, q: undefined, page: undefined } as never)}
        tabs={views} />
      {view === 'admins' ? <AdminList /> : view === 'roles' ? <Roles /> : <AuditLog />}
    </>
  );
}

// ---------- Admins ----------
function AdminList() {
  const params = useLocalSearchParams<{ tab?: string; q?: string; page?: string }>();
  const tab: AdminUserTab = params.tab === 'off' ? 'off' : 'active';
  const q = params.q ?? '';
  const page = Math.max(1, Number(params.page) || 1);
  const list = useAdminQuery(() => adminUsers(tab, q, page), [tab, q, page]);
  const set = (p: Record<string, string | undefined>) => router.setParams(p as never);
  const [adding, setAdding] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [roleFor, setRoleFor] = useState<AdminUser | null>(null);
  const [switchFor, setSwitchFor] = useState<AdminUser | null>(null);
  const d = list.data;
  const noMfa = d?.rows.filter((r) => r.active && !r.mfa_set_up).length ?? 0;

  return (
    <>
      {done ? <div className="adm-alert adm-alert-info" role="status">{done}</div> : null}
      {adding ? (
        <AddAdmin onClose={() => setAdding(false)} onAdded={(msg) => { setAdding(false); setDone(msg); list.retry(); }} />
      ) : null}
      <Tabs label="Admin group" value={tab} onChange={(k) => set({ tab: k === 'active' ? undefined : k, page: undefined })}
        tabs={[{ key: 'active', label: 'Active', count: d?.counts.active }, { key: 'off', label: 'Switched off', count: d?.counts.off }]} />
      <div className="adm-card" style={{ padding: 16 }}>
        <div className="adm-toolbar">
          <SearchInput label="Search admins" placeholder="Search admins by name or email" value={q}
            onSearch={(v) => set({ q: v || undefined, page: undefined })} />
          {q ? <button className="adm-btn adm-btn-ghost" onClick={() => set({ q: undefined, page: undefined })}>Clear</button> : null}
          <span className="adm-spacer" />
          {!adding ? <button className="adm-btn adm-btn-primary" onClick={() => { setDone(null); setAdding(true); }}>Add admin</button> : null}
        </div>
        {tab === 'active' && noMfa > 0 ? (
          <div className="adm-alert adm-alert-warning" role="note">
            {noMfa === 1 ? '1 admin has' : `${noMfa} admins have`} not set up an authenticator app yet, so they cannot open the dashboard until they do.
          </div>
        ) : null}
        {list.error && !d ? (
          <ErrorState message={list.error} onRetry={list.retry} />
        ) : !d ? (
          <div aria-busy="true" aria-label="Loading admins">{[0, 1, 2].map((i) => <div key={i} style={{ padding: '14px 0' }}><Skeleton height={20} /></div>)}</div>
        ) : d.rows.length === 0 ? (
          <EmptyState icon={q ? 'search' : 'admins'} title={q ? 'No matching admins' : 'Nothing here'}>
            {q ? 'No admin in this list matches your search.' : tab === 'off' ? 'No admin is switched off.' : 'No active admins.'}
          </EmptyState>
        ) : (
          <>
            {list.error ? <div className="adm-alert adm-alert-error" role="alert">Could not refresh: {list.error}</div> : null}
            <div style={{ overflowX: 'auto' }}>
              <table className="adm-dtable">
                <thead>
                  <tr>
                    <th scope="col">Admin</th>
                    <th scope="col">Role</th>
                    <th scope="col">Authenticator</th>
                    <th scope="col" className="adm-hide-md">Last sign-in</th>
                    <th scope="col" className="adm-hide-md">Added</th>
                    <th scope="col"><span className="adm-hide-sm">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {d.rows.map((r) => (
                    <tr key={r.user_id} style={{ cursor: 'default' }}>
                      <td>
                        <div style={{ minWidth: 0 }}>
                          <b>{r.full_name || 'No name'}</b> {r.is_me ? <Badge tone="info">You</Badge> : null} {r.blocked ? <Badge tone="danger">Blocked</Badge> : null}
                          <div className="adm-field-hint">{r.email ?? 'No email'}</div>
                        </div>
                      </td>
                      <td><Badge tone={r.role === 'owner' ? 'success' : 'neutral'}>{ROLE_LABEL[r.role]}</Badge></td>
                      <td>{r.mfa_set_up ? <Badge tone="success">Set up</Badge> : <Badge tone="warning">Not yet</Badge>}</td>
                      <td className="adm-hide-md">
                        {r.last_sign_in_at ? <span title={dateTime(r.last_sign_in_at)}>{timeAgo(r.last_sign_in_at)}</span> : <span className="adm-field-hint">Never</span>}
                      </td>
                      <td className="adm-hide-md">
                        <span title={dateTime(r.added_at)}>{new Date(r.added_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: TZ })}</span>
                        <div className="adm-field-hint">{r.added_by_name ? `by ${r.added_by_name}` : 'in the database'}</div>
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {r.is_me ? (
                          <span className="adm-field-hint" title="Another Owner can change your access">Your own access</span>
                        ) : (
                          <div style={{ display: 'flex', gap: 8 }}>
                            {r.active ? <button className="adm-btn adm-btn-secondary" onClick={() => { setDone(null); setRoleFor(r); }}>Change role</button> : null}
                            <button className={`adm-btn ${r.active ? 'adm-btn-ghost' : 'adm-btn-secondary'}`} onClick={() => { setDone(null); setSwitchFor(r); }}>
                              {r.active ? 'Switch off' : 'Switch on'}
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={d.page} perPage={d.per_page} total={d.total} noun="admins" onPage={(p) => set({ page: p > 1 ? String(p) : undefined })} />
          </>
        )}
      </div>

      <div className="adm-card" style={{ marginTop: 16 }}>
        <div className="adm-cardhead"><h3>Lost authenticator</h3></div>
        <p className="adm-cardsub">
          If an admin loses the phone with her authenticator app, remove her old one so she can set up a new one at her next sign-in.
          This needs Supabase's own dashboard, because this page never holds the key that can change sign-in settings.
        </p>
        <ol className="adm-steps">
          <li>Open the Supabase dashboard, then Authentication, then Users.</li>
          <li>Find her by email and open her.</li>
          <li>Under multi-factor authentication, delete the authenticator.</li>
          <li>Ask her to sign in at the admin page and scan the new code.</li>
        </ol>
        <p className="adm-field-hint">Make sure it is really her asking (call her on a number you already know) before you do this.</p>
      </div>

      <ConfirmDialog open={!!roleFor} onClose={() => setRoleFor(null)}
        title={roleFor ? `Change ${roleFor.full_name || 'this admin'}'s role?` : ''} confirmLabel="Change role"
        message={roleFor ? `She is ${ROLE_LABEL[roleFor.role]} now. The new role applies to her next click in the dashboard.` : ''}
        choice={{ label: 'New role', options: roleFor ? ROLES.filter((x) => x !== roleFor.role).map((x) => ({ value: x, label: `${ROLE_LABEL[x]}: ${ROLE_SUMMARY[x]}` })) : [] }}
        reason={{ label: 'Why?', minLength: 10, multiline: true, hint: '10 to 300 characters, kept in the audit log.' }}
        onConfirm={async (why, role) => {
          if (!roleFor) return;
          if (why.length > 300) throw new Error('Keep the reason under 300 characters.');
          await setAdminRole(roleFor.user_id, role as AdminRole, why);
          setDone(`${roleFor.full_name || 'The admin'} is now ${ROLE_LABEL[role as AdminRole]}.`);
          list.retry();
        }} />
      <ConfirmDialog open={!!switchFor} onClose={() => setSwitchFor(null)} danger={!!switchFor?.active}
        title={switchFor ? `${switchFor.active ? 'Switch off' : 'Switch on'} ${switchFor.full_name || 'this admin'}?` : ''}
        confirmLabel={switchFor?.active ? 'Switch off' : 'Switch on'}
        message={switchFor?.active
          ? 'She loses access to the dashboard with her next click. Nothing she did is deleted, and you can switch her back on later.'
          : `She gets her ${switchFor ? ROLE_LABEL[switchFor.role] : ''} access back. She still needs her authenticator code to sign in.`}
        reason={{ label: 'Why?', minLength: 10, multiline: true, hint: '10 to 300 characters, kept in the audit log.' }}
        onConfirm={async (why) => {
          if (!switchFor) return;
          if (why.length > 300) throw new Error('Keep the reason under 300 characters.');
          await setAdminActive(switchFor.user_id, !switchFor.active, why);
          setDone(`${switchFor.full_name || 'The admin'} is switched ${switchFor.active ? 'off' : 'back on'}.`);
          list.retry();
        }} />
    </>
  );
}

function AddAdmin({ onClose, onAdded }: { onClose: () => void; onAdded: (msg: string) => void }) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<AdminRole | ''>('');
  const [why, setWhy] = useState('');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errs = {
    email: /^[^\s@]+@[^\s@]+$/.test(email.trim()) ? null : 'Enter the email she signed up with',
    role: role ? null : 'Choose a role',
    why: why.trim().length < 10 ? 'Write at least 10 characters' : why.trim().length > 300 ? 'Keep it under 300 characters' : null,
  };
  async function submit() {
    setTouched(true);
    if (errs.email || errs.role || errs.why || !role) return;
    setBusy(true);
    setError(null);
    try {
      await addAdmin(email.trim(), role, why.trim());
      onAdded(`${email.trim()} is now ${ROLE_LABEL[role]}. She signs in at the admin page and sets up her authenticator app.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e));
    } finally {
      setBusy(false);
    }
  }
  const show = (k: keyof typeof errs) => (touched && errs[k] ? <span className="adm-field-error">{errs[k]}</span> : null);
  return (
    <div className="adm-card" style={{ marginBottom: 16 }} role="region" aria-label="Add an admin">
      <div className="adm-cardhead"><h3>Add an admin</h3></div>
      <p className="adm-cardsub">
        She must sign up in the app first, with her own email. Use a separate account for admin work: driver accounts and accounts that have taken rides are refused.
      </p>
      {error ? <div className="adm-alert adm-alert-error" role="alert">{error}</div> : null}
      <div className="adm-setgrid">
        <div className="adm-field">
          <label htmlFor="add-email">Email she signed up with</label>
          <input id="add-email" className="adm-input" type="email" autoComplete="off" value={email} maxLength={200}
            aria-invalid={touched && !!errs.email} onChange={(e) => setEmail(e.target.value)} />
          {show('email')}
        </div>
        <div className="adm-field">
          <label htmlFor="add-role">Role</label>
          <select id="add-role" className="adm-input" value={role} aria-invalid={touched && !!errs.role} onChange={(e) => setRole(e.target.value as AdminRole)}>
            <option value="">Choose…</option>
            {ROLES.map((x) => <option key={x} value={x}>{ROLE_LABEL[x]}</option>)}
          </select>
          {role ? <span className="adm-field-hint">{ROLE_SUMMARY[role]}</span> : show('role')}
        </div>
      </div>
      <div className="adm-field">
        <label htmlFor="add-why">Why does she need access?</label>
        <textarea id="add-why" className="adm-input adm-textarea" rows={2} value={why} maxLength={1000}
          aria-invalid={touched && !!errs.why} onChange={(e) => setWhy(e.target.value)} />
        {show('why') ?? <span className="adm-field-hint">10 to 300 characters, kept in the audit log.</span>}
      </div>
      <div className="adm-dialog-actions">
        <button className="adm-btn adm-btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="adm-btn adm-btn-primary" onClick={submit} disabled={busy}>{busy ? 'Working…' : 'Add admin'}</button>
      </div>
    </div>
  );
}

// ---------- Roles ----------
function Roles() {
  return (
    <>
      <div className="adm-alert adm-alert-info" role="note">
        Roles are fixed. The database checks them on every request, so hiding a button here is only for convenience. Every admin also needs her authenticator app.
      </div>
      <div className="adm-card" style={{ padding: 16 }}>
        <div style={{ overflowX: 'auto' }}>
          <table className="adm-dtable" aria-label="What each role may do">
            <thead>
              <tr>
                <th scope="col">Permission</th>
                {ROLES.map((r) => <th key={r} scope="col" style={{ textAlign: 'center' }}>{ROLE_LABEL[r].replace(' (read-only)', '')}</th>)}
              </tr>
            </thead>
            <tbody>
              <tr style={{ cursor: 'default' }}>
                <td className="adm-field-hint">In short</td>
                {ROLES.map((r) => <td key={r} className="adm-field-hint" style={{ minWidth: 140, verticalAlign: 'top' }}>{ROLE_SUMMARY[r]}</td>)}
              </tr>
              {PERMISSION_GROUPS.map((g) => [
                <tr key={g.title} style={{ cursor: 'default' }}><th scope="rowgroup" colSpan={ROLES.length + 1} style={{ paddingTop: 16, textTransform: 'uppercase', fontSize: 12, letterSpacing: 0.4 }}>{g.title}</th></tr>,
                ...g.items.map((p) => (
                  <tr key={p.key} style={{ cursor: 'default' }}>
                    <th scope="row" style={{ fontWeight: 400 }}>{p.label}</th>
                    {ROLES.map((r) => {
                      const yes = ROLE_PERMISSIONS[r].includes(p.key);
                      return (
                        <td key={r} style={{ textAlign: 'center' }}>
                          {yes ? <span className="adm-ok" aria-label="Yes">✓</span> : <span className="adm-field-hint" aria-label="No">–</span>}
                        </td>
                      );
                    })}
                  </tr>
                )),
              ])}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

// ---------- Audit log ----------
const ACTIONS: { key: string; label: string }[] = [
  { key: 'driver.', label: 'Drivers' },
  { key: 'profile.', label: 'Passengers and accounts' },
  { key: 'ride.', label: 'Rides' },
  { key: 'incident.', label: 'Safety' },
  { key: 'finance.', label: 'Finance downloads' },
  { key: 'pricing_config.', label: 'Prices and commission' },
  { key: 'admin.', label: 'Admins' },
  { key: 'audit.', label: 'Audit log downloads' },
  { key: 'notify.', label: 'Messages sent' },
  { key: 'analytics.', label: 'Analytics downloads' },
];
const ACTION_LABEL: Record<string, string> = {
  'driver.status': 'Driver status changed',
  'driver.reveal_id_number': 'Driver ID number shown',
  'driver.reveal_phone': 'Driver phone shown',
  'driver.update': 'Driver details changed',
  'profile.block': 'Account blocked or unblocked',
  'profile.role': 'Account type changed',
  'profile.update': 'Account details changed',
  'profile.reveal_phone': 'Passenger phone shown',
  'ride.cancel': 'Ride cancelled',
  'ride.mark_paid': 'Trip marked paid',
  'ride.update': 'Ride changed',
  'ride.reveal_rider': 'Rider phone shown',
  'ride.reveal_driver': 'Driver phone shown',
  'ride.reveal_trusted_contact': 'Trusted contact shown',
  'incident.update': 'Incident updated',
  'incident.note': 'Incident note added',
  'incident.reveal_reporter': 'Reporter phone shown',
  'incident.reveal_rider': 'Rider phone shown',
  'incident.reveal_driver': 'Driver phone shown',
  'incident.reveal_trusted_contact': 'Trusted contact shown',
  'finance.export': 'Trips downloaded (CSV)',
  'live_map.view': 'Live map opened',
  'pricing_config.update': 'Prices or commission changed',
  'admin.insert': 'Admin added',
  'admin.update': 'Admin role or access changed',
  'audit.export': 'Audit log downloaded (CSV)',
  'notify.send': 'Message sent to a group',
  'analytics.export': 'Analytics downloaded (CSV)',
};
const TARGET_LABEL: Record<string, string> = {
  driver: 'Driver', profile: 'Account', ride: 'Ride', rides: 'Rides', incident: 'Incident', pricing_config: 'Prices',
  admin_member: 'Admin', admin_audit_log: 'Audit log', map: 'Live map', broadcast: 'Message', analytics: 'Analytics report',
};
const actionLabel = (a: string) => ACTION_LABEL[a] ?? a;
function targetPath(r: AuditRow): string | null {
  if (!r.target_id) return null;
  if (r.target_type === 'driver') return `/admin/drivers/${r.target_id}`;
  if (r.target_type === 'ride') return `/admin/rides/${r.target_id}`;
  if (r.target_type === 'incident') return `/admin/safety/${r.target_id}`;
  if (r.target_type === 'profile' && r.action !== 'profile.role') return `/admin/passengers/${r.target_id}`;
  return null;
}
function showValue(v: unknown): string {
  if (v == null) return '–';
  if (typeof v === 'string') return v;
  return JSON.stringify(v);
}
function Changes({ changes }: { changes: Record<string, unknown> | null }) {
  const keys = Object.keys(changes ?? {});
  if (!changes || !keys.length) return <span className="adm-field-hint">–</span>;
  return (
    <ul className="adm-changes">
      {keys.slice(0, 8).map((k) => {
        const v = changes[k] as { from?: unknown; to?: unknown } | unknown;
        const pair = v && typeof v === 'object' && !Array.isArray(v) && ('from' in (v as object) || 'to' in (v as object));
        const diff = pair && (v as { from?: unknown }).from != null; // a new value (from nothing) shows as just the value
        if (pair && !diff) return <li key={k}><b>{k.replace(/_/g, ' ')}</b><span>{showValue((v as { to?: unknown }).to)}</span></li>;
        return (
          <li key={k}>
            <b>{k.replace(/_/g, ' ')}</b>
            {diff ? (
              <><span className="adm-old">{showValue((v as { from?: unknown }).from)}</span><span aria-label="to">→</span><span>{showValue((v as { to?: unknown }).to)}</span></>
            ) : <span>{showValue(v)}</span>}
          </li>
        );
      })}
      {keys.length > 8 ? <li className="adm-field-hint">and {keys.length - 8} more</li> : null}
    </ul>
  );
}
const dayStart = (d: string) => (d ? new Date(`${d}T00:00:00+02:00`) : null); // Windhoek is UTC+2 all year
const dayEnd = (d: string) => (d ? new Date(new Date(`${d}T00:00:00+02:00`).getTime() + 86400e3) : null);

function AuditLog() {
  const [admin, setAdmin] = useState('');
  const [target, setTarget] = useState('');
  const [action, setAction] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [download, setDownload] = useState<{ busy: boolean; error: string | null; done: string | null }>({ busy: false, error: null, done: null });
  const badPeriod = !!from && !!to && to < from;
  const filters: AuditFilters = { admin: admin || null, target: target || null, action: action || null, from: dayStart(from), to: dayEnd(to), search };
  const key = JSON.stringify([admin, target, action, from, to, search, page]);
  const list = useAdminQuery(() => auditList(filters, page), [key], !badPeriod);
  const d = list.data;
  // Keep the filter choices while the next page loads, so the selects do not empty out.
  const choices = useRef<{ admins: { id: string; name: string | null }[]; targets: string[] }>({ admins: [], targets: [] });
  if (d) choices.current = { admins: d.admins, targets: d.targets };
  const filtered = Boolean(admin || target || action || from || to || search);
  const change = (fn: () => void) => { fn(); setPage(1); };

  async function downloadCsv() {
    setDownload({ busy: true, error: null, done: null });
    try {
      const rows = await auditExport(filters);
      saveCsv(`uber4her-audit-log-${new Date().toLocaleDateString('sv-SE', { timeZone: TZ })}.csv`, rows);
      setDownload({ busy: false, error: null, done: rows.length >= 5000 ? 'Downloaded the newest 5,000 rows. Narrow the filters to get older ones.' : null });
      list.retry(); // the download is now in the log
    } catch (e) {
      setDownload({ busy: false, error: e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e), done: null });
    }
  }

  return (
    <>
      <div className="adm-alert adm-alert-info" role="note">
        Every sensitive action in the dashboard is written here with who did it, her role, and her reason. Nobody can change or delete these rows, not even an Owner. Phone and ID numbers are never stored in the log.
      </div>
      {download.error ? <div className="adm-alert adm-alert-error" role="alert">Could not download: {download.error}</div> : null}
      {download.done ? <div className="adm-alert adm-alert-info" role="status">{download.done}</div> : null}
      <div className="adm-card" style={{ padding: 16 }}>
        <div className="adm-toolbar" style={{ flexWrap: 'wrap', alignItems: 'flex-end', gap: 12 }}>
          <div className="adm-field" style={{ margin: 0 }}>
            <label htmlFor="aud-admin">Who</label>
            <select id="aud-admin" className="adm-input" value={admin} onChange={(e) => change(() => setAdmin(e.target.value))}>
              <option value="">Everyone</option>
              {choices.current.admins.map((a) => <option key={a.id} value={a.id}>{a.name || 'No name'}</option>)}
            </select>
          </div>
          <div className="adm-field" style={{ margin: 0 }}>
            <label htmlFor="aud-action">What</label>
            <select id="aud-action" className="adm-input" value={action} onChange={(e) => change(() => setAction(e.target.value))}>
              <option value="">Any action</option>
              {ACTIONS.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
            </select>
          </div>
          <div className="adm-field" style={{ margin: 0 }}>
            <label htmlFor="aud-target">About</label>
            <select id="aud-target" className="adm-input" value={target} onChange={(e) => change(() => setTarget(e.target.value))}>
              <option value="">Anything</option>
              {choices.current.targets.map((t) => <option key={t} value={t}>{TARGET_LABEL[t] ?? t}</option>)}
            </select>
          </div>
          <div className="adm-field" style={{ margin: 0 }}>
            <label htmlFor="aud-from">From</label>
            <input id="aud-from" type="date" className="adm-input" value={from} onChange={(e) => change(() => setFrom(e.target.value))} />
          </div>
          <div className="adm-field" style={{ margin: 0 }}>
            <label htmlFor="aud-to">To</label>
            <input id="aud-to" type="date" className="adm-input" value={to} aria-invalid={badPeriod} onChange={(e) => change(() => setTo(e.target.value))} />
          </div>
          <SearchInput label="Search the audit log" placeholder="Search reasons or IDs in the audit log" value={search} onSearch={(v) => change(() => setSearch(v))} />
          {filtered ? (
            <button className="adm-btn adm-btn-ghost" onClick={() => change(() => { setAdmin(''); setTarget(''); setAction(''); setFrom(''); setTo(''); setSearch(''); })}>Clear</button>
          ) : null}
          <span className="adm-spacer" />
          <button className="adm-btn adm-btn-secondary" onClick={downloadCsv} disabled={download.busy || badPeriod}
            title="Download these rows as a spreadsheet (CSV), newest 5,000 at most. The download is recorded in the audit log.">
            {download.busy ? 'Preparing…' : 'Download CSV'}
          </button>
        </div>
        {badPeriod ? (
          <EmptyState icon="alert" title="Check the dates">The “To” date is before the “From” date.</EmptyState>
        ) : list.error && !d ? (
          <ErrorState message={list.error} onRetry={list.retry} />
        ) : !d ? (
          <div aria-busy="true" aria-label="Loading the audit log">{[0, 1, 2, 3, 4].map((i) => <div key={i} style={{ padding: '14px 0' }}><Skeleton height={20} /></div>)}</div>
        ) : d.rows.length === 0 ? (
          <EmptyState icon={filtered ? 'search' : 'inbox'} title={filtered ? 'Nothing matches' : 'No actions recorded yet'}>
            {filtered ? 'No row in the audit log matches these filters.' : 'Sensitive actions will be listed here as admins take them.'}
          </EmptyState>
        ) : (
          <>
            {list.error ? <div className="adm-alert adm-alert-error" role="alert">Could not refresh: {list.error}</div> : null}
            <div style={{ overflowX: 'auto' }}>
              <table className="adm-dtable">
                <thead>
                  <tr>
                    <th scope="col">When</th>
                    <th scope="col">Who</th>
                    <th scope="col">What</th>
                    <th scope="col">Why</th>
                    <th scope="col" className="adm-hide-md">Details</th>
                  </tr>
                </thead>
                <tbody>
                  {d.rows.map((r) => {
                    const path = targetPath(r);
                    return (
                      <tr key={r.id} style={{ cursor: 'default', verticalAlign: 'top' }}>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          <span title={dateTime(r.at)}>{dateTime(r.at)}</span>
                          <div className="adm-field-hint">{timeAgo(r.at)}</div>
                        </td>
                        <td style={{ minWidth: 120 }}>
                          <div>{r.admin_name ?? 'Unknown'}</div>
                          <div className="adm-field-hint">{r.admin_role ? ROLE_LABEL[r.admin_role] : r.admin_id ? 'Not an admin' : 'Database'}</div>
                        </td>
                        <td style={{ minWidth: 180 }}>
                          <div>{actionLabel(r.action)}</div>
                          <div className="adm-field-hint">
                            {TARGET_LABEL[r.target_type] ?? r.target_type}
                            {r.target_name ? <> · {r.target_name}</> : null}
                            {r.target_id ? (
                              path ? <> · <a href={adminHref(path)} onClick={(e) => go(e, path)}>open</a></> : r.target_name ? null : <> · <span className="adm-mono" title={r.target_id}>{r.target_id.slice(0, 8)}</span></>
                            ) : null}
                          </div>
                        </td>
                        <td style={{ minWidth: 180 }}>{r.reason ?? <span className="adm-field-hint">No reason recorded</span>}</td>
                        <td className="adm-hide-md" style={{ minWidth: 220 }}><Changes changes={r.changes} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination page={d.page} perPage={d.per_page} total={d.total} noun="actions" onPage={setPage} />
          </>
        )}
      </div>
    </>
  );
}

/** Builds the spreadsheet in the browser. Cells that start with = + - @ get a leading ' so spreadsheet apps never run them as formulas. */
function saveCsv(filename: string, rows: Omit<AuditRow, 'admin_id'>[]) {
  const head = ['When (Windhoek)', 'Who', 'Role', 'Action', 'About', 'Target ID', 'Reason', 'Details'];
  const cell = (v: unknown) => {
    let t = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
    return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const lines = [head, ...rows.map((r) => [
    new Date(r.at).toLocaleString('sv-SE', { timeZone: TZ }), r.admin_name ?? '', r.admin_role ? ROLE_LABEL[r.admin_role] : '',
    actionLabel(r.action), TARGET_LABEL[r.target_type] ?? r.target_type, r.target_id ?? '', r.reason ?? '', r.changes ? JSON.stringify(r.changes) : '',
  ])].map((l) => l.map(cell).join(','));
  const blob = new Blob(['\ufeff' + lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
