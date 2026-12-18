// One incident (Task A4): where it happened, the ride and the people on it (phones masked), the case timeline,
// and the actions. Buttons are hidden for roles that may not use them, but the database decides
// (admin_incident_update, admin_incident_add_note and admin_reveal_incident_contact in 014_admin_safety.sql).
import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { LiveMap, type MapPin } from '../../components/LiveMap';
import { useAuth } from '../../lib/auth';
import { EMERGENCY_NUMBER } from '../../lib/config';
import { adminHref, go, useAdmin } from '../AdminLayout.web';
import {
  addIncidentNote, incidentDetail, OUTCOME_LABEL, revealIncidentContact, updateIncident,
  type IncidentContact, type IncidentDetail as Detail, type IncidentOutcome,
} from '../api';
import { dateTime, timeAgo } from '../format';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { useTableRefresh } from '../hooks/useTableRefresh';
import { t } from '../theme';
import { ConfirmDialog } from '../ui/ConfirmDialog.web';
import { Icon } from '../ui/Icons.web';
import { MaskedValue } from '../ui/MaskedValue.web';
import { Badge, IncidentStatusBadge } from '../ui/StatusBadge.web';
import { EmptyState, ErrorState, Skeleton } from '../ui/States.web';

type Step = 'take' | 'assign' | 'note' | 'close' | 'reopen';
const RIDE_STATUS: Record<string, string> = {
  requested: 'Looking for a driver', accepted: 'Driver on the way', arrived: 'Driver arrived', in_progress: 'On the trip',
  completed: 'Completed', cancelled: 'Cancelled',
};
const ROLE_WORD: Record<string, string> = { rider: 'rider', driver: 'driver', admin: 'admin' };

export default function IncidentDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { can } = useAdmin();
  const { session } = useAuth();
  const q = useAdminQuery(() => incidentDetail(id!), [id], Boolean(id) && can('safety.view'));
  useTableRefresh(`admin-incident-${id}`, ['incidents'], q.retry);
  const [step, setStep] = useState<Step | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const back = (
    <a className="adm-back" href={adminHref('/admin/safety')} onClick={(e) => go(e, '/admin/safety')}>
      <Icon name="back" size={16} /> All incidents
    </a>
  );
  if (!can('safety.view')) {
    return <div className="adm-card"><EmptyState icon="lock" title="Not available for your role">Ask an owner if you need access to Safety & Incidents.</EmptyState></div>;
  }
  if (q.error && !q.data) {
    const missing = /not found/i.test(q.error);
    return <>{back}<div className="adm-card">{missing ? <EmptyState icon="safety" title="Incident not found">This incident does not exist or was removed with the account that reported it.</EmptyState> : <ErrorState message={q.error} onRetry={q.retry} />}</div></>;
  }
  const d = q.data;
  if (!d) {
    return (
      <>{back}
        <div className="adm-card" aria-busy="true" aria-label="Loading incident">
          <Skeleton width="45%" height={24} /><div style={{ height: 12 }} /><Skeleton width="30%" />
        </div>
      </>
    );
  }

  const manage = can('safety.manage');
  const mine = d.assigned_to != null && d.assigned_to === session?.user.id;
  const closed = d.status === 'closed';
  const title = `${d.kind === 'sos' ? 'SOS' : 'Report'} from ${d.reporter.name}`;
  const reveal = (who: IncidentContact) => (why: string) => revealIncidentContact(d.id, who, why);
  const others = d.handlers.filter((h) => h.id !== d.assigned_to);

  return (
    <>
      {back}
      {done ? <div className="adm-alert adm-alert-info" role="status">{done}</div> : null}
      {q.error ? <div className="adm-alert adm-alert-error" role="alert">Could not refresh: {q.error}</div> : null}
      <div className="adm-card" style={{ marginBottom: 20 }}>
        <div className="adm-profile">
          <div style={{ minWidth: 0 }}>
            <h2><span className={d.kind === 'sos' ? 'adm-kind-sos' : undefined}>{d.kind === 'sos' ? 'SOS' : 'Report'}</span> from {d.reporter.name}</h2>
            <div className="adm-profile-meta">
              <IncidentStatusBadge status={d.status} />
              <Badge tone="neutral">{d.reporter.role === 'driver' ? 'Reported by the driver' : 'Reported by the rider'}</Badge>
              {d.ride ? <Badge tone="neutral">Booking {d.ride.code}</Badge> : null}
              {d.outcome ? <Badge tone="success">{OUTCOME_LABEL[d.outcome]}</Badge> : null}
            </div>
            <p className="adm-field-hint" style={{ margin: '8px 0 0' }}>
              Reported {timeAgo(d.created_at)} ({dateTime(d.created_at)}) · {d.assigned_name ? `Handled by ${d.assigned_name}` : 'Nobody has taken this on yet'}
            </p>
          </div>
          {manage ? (
            <div className="adm-actions">
              {closed ? (
                <button className="adm-btn adm-btn-secondary" onClick={() => { setDone(null); setStep('reopen'); }}>Reopen</button>
              ) : (
                <>
                  {!mine ? <button className="adm-btn adm-btn-primary" onClick={() => { setDone(null); setStep('take'); }}>Take this on</button> : null}
                  {others.length ? <button className="adm-btn adm-btn-secondary" onClick={() => { setDone(null); setStep('assign'); }}>Assign</button> : null}
                  <button className="adm-btn adm-btn-secondary" onClick={() => { setDone(null); setStep('note'); }}>Add note</button>
                  <button className={`adm-btn ${mine ? 'adm-btn-primary' : 'adm-btn-secondary'}`} onClick={() => { setDone(null); setStep('close'); }}>Close incident</button>
                </>
              )}
            </div>
          ) : (
            <span className="adm-field-hint" style={{ marginLeft: 'auto' }}>Your role can follow incidents but not change them.</span>
          )}
        </div>
        {d.kind === 'sos' && d.status === 'open' ? (
          <div className="adm-alert adm-alert-error" style={{ marginTop: 16, marginBottom: 0 }} role="alert">
            <b>Nobody has taken this SOS on yet.</b>{' '}
            {manage
              ? <>Call her first{can('reveal.contact') ? ' (Show phone, below)' : ''}, then take it on so the team knows it is handled.</>
              : 'Make sure the safety team has seen it.'}
            {' '}If she may be in danger, call the police on {EMERGENCY_NUMBER}.
          </div>
        ) : null}
        {d.description ? <p className="adm-quote">{d.description}</p> : null}
      </div>

      <div className="adm-detail">
        <div className="adm-stack">
          <IncidentMap d={d} />
          <section className="adm-card" aria-labelledby="inc-people">
            <h3 id="inc-people">People</h3>
            <dl className="adm-dl">
              <dt>Reported by</dt>
              <dd>
                {d.reporter.role === 'rider' && can('people.view') ? (
                  <a href={adminHref(`/admin/passengers/${d.reporter.id}`)} onClick={(e) => go(e, `/admin/passengers/${d.reporter.id}`)} style={{ color: t.primary }}>{d.reporter.name}</a>
                ) : d.reporter.role === 'driver' && can('people.view') ? (
                  <a href={adminHref(`/admin/drivers/${d.reporter.id}`)} onClick={(e) => go(e, `/admin/drivers/${d.reporter.id}`)} style={{ color: t.primary }}>{d.reporter.name}</a>
                ) : d.reporter.name} ({ROLE_WORD[d.reporter.role] ?? d.reporter.role})
              </dd>
              <dt>Their phone</dt>
              <dd><MaskedValue masked={d.reporter.phone_masked} what="phone number" allowed={can('reveal.contact')} reveal={reveal('reporter')} /></dd>
              {d.ride ? (
                <>
                  {d.ride.rider.id !== d.reporter.id ? (
                    <>
                      <dt>Rider</dt>
                      <dd>
                        {can('people.view') ? (
                          <a href={adminHref(`/admin/passengers/${d.ride.rider.id}`)} onClick={(e) => go(e, `/admin/passengers/${d.ride!.rider.id}`)} style={{ color: t.primary }}>{d.ride.rider.name}</a>
                        ) : d.ride.rider.name}
                      </dd>
                      <dt>Rider's phone</dt>
                      <dd><MaskedValue masked={d.ride.rider.phone_masked} what="phone number" allowed={can('reveal.contact')} reveal={reveal('rider')} /></dd>
                    </>
                  ) : null}
                  {d.ride.driver ? (
                    <>
                      <dt>Driver</dt>
                      <dd>
                        {can('people.view') ? (
                          <a href={adminHref(`/admin/drivers/${d.ride.driver.id}`)} onClick={(e) => go(e, `/admin/drivers/${d.ride!.driver!.id}`)} style={{ color: t.primary }}>{d.ride.driver.name}</a>
                        ) : d.ride.driver.name}
                      </dd>
                      <dt>Car</dt><dd>{d.ride.driver.car} · <span className="adm-mono">{d.ride.driver.plate}</span></dd>
                      {d.ride.driver.id !== d.reporter.id ? (
                        <>
                          <dt>Driver's phone</dt>
                          <dd><MaskedValue masked={d.ride.driver.phone_masked} what="phone number" allowed={can('reveal.contact')} reveal={reveal('driver')} /></dd>
                        </>
                      ) : null}
                    </>
                  ) : <><dt>Driver</dt><dd>No driver yet</dd></>}
                  <dt>Trusted contact</dt>
                  <dd>
                    {d.ride.trusted_contact_phone_masked ? (
                      <>{d.ride.trusted_contact_name ? `${d.ride.trusted_contact_name} · ` : ''}
                        <MaskedValue masked={d.ride.trusted_contact_phone_masked} what="phone number" allowed={can('reveal.contact')} reveal={reveal('trusted_contact')} /></>
                    ) : <span className="adm-field-hint">None given for this ride</span>}
                  </dd>
                </>
              ) : null}
            </dl>
            {!can('reveal.contact') ? <p className="adm-field-hint" style={{ marginBottom: 0 }}>Phone numbers can be shown by the owner and the safety team.</p> : null}
          </section>
          {d.ride ? (
            <section className="adm-card" aria-labelledby="inc-ride">
              <h3 id="inc-ride">The ride</h3>
              <dl className="adm-dl">
                <dt>Booking</dt>
                <dd className="adm-mono">
                  {can('rides.view') ? (
                    <a href={adminHref(`/admin/rides/${d.ride.id}`)} onClick={(e) => go(e, `/admin/rides/${d.ride!.id}`)} style={{ color: t.primary }}>{d.ride.code}</a>
                  ) : d.ride.code}
                </dd>
                <dt>Ride status</dt><dd>{RIDE_STATUS[d.ride.status] ?? d.ride.status}</dd>
                <dt>Pickup</dt><dd>{d.ride.pickup_text}</dd>
                <dt>Drop-off</dt><dd>{d.ride.dropoff_text}</dd>
                <dt>Passengers</dt><dd>{d.ride.passenger_count}</dd>
                <dt>Booked</dt><dd>{dateTime(d.ride.created_at)}</dd>
                <dt>Driver accepted</dt><dd>{d.ride.accepted_at ? dateTime(d.ride.accepted_at) : '–'}</dd>
                <dt>Trip started</dt><dd>{d.ride.started_at ? dateTime(d.ride.started_at) : '–'}</dd>
                <dt>Trip ended</dt><dd>{d.ride.completed_at ? dateTime(d.ride.completed_at) : '–'}</dd>
              </dl>
            </section>
          ) : (
            <section className="adm-card"><h3>The ride</h3><p className="adm-field-hint" style={{ margin: 0 }}>This was sent outside a ride.</p></section>
          )}
        </div>
        <section className="adm-card" aria-labelledby="inc-timeline">
          <h3 id="inc-timeline">Case timeline</h3>
          <ul className="adm-history">
            {d.timeline.map((n, i) => (
              <li key={i} data-kind={n.kind}>
                <b>{n.kind === 'note' ? 'Note' : n.kind === 'reporter' ? 'Message from the reporter' : n.body.split(':')[0]}</b>
                {n.kind === 'note' || n.kind === 'reporter' ? <> · {n.body}</> : n.body.includes(':') ? <> · {n.body.slice(n.body.indexOf(':') + 1).trim()}</> : null}
                <small>{n.by} · {dateTime(n.at)}</small>
              </li>
            ))}
            <li>
              <b>{d.kind === 'sos' ? 'SOS pressed' : 'Problem reported'}</b>
              <small>{d.reporter.name} · {dateTime(d.created_at)}</small>
            </li>
          </ul>
          <p className="adm-field-hint" style={{ marginBottom: 0 }}>Notes cannot be changed or deleted. Every step is also in the audit log.</p>
        </section>
      </div>

      <StepDialog step={step} d={d} others={others} onClose={() => setStep(null)}
        onDone={(msg) => { setDone(msg); q.retry(); }} />
    </>
  );
}

function IncidentMap({ d }: { d: Detail }) {
  const pins: MapPin[] = useMemo(() => {
    const p: MapPin[] = [];
    if (d.ride?.pickup_lat != null && d.ride.pickup_lng != null) p.push({ id: 'pickup', lat: d.ride.pickup_lat, lng: d.ride.pickup_lng, label: 'Pickup', color: t.info });
    if (d.ride?.dropoff_lat != null && d.ride.dropoff_lng != null) p.push({ id: 'dropoff', lat: d.ride.dropoff_lat, lng: d.ride.dropoff_lng, label: 'Drop-off', color: t.chartCompleted });
    if (d.lat != null && d.lng != null) p.push({ id: 'sos', lat: d.lat, lng: d.lng, label: d.kind === 'sos' ? 'SOS here' : 'Reported here', color: t.danger });
    return p;
  }, [d]);
  return (
    <section className="adm-card" aria-labelledby="inc-map">
      <h3 id="inc-map">Where</h3>
      {pins.length ? <LiveMap pins={pins} height={300} /> : null}
      <p className="adm-field-hint" style={{ marginBottom: 0 }}>
        {d.lat != null && d.lng != null
          ? <>Red is where the {d.kind === 'sos' ? 'SOS was pressed' : 'report was sent'} ({d.lat.toFixed(5)}, {d.lng.toFixed(5)}){d.ride ? ', blue the pickup, green the drop-off' : ''}.{' '}
              <a href={`https://www.openstreetmap.org/?mlat=${d.lat}&mlon=${d.lng}#map=17/${d.lat}/${d.lng}`} target="_blank" rel="noreferrer" style={{ color: t.primary }}>Open in a map</a></>
          : d.kind === 'sos' ? 'Her phone did not send a location with this SOS.' : 'No location was sent with this report.'}
      </p>
    </section>
  );
}

function StepDialog({ step, d, others, onClose, onDone }: {
  step: Step | null; d: Detail; others: { id: string; name: string }[]; onClose: () => void; onDone: (msg: string) => void;
}) {
  const label = d.kind === 'sos' ? 'SOS' : 'report';
  const common = { open: !!step, onClose };
  if (step === 'take') {
    return <ConfirmDialog {...common} title="Take this on?" confirmLabel="Take this on"
      message={`You become the person handling this ${label}. The team sees your name on it.`}
      reason={{ label: 'Note (optional)', minLength: 0, hint: 'For example: calling her now.' }}
      onConfirm={async (note) => { await updateIncident(d.id, 'take', { note }); onDone('You are handling this incident now.'); }} />;
  }
  if (step === 'assign') {
    return <ConfirmDialog {...common} title="Assign to someone?" confirmLabel="Assign"
      message="They will see it in their Assigned to me tab."
      choice={{ label: 'Person', options: others.map((h) => ({ value: h.id, label: h.name })) }}
      reason={{ label: 'Note (optional)', minLength: 0 }}
      onConfirm={async (note, who) => {
        await updateIncident(d.id, 'assign', { note, assignee: who });
        onDone(`Assigned to ${others.find((h) => h.id === who)?.name ?? 'them'}.`);
      }} />;
  }
  if (step === 'note') {
    return <ConfirmDialog {...common} title="Add a note" confirmLabel="Add note"
      message="Write what happened or what you did. Notes cannot be changed or deleted later."
      reason={{ label: 'Note', minLength: 3, multiline: true }}
      onConfirm={async (note) => { await addIncidentNote(d.id, note); onDone('Note added to the timeline.'); }} />;
  }
  if (step === 'close') {
    return <ConfirmDialog {...common} title="Close this incident?" confirmLabel="Close incident"
      message="Choose how it ended and say what was done. You can reopen it later with a reason."
      choice={{ label: 'Outcome', options: (Object.keys(OUTCOME_LABEL) as IncidentOutcome[]).map((k) => ({ value: k, label: OUTCOME_LABEL[k] })) }}
      reason={{ label: 'What was done', minLength: 10, multiline: true }}
      onConfirm={async (note, outcome) => {
        await updateIncident(d.id, 'close', { note, outcome: outcome as IncidentOutcome });
        onDone(`Closed: ${OUTCOME_LABEL[outcome as IncidentOutcome]}.`);
      }} />;
  }
  return <ConfirmDialog {...common} title="Reopen this incident?" confirmLabel="Reopen"
    message="It goes back to the open list, with the same person handling it."
    reason={{ label: 'Why reopen it', minLength: 10 }}
    onConfirm={async (note) => { await updateIncident(d.id, 'reopen', { note }); onDone('Reopened.'); }} />;
}
