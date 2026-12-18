// Notifications (Task A11), from 021_admin_notifications.sql. Owner and Operations.
// Write a short message, pick a fixed group, see who it reaches, confirm with a reason. The database checks the role,
// the text (lengths, plain text, no links), the reason, the hourly limit, and that the group has not changed since the
// preview. Every message is saved for the Messages card in the app and pushed to phones that have notifications on.
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { DEMO } from '../../lib/supabase';
import { useAdmin } from '../AdminLayout.web';
import { notifyHistory, notifyPreview, notifySend, type NotifyGroup } from '../api';
import { dateTime, num, timeAgo } from '../format';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { ROLE_LABEL } from '../permissions';
import { ConfirmDialog } from '../ui/ConfirmDialog.web';
import { Pagination, Tabs } from '../ui/ListControls.web';
import { EmptyState, ErrorState, PageHeader, Skeleton } from '../ui/States.web';

const GROUPS: { key: NotifyGroup; label: string; hint: string }[] = [
  { key: 'riders', label: 'All riders', hint: 'Every rider account that is not blocked.' },
  { key: 'drivers', label: 'All drivers', hint: 'Every driver account that is not blocked, whatever its status.' },
  { key: 'drivers_approved', label: 'Approved drivers', hint: 'Drivers who can take rides now.' },
  { key: 'drivers_pending', label: 'Drivers waiting for review', hint: 'Applicants whose documents are not checked yet.' },
  { key: 'drivers_expiring', label: 'Drivers with papers expiring', hint: 'A document expired or expiring in the next 30 days (suspended drivers left out).' },
];
export const GROUP_LABEL: Record<NotifyGroup, string> = Object.fromEntries(GROUPS.map((g) => [g.key, g.label])) as Record<NotifyGroup, string>;
// Same rule as notify_text_problem() in the database, so the page can warn early. The database has the final say.
const LINK = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|na|co|io|me|ly|app|link|info|biz|xyz|za|page|site|online|gl|gd|to)\b)/i;

export default function Notifications() {
  const { can } = useAdmin();
  const allowed = can('notifications.send');
  const params = useLocalSearchParams<{ view?: string; page?: string }>();
  const view = params.view === 'sent' ? 'sent' : 'new';
  if (!allowed) {
    return <div className="adm-card"><EmptyState icon="lock" title="Not available for your role">Ask an owner if you need to send messages to riders or drivers.</EmptyState></div>;
  }
  return (
    <>
      <PageHeader title="Notifications"
        subtitle={`Send a short message to a group of riders or drivers. It appears in their app, and on their phone if notifications are on.${DEMO ? ' Sample data (not live).' : ''}`} />
      <Tabs label="Notifications view" value={view} onChange={(k) => router.setParams({ view: k === 'new' ? undefined : k, page: undefined } as never)}
        tabs={[{ key: 'new', label: 'New message' }, { key: 'sent', label: 'Sent' }]} />
      {view === 'new' ? <Compose /> : <Sent />}
    </>
  );
}

function Compose() {
  const [group, setGroup] = useState<NotifyGroup>('drivers_approved');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [touched, setTouched] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const preview = useAdminQuery(() => notifyPreview(group), [group]);
  const p = preview.data;
  const t = title.trim();
  const b = body.trim();
  const errs = {
    title: t.length < 3 ? 'Write a title of at least 3 characters' : t.length > 60 ? 'Keep the title under 60 characters' : LINK.test(t) ? 'Web links are not allowed' : null,
    body: b.length < 10 ? 'Write a message of at least 10 characters' : b.length > 240 ? 'Keep the message under 240 characters' : LINK.test(b) ? 'Web links are not allowed' : null,
  };
  const limitReached = (p?.sent_last_hour ?? 0) >= 5;
  const canSend = !!p && p.people > 0 && !errs.title && !errs.body && !limitReached;
  const info = GROUPS.find((g) => g.key === group)!;

  return (
    <>
      {done ? <div className="adm-alert adm-alert-info" role="status">{done}</div> : null}
      <div className="adm-alert adm-alert-info" role="note">
        Plain text only, without web links, so nobody can use the dashboard to send riders a fake link. You can send up to 5 messages an hour.
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 380px), 1fr))', gap: 16, alignItems: 'start' }}>
        <div className="adm-card">
          <div className="adm-cardhead"><h3>Write the message</h3></div>
          <div className="adm-field">
            <label htmlFor="n-group">Send to</label>
            <select id="n-group" className="adm-input" value={group} onChange={(e) => { setGroup(e.target.value as NotifyGroup); setDone(null); }}>
              {GROUPS.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
            </select>
            <span className="adm-field-hint">{info.hint}</span>
          </div>
          <div className="adm-reach" aria-live="polite">
            {preview.error && !p ? (
              <ErrorState message={preview.error} onRetry={preview.retry} />
            ) : !p ? (
              <Skeleton height={18} />
            ) : (
              <>
                <b>Reaches {num(p.people)} {p.people === 1 ? 'person' : 'people'}</b>
                <span className="adm-field-hint">
                  {p.people === 0 ? 'Nobody is in this group right now.'
                    : `${num(p.phones)} with phone notifications on. Everyone sees it in the app's Messages card.`}
                </span>
              </>
            )}
          </div>
          <div className="adm-field">
            <label htmlFor="n-title">Title</label>
            <input id="n-title" className="adm-input" value={title} maxLength={80} aria-invalid={touched && !!errs.title}
              onChange={(e) => { setTitle(e.target.value); setDone(null); }} placeholder="For example: Renew your permit" />
            <span className={touched && errs.title ? 'adm-field-error' : 'adm-field-hint'}>{touched && errs.title ? errs.title : `${t.length}/60`}</span>
          </div>
          <div className="adm-field">
            <label htmlFor="n-body">Message</label>
            <textarea id="n-body" className="adm-input adm-textarea" rows={4} value={body} maxLength={300} aria-invalid={touched && !!errs.body}
              onChange={(e) => { setBody(e.target.value); setDone(null); }} placeholder="Short and clear. Say what to do and by when." />
            <span className={touched && errs.body ? 'adm-field-error' : 'adm-field-hint'}>{touched && errs.body ? errs.body : `${b.length}/240`}</span>
          </div>
          {limitReached ? <div className="adm-alert adm-alert-warning" role="note">You sent 5 messages in the last hour. Try again later.</div> : null}
          <div className="adm-dialog-actions">
            <button className="adm-btn adm-btn-primary" disabled={!p || p.people === 0 || limitReached}
              onClick={() => { setTouched(true); if (canSend) setConfirm(true); }}>Review and send</button>
          </div>
        </div>
        <div className="adm-card">
          <div className="adm-cardhead"><h3>What they will see</h3></div>
          <p className="adm-cardsub">On the phone's lock screen, and in the app's Messages card.</p>
          <div className="adm-phone" aria-label="Preview of the notification">
            <div className="adm-phone-note">
              <span className="adm-phone-app">UBER4HER · now</span>
              <b>{t || 'Title'}</b>
              <span>{b || 'Your message appears here.'}</span>
            </div>
          </div>
        </div>
      </div>

      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} title={`Send to ${p ? num(p.people) : ''} ${p?.people === 1 ? 'person' : 'people'}?`}
        confirmLabel="Send message"
        message={`${info.label}. This cannot be taken back: it appears in their app at once${p?.phones ? `, and on ${num(p.phones)} ${p.phones === 1 ? 'phone' : 'phones'}` : ''}.`}
        details={<div className="adm-quote"><b>{t}</b><div>{b}</div></div>}
        reason={{ label: 'Why are you sending it?', minLength: 10, multiline: true, hint: '10 to 300 characters, kept in the audit log. Not shown to riders or drivers.' }}
        onConfirm={async (why) => {
          if (!p) return;
          if (why.length > 300) throw new Error('Keep the reason under 300 characters.');
          const r = await notifySend(group, t, b, why, p.people);
          setDone(`Sent to ${num(r.people)} ${r.people === 1 ? 'person' : 'people'} (${num(r.phones)} by phone notification).`);
          setTitle(''); setBody(''); setTouched(false);
          preview.retry();
        }} />
    </>
  );
}

function Sent() {
  const params = useLocalSearchParams<{ page?: string }>();
  const page = Math.max(1, Number(params.page) || 1);
  const h = useAdminQuery(() => notifyHistory(page), [page]);
  const d = h.data;
  return (
    <div className="adm-card" style={{ padding: 16 }}>
      {h.error && !d ? (
        <ErrorState message={h.error} onRetry={h.retry} />
      ) : !d ? (
        <div aria-busy="true" aria-label="Loading sent messages">{[0, 1, 2].map((i) => <div key={i} style={{ padding: '14px 0' }}><Skeleton height={20} /></div>)}</div>
      ) : d.rows.length === 0 ? (
        <EmptyState icon="notifications" title="No messages sent yet">Messages you and other admins send will be listed here.</EmptyState>
      ) : (
        <>
          {h.error ? <div className="adm-alert adm-alert-error" role="alert">Could not refresh: {h.error}</div> : null}
          <div style={{ overflowX: 'auto' }}>
            <table className="adm-dtable">
              <thead>
                <tr>
                  <th scope="col">Sent</th>
                  <th scope="col">To</th>
                  <th scope="col">Message</th>
                  <th scope="col" className="adm-num">Reached</th>
                  <th scope="col" className="adm-num">Read</th>
                </tr>
              </thead>
              <tbody>
                {d.rows.map((r) => (
                  <tr key={r.id} style={{ cursor: 'default', verticalAlign: 'top' }}>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <span title={dateTime(r.created_at)}>{timeAgo(r.created_at)}</span>
                      <div className="adm-field-hint">{r.sent_by_name ?? 'Unknown'}{r.sent_by_role ? ` · ${ROLE_LABEL[r.sent_by_role]}` : ''}</div>
                    </td>
                    <td style={{ minWidth: 140 }}>{GROUP_LABEL[r.audience] ?? r.audience}</td>
                    <td style={{ minWidth: 260 }}>
                      <b>{r.title}</b>
                      <div style={{ whiteSpace: 'pre-wrap' }}>{r.body}</div>
                      <div className="adm-field-hint">Why: {r.reason}</div>
                    </td>
                    <td className="adm-num">
                      {num(r.people)}
                      <div className="adm-field-hint">{num(r.phones)} by phone</div>
                    </td>
                    <td className="adm-num">{num(r.read)}<div className="adm-field-hint">{r.people ? `${Math.round((r.read / r.people) * 100)}%` : ''}</div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={d.page} perPage={d.per_page} total={d.total} noun="messages"
            onPage={(pg) => router.setParams({ page: pg > 1 ? String(pg) : undefined } as never)} />
        </>
      )}
    </div>
  );
}
