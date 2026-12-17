// One passenger (Task A6): her account, trips, the ratings drivers gave her, reports and the block history.
// Block, Unblock and Show phone are hidden for roles that may not use them, but the database decides
// (admin_set_blocked and admin_reveal_passenger_phone in 016_admin_passengers.sql).
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { adminHref, go, useAdmin } from '../AdminLayout.web';
import { passengerDetail, revealPassengerPhone, setPassengerBlocked, type PassengerDetail as Detail } from '../api';
import { dateTime, fullDate, money, timeAgo } from '../format';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { useTableRefresh } from '../hooks/useTableRefresh';
import { t } from '../theme';
import { ConfirmDialog } from '../ui/ConfirmDialog.web';
import { Icon } from '../ui/Icons.web';
import { MaskedValue } from '../ui/MaskedValue.web';
import { Badge, IncidentStatusBadge, RideStatusBadge } from '../ui/StatusBadge.web';
import { EmptyState, ErrorState, Skeleton } from '../ui/States.web';

const UNDER_WAY = ['accepted', 'arrived', 'in_progress'];

export default function PassengerDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { can } = useAdmin();
  const q = useAdminQuery(() => passengerDetail(id!), [id], Boolean(id) && can('people.view'));
  useTableRefresh(`admin-passenger-${id}`, ['profiles', 'rides'], q.retry);
  const [step, setStep] = useState<'block' | 'unblock' | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const back = (
    <a className="adm-back" href={adminHref('/admin/passengers')} onClick={(e) => go(e, '/admin/passengers')}>
      <Icon name="back" size={16} /> All passengers
    </a>
  );
  if (!can('people.view')) {
    return <div className="adm-card"><EmptyState icon="lock" title="Not available for your role">Ask an owner if you need access to Passengers.</EmptyState></div>;
  }
  if (q.error && !q.data) {
    const missing = /not found/i.test(q.error);
    return <>{back}<div className="adm-card">{missing ? <EmptyState icon="passengers" title="Passenger not found">This account does not exist, was deleted, or is not a passenger account.</EmptyState> : <ErrorState message={q.error} onRetry={q.retry} />}</div></>;
  }
  const d = q.data;
  if (!d) {
    return (
      <>{back}
        <div className="adm-card" aria-busy="true" aria-label="Loading passenger">
          <Skeleton width="45%" height={24} /><div style={{ height: 12 }} /><Skeleton width="30%" />
        </div>
      </>
    );
  }

  const first = d.full_name.split(' ')[0];
  const onTrip = d.current_ride && UNDER_WAY.includes(d.current_ride.status);
  const low = (d.rating_count ?? 0) >= 3 && Number(d.rating_avg) < 3.5;

  return (
    <>
      {back}
      {done ? <div className="adm-alert adm-alert-info" role="status">{done}</div> : null}
      {q.error ? <div className="adm-alert adm-alert-error" role="alert">Could not refresh: {q.error}</div> : null}
      <div className="adm-card" style={{ marginBottom: 20 }}>
        <div className="adm-profile">
          <div className="adm-avatar" aria-hidden="true" style={{ width: 56, height: 56, fontSize: 22, flex: 'none' }}>{first.slice(0, 1).toUpperCase()}</div>
          <div style={{ minWidth: 0 }}>
            <h2>{d.full_name}</h2>
            <div className="adm-profile-meta">
              {d.blocked ? <Badge tone="danger">Blocked</Badge> : <Badge tone="success">Active</Badge>}
              <Badge tone="neutral">Passenger</Badge>
              {low ? <Badge tone="warning">Low rating</Badge> : null}
              {d.current_ride ? <Badge tone="info">Ride {d.current_ride.code} now</Badge> : null}
            </div>
            <p className="adm-field-hint" style={{ margin: '8px 0 0' }}>Joined {fullDate(d.created_at)}</p>
          </div>
          {can('users.block') ? (
            <div className="adm-actions">
              {d.blocked
                ? <button className="adm-btn adm-btn-primary" onClick={() => { setDone(null); setStep('unblock'); }}>Unblock</button>
                : <button className="adm-btn adm-btn-secondary" onClick={() => { setDone(null); setStep('block'); }}>Block</button>}
            </div>
          ) : (
            <span className="adm-field-hint" style={{ marginLeft: 'auto' }}>Only the owner and operations can block passengers.</span>
          )}
        </div>
        {d.blocked ? (
          <div className="adm-alert adm-alert-error" style={{ marginTop: 16, marginBottom: 0 }}>
            <b>{first} cannot book rides.</b> The app shows her "Account paused" and asks her to contact support.
            {d.history[0]?.action === 'block' ? <> Blocked by {d.history[0].by} {timeAgo(d.history[0].at)}: {d.history[0].reason}</> : null}
          </div>
        ) : null}
      </div>

      <div className="adm-detail">
        <div className="adm-stack">
          <section className="adm-card" aria-labelledby="pax-account">
            <h3 id="pax-account">Account</h3>
            <dl className="adm-dl">
              <dt>Phone</dt>
              <dd><MaskedValue masked={d.phone_masked} what="phone number" allowed={can('reveal.contact')} reveal={(why) => revealPassengerPhone(d.id, why)} /></dd>
              <dt>Joined</dt><dd>{dateTime(d.created_at)}</dd>
              <dt>Rating from drivers</dt>
              <dd>{d.rating_count ? <span className={low ? 'adm-problem' : undefined}>★ {Number(d.rating_avg).toFixed(1)} from {d.rating_count} {d.rating_count === 1 ? 'rating' : 'ratings'}</span> : 'No ratings yet'}</dd>
              <dt>Trips completed</dt><dd>{d.trips_completed}</dd>
              <dt>Trips she cancelled</dt><dd>{d.trips_cancelled_by_her}</dd>
            </dl>
            {!can('reveal.contact') ? <p className="adm-field-hint" style={{ marginBottom: 0 }}>Phone numbers can be shown by the owner and the safety team. Each time is recorded.</p> : null}
          </section>
          <section className="adm-card" aria-labelledby="pax-trips">
            <h3 id="pax-trips">Trips</h3>
            {d.rides.length ? (
              <div style={{ overflowX: 'auto' }}>
                <table className="adm-dtable">
                  <thead><tr><th scope="col">Booking</th><th scope="col" className="adm-hide-md">Trip</th><th scope="col">Status</th><th scope="col" className="adm-num">Fare</th></tr></thead>
                  <tbody>
                    {d.rides.map((r) => (
                      <tr key={r.id} onClick={() => router.push(`/admin/rides/${r.id}` as never)}>
                        <td>
                          <div className="adm-person"><div style={{ minWidth: 0 }}>
                            <a href={adminHref(`/admin/rides/${r.id}`)} onClick={(e) => { e.stopPropagation(); go(e, `/admin/rides/${r.id}`); }} style={{ color: t.primary }}><b className="adm-mono">{r.code}</b></a>
                            <span>{dateTime(r.created_at)}{r.driver_name ? ` · with ${r.driver_name}` : ''}</span>
                          </div></div>
                        </td>
                        <td className="adm-hide-md">{r.pickup_area} → {r.dropoff_area}</td>
                        <td><RideStatusBadge status={r.status} /></td>
                        <td className="adm-num">{money(r.fare == null ? null : Number(r.fare))}{!r.agreed ? <small className="adm-field-hint"> offered</small> : null}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="adm-field-hint" style={{ margin: 0 }}>She has not booked a ride yet.</p>}
            {d.rides.length === 20 ? <p className="adm-field-hint" style={{ marginBottom: 0 }}>Her last 20 rides. Search the Rides page for older ones.</p> : null}
          </section>
          <section className="adm-card" aria-labelledby="pax-ratings">
            <h3 id="pax-ratings">Ratings from drivers</h3>
            {d.ratings.length ? (
              <ul className="adm-history">
                {d.ratings.map((g, i) => (
                  <li key={i}>
                    <b>{'★'.repeat(g.stars)}<span style={{ color: t.line }}>{'★'.repeat(5 - g.stars)}</span></b>
                    {g.comment ? <> · {g.comment}</> : null}
                    <small>{g.driver_name ?? 'Driver'} · <a href={adminHref(`/admin/rides/${g.ride_id}`)} onClick={(e) => go(e, `/admin/rides/${g.ride_id}`)} style={{ color: t.primary }}>{g.ride_code}</a> · {dateTime(g.at)}</small>
                  </li>
                ))}
              </ul>
            ) : <p className="adm-field-hint" style={{ margin: 0 }}>No driver has rated her yet.</p>}
          </section>
        </div>
        <div className="adm-stack">
          <section className="adm-card" aria-labelledby="pax-history">
            <h3 id="pax-history">Account history</h3>
            <ul className="adm-history">
              {d.history.map((h, i) => (
                <li key={i} className={h.action === 'block' ? 'adm-tl-cancel' : undefined}>
                  <b>{h.action === 'block' ? 'Blocked' : 'Unblocked'}</b> · {h.reason}
                  <small>{h.by} · {dateTime(h.at)}</small>
                </li>
              ))}
              <li><b>Joined</b><small>{dateTime(d.created_at)}</small></li>
            </ul>
            <p className="adm-field-hint" style={{ marginBottom: 0 }}>This history cannot be changed or deleted. Every step is also in the audit log.</p>
          </section>
          {d.incidents ? (
            <section className="adm-card" aria-labelledby="pax-incidents">
              <h3 id="pax-incidents">Reports</h3>
              {d.incidents.length ? (
                <ul className="adm-history">
                  {d.incidents.map((i) => (
                    <li key={i.id}>
                      <a href={adminHref(`/admin/safety/${i.id}`)} onClick={(e) => go(e, `/admin/safety/${i.id}`)} style={{ color: t.primary }}>
                        <b className={i.kind === 'sos' ? 'adm-kind-sos' : undefined}>{i.kind === 'sos' ? 'SOS' : 'Report'}</b>
                      </a>{' '}
                      <IncidentStatusBadge status={i.status} />
                      <small>{i.by_her ? 'Sent by her' : 'About her ride'}{i.ride_code ? ` · ${i.ride_code}` : ''} · {dateTime(i.created_at)}</small>
                    </li>
                  ))}
                </ul>
              ) : <p className="adm-field-hint" style={{ margin: 0 }}>No SOS or problem report from her or on her rides.</p>}
            </section>
          ) : null}
        </div>
      </div>

      <BlockDialog step={step} d={d} onTrip={!!onTrip} onClose={() => setStep(null)} onDone={(msg) => { setDone(msg); q.retry(); }} />
    </>
  );
}

function BlockDialog({ step, d, onTrip, onClose, onDone }: {
  step: 'block' | 'unblock' | null; d: Detail; onTrip: boolean; onClose: () => void; onDone: (msg: string) => void;
}) {
  const first = d.full_name.split(' ')[0];
  if (step === 'unblock') {
    return <ConfirmDialog open onClose={onClose} title={`Unblock ${first}?`} confirmLabel="Unblock"
      message="She can book rides again straight away."
      reason={{ label: 'Why are you unblocking her?', minLength: 10, multiline: true, hint: 'Saved in her account history and the audit log.' }}
      onConfirm={async (why) => { await setPassengerBlocked(d.id, false, why); onDone(`${first} is unblocked and can book again.`); }} />;
  }
  const waiting = d.current_ride && d.current_ride.status === 'requested';
  return <ConfirmDialog open={step === 'block'} onClose={onClose} danger title={`Block ${first}?`} confirmLabel="Block"
    cancelLabel="Keep her active"
    message={onTrip
      ? `${first} has a ride under way (${d.current_ride!.code}). The database will refuse the block until that ride ends or is cancelled on its ride page.`
      : `She will not be able to book rides. The app shows her "Account paused" the next time it opens.${waiting ? ` Her request ${d.current_ride!.code}, still looking for a driver, will be cancelled and she is told our team cancelled it.` : ''} You can unblock her later.`}
    reason={{ label: 'Why are you blocking her?', minLength: 10, multiline: true, hint: 'Only admins see this: it is saved in her account history and the audit log, not sent to her.' }}
    onConfirm={async (why) => {
      const r = await setPassengerBlocked(d.id, true, why);
      onDone(`${first} is blocked.${r.cancelled_requests ? ' Her waiting request was cancelled.' : ''}`);
    }} />;
}
