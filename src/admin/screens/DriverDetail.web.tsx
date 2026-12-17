// One driver (Task A3): documents, approval checks, masked ID and phone, review history, and the status actions.
// Buttons are hidden for roles that may not use them, but the database decides (admin_set_driver_status).
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { adminHref, go, useAdmin } from '../AdminLayout.web';
import { driverDetail, revealDriver, setDriverStatus, type DriverStatus } from '../api';
import { dateTime, fullDate, num } from '../format';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { ConfirmDialog } from '../ui/ConfirmDialog.web';
import { Icon } from '../ui/Icons.web';
import { MaskedValue } from '../ui/MaskedValue.web';
import { Selfie } from '../ui/Selfie.web';
import { Badge, DriverStatusBadge } from '../ui/StatusBadge.web';
import { EmptyState, ErrorState, Skeleton } from '../ui/States.web';

type Action = { to: DriverStatus; label: string; title: string; message: string; danger?: boolean };

const STATUS_WORD: Record<string, string> = { pending: 'Sent back to review', approved: 'Approved', suspended: 'Suspended' };

export default function DriverDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { can } = useAdmin();
  const q = useAdminQuery(() => driverDetail(id!), [id], Boolean(id) && can('people.view'));
  const [action, setAction] = useState<Action | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const back = (
    <a className="adm-back" href={adminHref('/admin/drivers')} onClick={(e) => go(e, '/admin/drivers')}>
      <Icon name="back" size={16} /> All drivers
    </a>
  );
  if (!can('people.view')) {
    return <div className="adm-card"><EmptyState icon="lock" title="Not available for your role">Ask an owner if you need access to Drivers.</EmptyState></div>;
  }
  if (q.error && !q.data) {
    const missing = /not found/i.test(q.error);
    return <>{back}<div className="adm-card">{missing ? <EmptyState icon="drivers" title="Driver not found">This driver does not exist or was deleted.</EmptyState> : <ErrorState message={q.error} onRetry={q.retry} />}</div></>;
  }
  const d = q.data;
  if (!d) {
    return (
      <>{back}
        <div className="adm-card" aria-busy="true" aria-label="Loading driver">
          <div className="adm-profile"><Skeleton width={96} height={96} style={{ borderRadius: '50%' }} /><div style={{ flex: 1 }}><Skeleton width="40%" height={24} /><div style={{ height: 10 }} /><Skeleton width="25%" /></div></div>
        </div>
      </>
    );
  }

  const canApprove = can('drivers.review');
  const canSuspend = can('drivers.suspend');
  const actions: Action[] = [];
  if (d.status !== 'approved' && canApprove)
    actions.push({ to: 'approved', label: 'Approve', title: `Approve ${d.full_name}?`, message: `She can go online and take rides once approved. Say what you checked (for example: met in person, ID and permit match the selfie).` });
  if (d.status === 'approved' && canApprove)
    actions.push({ to: 'pending', label: 'Send back to review', title: `Send ${d.full_name} back to review?`, message: 'She goes offline and cannot take rides until she is approved again.' });
  if (d.status !== 'suspended' && canSuspend)
    actions.push({ to: 'suspended', label: 'Suspend', danger: true, title: `Suspend ${d.full_name}?`, message: 'She goes offline at once and cannot take rides until an admin approves her again.' });
  if (d.status === 'suspended' && canApprove && !actions.some((a) => a.to === 'pending'))
    actions.push({ to: 'pending', label: 'Send back to review', title: `Move ${d.full_name} to review?`, message: 'She stays unable to take rides until she is approved.' });

  const blockedApprove = d.problems.length > 0;

  return (
    <>
      {back}
      {done ? <div className="adm-alert adm-alert-info" role="status">{done}</div> : null}
      {q.error ? <div className="adm-alert adm-alert-error" role="alert">Could not refresh: {q.error}</div> : null}
      <div className="adm-card" style={{ marginBottom: 20 }}>
        <div className="adm-profile">
          <Selfie path={d.selfie_path} name={d.full_name} size={96} />
          <div style={{ minWidth: 0 }}>
            <h2>{d.full_name}</h2>
            <div className="adm-profile-meta">
              <DriverStatusBadge status={d.status} />
              {d.is_online ? <Badge tone="info">Online now</Badge> : null}
              {d.blocked ? <Badge tone="danger">Account blocked</Badge> : null}
              <Badge tone="neutral">{d.car_colour} {d.car_make} · {d.plate}</Badge>
            </div>
          </div>
          {actions.length ? (
            <div className="adm-actions">
              {actions.map((a) => {
                const disabled = a.to === 'approved' && blockedApprove;
                return (
                  <button key={a.to} className={`adm-btn ${a.danger ? 'adm-btn-danger' : a.to === 'approved' ? 'adm-btn-primary' : 'adm-btn-secondary'}`}
                    disabled={disabled} title={disabled ? 'Fix the problems listed under Approval checks first' : undefined}
                    onClick={() => { setDone(null); setAction(a); }}>
                    {a.label}
                  </button>
                );
              })}
            </div>
          ) : (
            <span className="adm-field-hint" style={{ marginLeft: 'auto' }}>Your role can view drivers but not change them.</span>
          )}
        </div>
        {d.status !== 'approved' && canApprove ? (
          blockedApprove ? (
            <div className="adm-alert adm-alert-warning" style={{ marginTop: 16, marginBottom: 0 }}>
              <b>Cannot be approved yet:</b> {d.problems.join('; ')}.
            </div>
          ) : (
            <div className="adm-alert adm-alert-info" style={{ marginTop: 16, marginBottom: 0 }}>Every approval check passes. Meet her before approving: the original ID card (number and face match the selfie), driver's licence, permit, PrDP, roadworthy, insurance and police clearance. Call one reference.</div>
          )
        ) : null}
      </div>

      <div className="adm-detail">
        <div className="adm-stack">
          <section className="adm-card" aria-labelledby="drv-details">
            <h3 id="drv-details">Details</h3>
            <dl className="adm-dl">
              <dt>ID number</dt>
              <dd><MaskedValue masked={d.id_number_masked} what="ID number" allowed={can('reveal.driver_docs')} reveal={(why) => revealDriver(d.id, 'id_number', why)} /></dd>
              <dt>Age</dt><dd>{d.age != null ? `${d.age} (from her ID number)` : '–'}</dd>
              <dt>Phone</dt>
              <dd><MaskedValue masked={d.phone_masked} what="phone number" allowed={can('reveal.contact')} reveal={(why) => revealDriver(d.id, 'phone', why)} /></dd>
              <dt>Permit number</dt><dd className="adm-mono">{d.permit_number}</dd>
              <dt>Trips completed</dt><dd>{num(d.trips_completed)}</dd>
              <dt>Rating</dt><dd>{d.rating_avg != null && d.rating_count ? `${Number(d.rating_avg).toFixed(1)} from ${num(d.rating_count)} ratings` : 'No ratings yet'}</dd>
              <dt>Applied</dt><dd>{fullDate(d.applied_at)}</dd>
              <dt>Approved</dt><dd>{d.approved_at ? fullDate(d.approved_at) : '–'}</dd>
              <dt>Selfie taken</dt><dd>{d.selfie_at ? fullDate(d.selfie_at) : 'No selfie yet'}</dd>
            </dl>
          </section>
          <section className="adm-card" aria-labelledby="drv-history">
            <h3 id="drv-history">Review history</h3>
            {d.reviews.length === 0 ? <p className="adm-field-hint">No status changes yet.</p> : (
              <ul className="adm-history">
                {d.reviews.map((r, i) => (
                  <li key={i}>
                    <b>{r.status === 'pending' && r.by === 'The driver' ? (i === d.reviews.length - 1 ? 'Applied' : 'Back to review after she changed a document') : STATUS_WORD[r.status] ?? r.status}</b>
                    {r.note ? <> · {r.note}</> : null}
                    <small>{r.by} · {dateTime(r.at)}</small>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
        <section className="adm-card" aria-labelledby="drv-docs">
          <h3 id="drv-docs">Documents</h3>
          <ul className="adm-docs">
            {d.documents.map((doc) => (
              <li key={doc.key}>
                <span>{doc.label}<br /><small className="adm-field-hint">{doc.kind === 'issued' ? 'Issued' : 'Valid until'} {fullDate(doc.date)}</small></span>
                {doc.ok ? <Badge tone="success">{doc.kind === 'issued' ? 'Recent' : 'Valid'}</Badge> : <Badge tone="danger">{doc.date ? (doc.kind === 'issued' ? 'Too old' : 'Expired') : 'Missing'}</Badge>}
              </li>
            ))}
          </ul>
          <p className="adm-field-hint" style={{ marginBottom: 0 }}>The police clearance must be less than 6 months old. Dates are as the driver entered them; check the papers in person.</p>
        </section>
      </div>

      <ConfirmDialog open={!!action} title={action?.title ?? ''} message={action?.message ?? ''} confirmLabel={action?.label ?? ''}
        danger={action?.danger} reason={{ label: 'Reason (saved in her review history and the audit log)', minLength: 10 }}
        onConfirm={async (why) => {
          await setDriverStatus(d.id, action!.to, why);
          setDone(`${d.full_name}: ${STATUS_WORD[action!.to].toLowerCase()}. The change is in her review history.`);
          q.retry();
        }}
        onClose={() => setAction(null)} />
    </>
  );
}
