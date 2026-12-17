// One ride (Task A5): the trip on a map, the people (phones masked), fares, the offers and fare changes,
// the timeline, ratings and incidents. Cancel and Show phone are hidden for roles that may not use them,
// but the database decides (admin_cancel_ride and admin_reveal_ride_contact in 015_admin_rides.sql).
import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { LiveMap, type MapPin } from '../../components/LiveMap';
import { adminHref, go, useAdmin } from '../AdminLayout.web';
import { cancelRide, PAYMENT_LABEL, rideDetail, revealRideContact, type RideContact, type RideDetail as Detail } from '../api';
import { dateTime, money, timeAgo } from '../format';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { useTableRefresh } from '../hooks/useTableRefresh';
import { t } from '../theme';
import { ConfirmDialog } from '../ui/ConfirmDialog.web';
import { Icon } from '../ui/Icons.web';
import { MaskedValue } from '../ui/MaskedValue.web';
import { Badge, IncidentStatusBadge, RideStatusBadge } from '../ui/StatusBadge.web';
import { EmptyState, ErrorState, Skeleton } from '../ui/States.web';

const PASSENGER_WORD: Record<string, [string, string]> = {
  woman: ['woman', 'women'], girl: ['girl', 'girls'], man: ['man', 'men'], boy: ['boy', 'boys'],
};
const ACTION_LABEL: Record<string, string> = {
  requested: 'Booked', offer_changed: 'Rider changed her offer', driver_accepted: 'Driver accepted the price',
  driver_countered: 'Driver made a counter-offer', driver_passed: 'Driver passed', driver_withdrew: 'Driver withdrew her offer',
  rider_declined: 'Rider declined an offer', rider_accepted: 'Rider chose a driver', fare_agreed: 'Fare agreed',
  fare_change_proposed: 'Fare change asked', fare_change_accepted: 'Fare change accepted', fare_change_rejected: 'Fare change refused',
  cancelled: 'Cancelled',
};
const ROLE_WORD: Record<string, string> = { rider: 'Rider', driver: 'Driver', admin: 'Admin', system: 'App' };
const OFFER_WORD: Record<string, string> = { pending: 'Waiting', chosen: 'Chosen', declined: 'Declined', withdrawn: 'Withdrawn' };
const FINISHED = ['completed', 'cancelled'];

export default function RideDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { can } = useAdmin();
  const q = useAdminQuery(() => rideDetail(id!), [id], Boolean(id) && can('rides.view'));
  useTableRefresh(`admin-ride-${id}`, ['rides'], q.retry);
  const [cancelling, setCancelling] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const back = (
    <a className="adm-back" href={adminHref('/admin/rides')} onClick={(e) => go(e, '/admin/rides')}>
      <Icon name="back" size={16} /> All rides
    </a>
  );
  if (!can('rides.view')) {
    return <div className="adm-card"><EmptyState icon="lock" title="Not available for your role">Ask an owner if you need access to Rides.</EmptyState></div>;
  }
  if (q.error && !q.data) {
    const missing = /not found/i.test(q.error);
    return <>{back}<div className="adm-card">{missing ? <EmptyState icon="rides" title="Ride not found">This ride does not exist or was removed with the rider's account.</EmptyState> : <ErrorState message={q.error} onRetry={q.retry} />}</div></>;
  }
  const d = q.data;
  if (!d) {
    return (
      <>{back}
        <div className="adm-card" aria-busy="true" aria-label="Loading ride">
          <Skeleton width="45%" height={24} /><div style={{ height: 12 }} /><Skeleton width="30%" />
        </div>
      </>
    );
  }

  const finished = FINISHED.includes(d.status);
  const reveal = (who: RideContact) => (why: string) => revealRideContact(d.id, who, why);
  const canReveal = can('reveal.contact');
  const passengers = Object.entries(d.passengers ?? {}).map(([k, n]) => `${n} ${(PASSENGER_WORD[k] ?? [k, k])[n === 1 ? 0 : 1]}`).join(', ');

  return (
    <>
      {back}
      {done ? <div className="adm-alert adm-alert-info" role="status">{done}</div> : null}
      {q.error ? <div className="adm-alert adm-alert-error" role="alert">Could not refresh: {q.error}</div> : null}
      <div className="adm-card" style={{ marginBottom: 20 }}>
        <div className="adm-profile">
          <div style={{ minWidth: 0 }}>
            <h2>Booking <span className="adm-mono" style={{ fontSize: 'inherit' }}>{d.code}</span></h2>
            <div className="adm-profile-meta">
              <RideStatusBadge status={d.status} scheduled={d.tab === 'scheduled'} />
              <Badge tone="neutral">{PAYMENT_LABEL[d.payment_method] ?? d.payment_method}</Badge>
              {d.status === 'completed' ? (d.paid ? <Badge tone="success">Paid</Badge> : <Badge tone="warning">Payment not confirmed</Badge>) : null}
              {d.incidents?.length ? <Badge tone="danger">{d.incidents.length === 1 ? '1 incident' : `${d.incidents.length} incidents`}</Badge> : null}
            </div>
            <p className="adm-field-hint" style={{ margin: '8px 0 0' }}>
              {d.pickup_area ?? 'Pickup'} → {d.dropoff_area ?? 'Drop-off'} · Booked {timeAgo(d.created_at)} ({dateTime(d.created_at)})
              {d.scheduled_at ? ` · For ${dateTime(d.scheduled_at)}` : ''}
            </p>
          </div>
          {can('rides.cancel') && !finished ? (
            <div className="adm-actions">
              <button className="adm-btn adm-btn-secondary" onClick={() => { setDone(null); setCancelling(true); }}>Cancel ride</button>
            </div>
          ) : null}
        </div>
        {d.status === 'cancelled' ? (
          <p className="adm-quote">
            Cancelled by the {d.cancelled_by ?? 'app'}{d.cancel_reason ? `: ${d.cancel_reason}` : '.'}
          </p>
        ) : null}
      </div>

      <div className="adm-detail">
        <div className="adm-stack">
          <RideMap d={d} />
          <section className="adm-card" aria-labelledby="ride-people">
            <h3 id="ride-people">People</h3>
            <dl className="adm-dl">
              <dt>Rider</dt>
              <dd>
                {can('people.view') ? (
                  <a href={adminHref(`/admin/passengers/${d.rider.id}`)} onClick={(e) => go(e, `/admin/passengers/${d.rider.id}`)} style={{ color: t.primary }}>{d.rider.name}</a>
                ) : d.rider.name}
                {d.rider.rating_count ? <span className="adm-field-hint">★ {Number(d.rider.rating_avg).toFixed(1)} ({d.rider.rating_count})</span> : null}</dd>
              <dt>Rider's phone</dt>
              <dd><MaskedValue masked={d.rider.phone_masked} what="phone number" allowed={canReveal} reveal={reveal('rider')} /></dd>
              {d.driver ? (
                <>
                  <dt>Driver</dt>
                  <dd>
                    {can('people.view') ? (
                      <a href={adminHref(`/admin/drivers/${d.driver.id}`)} onClick={(e) => go(e, `/admin/drivers/${d.driver!.id}`)} style={{ color: t.primary }}>{d.driver.name}</a>
                    ) : d.driver.name}
                    {d.driver.rating_count ? <span className="adm-field-hint">★ {Number(d.driver.rating_avg).toFixed(1)} ({d.driver.rating_count})</span> : null}
                  </dd>
                  <dt>Car</dt><dd>{d.driver.car || '–'} · <span className="adm-mono">{d.driver.plate ?? '–'}</span></dd>
                  <dt>Driver's phone</dt>
                  <dd><MaskedValue masked={d.driver.phone_masked} what="phone number" allowed={canReveal} reveal={reveal('driver')} /></dd>
                </>
              ) : <><dt>Driver</dt><dd>{d.status === 'cancelled' ? 'None' : 'No driver yet'}</dd></>}
              <dt>Trusted contact</dt>
              <dd>
                {d.trusted_contact_phone_masked ? (
                  <>{d.trusted_contact_name ? `${d.trusted_contact_name} · ` : ''}
                    <MaskedValue masked={d.trusted_contact_phone_masked} what="phone number" allowed={canReveal} reveal={reveal('trusted_contact')} /></>
                ) : <span className="adm-field-hint">None given for this ride</span>}
              </dd>
              <dt>Passengers</dt><dd>{passengers || '–'}</dd>
              {d.notes ? <><dt>Rider's note</dt><dd>{d.notes}</dd></> : null}
            </dl>
            {!canReveal ? <p className="adm-field-hint" style={{ marginBottom: 0 }}>Phone numbers can be shown by the owner and the safety team. Each time is recorded.</p> : null}
          </section>
          <section className="adm-card" aria-labelledby="ride-trip">
            <h3 id="ride-trip">The trip</h3>
            <dl className="adm-dl">
              <dt>Pickup</dt><dd>{d.pickup_text}</dd>
              <dt>Drop-off</dt><dd>{d.dropoff_text}</dd>
              <dt>Distance</dt><dd>{d.fares.distance_km != null ? `${Number(d.fares.distance_km).toFixed(1)} km, about ${Math.round(Number(d.fares.duration_min))} min` : '–'}</dd>
              <dt>Booked</dt><dd>{dateTime(d.created_at)}</dd>
              {d.scheduled_at ? <><dt>Booked for</dt><dd>{dateTime(d.scheduled_at)}</dd></> : null}
              <dt>Driver accepted</dt><dd>{d.accepted_at ? dateTime(d.accepted_at) : '–'}</dd>
              <dt>Trip started</dt><dd>{d.started_at ? dateTime(d.started_at) : '–'}</dd>
              <dt>Trip ended</dt><dd>{d.completed_at ? dateTime(d.completed_at) : '–'}</dd>
            </dl>
          </section>
          <FareSection d={d} showMoney={can('finance.view')} />
          {d.offers.length || d.fare_changes.length ? (
            <section className="adm-card" aria-labelledby="ride-offers">
              <h3 id="ride-offers">Offers and fare changes</h3>
              {d.offers.length ? (
                <table className="adm-table" style={{ marginBottom: d.fare_changes.length ? 16 : 0 }}>
                  <thead><tr><th scope="col">Driver</th><th scope="col">Offer</th><th scope="col">Result</th><th scope="col">When</th></tr></thead>
                  <tbody>
                    {d.offers.map((o, i) => (
                      <tr key={i}><td>{o.driver_name ?? 'Driver'}</td><td>{money(Number(o.amount))}</td><td>{OFFER_WORD[o.status] ?? o.status}</td><td>{dateTime(o.at)}</td></tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
              {d.fare_changes.length ? (
                <ul className="adm-history">
                  {d.fare_changes.map((c, i) => (
                    <li key={i}>
                      <b>{ROLE_WORD[c.by]} asked for {money(Number(c.amount))}</b> · {c.status}{c.reason ? ` · ${c.reason}` : ''}
                      <small>{dateTime(c.at)}{c.responded_at ? `, answered ${dateTime(c.responded_at)}` : ''}</small>
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          ) : null}
        </div>
        <div className="adm-stack">
          <Timeline d={d} />
          {d.incidents ? (
            <section className="adm-card" aria-labelledby="ride-incidents">
              <h3 id="ride-incidents">Incidents</h3>
              {d.incidents.length ? (
                <ul className="adm-history">
                  {d.incidents.map((i) => (
                    <li key={i.id}>
                      <a href={adminHref(`/admin/safety/${i.id}`)} onClick={(e) => go(e, `/admin/safety/${i.id}`)} style={{ color: t.primary }}>
                        <b className={i.kind === 'sos' ? 'adm-kind-sos' : undefined}>{i.kind === 'sos' ? 'SOS' : 'Problem report'}</b>
                      </a>{' '}
                      <IncidentStatusBadge status={i.status} />
                      <small>{dateTime(i.created_at)}</small>
                    </li>
                  ))}
                </ul>
              ) : <p className="adm-field-hint" style={{ margin: 0 }}>No SOS or problem report on this ride.</p>}
            </section>
          ) : null}
          {d.ratings.length ? (
            <section className="adm-card" aria-labelledby="ride-ratings">
              <h3 id="ride-ratings">Ratings</h3>
              <ul className="adm-history">
                {d.ratings.map((g, i) => (
                  <li key={i}>
                    <b>{g.from === 'rider' ? 'Rider rated the driver' : 'Driver rated the rider'}: {'★'.repeat(g.stars)}<span style={{ color: t.line }}>{'★'.repeat(5 - g.stars)}</span></b>
                    {g.comment ? <> · {g.comment}</> : null}
                    <small>{dateTime(g.at)}</small>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </div>

      <ConfirmDialog open={cancelling} onClose={() => setCancelling(false)} danger
        title={`Cancel booking ${d.code}?`} confirmLabel="Cancel ride" cancelLabel="Keep the ride"
        message={d.status === 'in_progress'
          ? 'This trip has started. Only cancel it if the trip is really over or cannot go on. The rider and driver get a notification that our team cancelled it. This cannot be undone.'
          : 'The rider and driver get a notification that our team cancelled it. This cannot be undone.'}
        reason={{ label: 'Why are you cancelling it?', minLength: 10, multiline: true, hint: 'Only admins see this: it is saved with the ride and in the audit log, not sent to their phones.' }}
        onConfirm={async (why) => { await cancelRide(d.id, why); setDone(d.driver ? 'Ride cancelled. The rider and driver have been notified.' : 'Ride cancelled. The rider has been notified.'); q.retry(); }} />
    </>
  );
}

function RideMap({ d }: { d: Detail }) {
  const pins: MapPin[] = useMemo(() => {
    const p: MapPin[] = [];
    if (d.pickup_lat != null && d.pickup_lng != null) p.push({ id: 'pickup', lat: d.pickup_lat, lng: d.pickup_lng, label: 'Pickup', color: t.info });
    if (d.dropoff_lat != null && d.dropoff_lng != null) p.push({ id: 'dropoff', lat: d.dropoff_lat, lng: d.dropoff_lng, label: 'Drop-off', color: t.chartCompleted });
    return p;
  }, [d]);
  return (
    <section className="adm-card" aria-labelledby="ride-map">
      <h3 id="ride-map">Route</h3>
      {pins.length ? <LiveMap pins={pins} height={280} /> : null}
      <p className="adm-field-hint" style={{ marginBottom: 0 }}>
        {pins.length ? 'Blue is the pickup, green the drop-off.' : 'This booking has no map positions.'}
      </p>
    </section>
  );
}

function FareSection({ d, showMoney }: { d: Detail; showMoney: boolean }) {
  const f = d.fares;
  const n = (v: number | null) => (v == null ? null : Number(v));
  return (
    <section className="adm-card" aria-labelledby="ride-fare">
      <h3 id="ride-fare">Fare</h3>
      <dl className="adm-dl">
        <dt>Recommended</dt><dd>{money(n(f.recommended))}</dd>
        <dt>Minimum allowed</dt><dd>{money(n(f.minimum))}</dd>
        <dt>Rider offered</dt><dd>{money(n(f.offered))}</dd>
        <dt>Agreed fare</dt><dd>{f.agreed != null ? <b>{money(n(f.agreed))}</b> : <span className="adm-field-hint">Not agreed yet</span>}</dd>
        {f.multiplier != null && Number(f.multiplier) !== 1 ? <><dt>Busy-time factor</dt><dd>×{Number(f.multiplier).toFixed(2)}</dd></> : null}
        {showMoney ? (
          <>
            <dt>Commission</dt>
            <dd>{f.commission != null ? <>{money(n(f.commission))} <span className="adm-field-hint">({Number(f.commission_pct)}%, owed by the driver)</span></> : '–'}</dd>
            <dt>Driver keeps</dt><dd>{money(n(f.driver_earnings))}</dd>
          </>
        ) : null}
        <dt>Payment</dt>
        <dd>{PAYMENT_LABEL[d.payment_method] ?? d.payment_method}
          {d.status === 'completed' ? (d.paid ? <span className="adm-field-hint">confirmed{d.paid_at ? ` ${dateTime(d.paid_at)}` : ''}</span> : <span className="adm-problem">not confirmed</span>) : null}
        </dd>
      </dl>
      <p className="adm-field-hint" style={{ marginBottom: 0 }}>
        The rider pays the driver directly. No money passes through the app yet{showMoney ? ', so commission is an amount owed, not collected' : ''}.
      </p>
    </section>
  );
}

type Line = { at: string; title: string; detail?: string | null; who?: string | null; cancel?: boolean };
function Timeline({ d }: { d: Detail }) {
  const lines = useMemo(() => {
    const out: Line[] = d.timeline.map((e) => ({
      at: e.at,
      title: `${ACTION_LABEL[e.action] ?? e.action}${e.amount != null ? `: ${money(Number(e.amount))}` : ''}`,
      detail: e.reason,
      who: e.who ? `${e.who} (${(ROLE_WORD[e.actor_role] ?? e.actor_role).toLowerCase()})` : ROLE_WORD[e.actor_role] ?? e.actor_role,
      cancel: e.action === 'cancelled',
    }));
    // Trip steps are not negotiation events; add them from the ride's own times.
    if (d.started_at) out.push({ at: d.started_at, title: 'Trip started', who: 'Driver' });
    if (d.completed_at) out.push({ at: d.completed_at, title: 'Trip ended', who: 'Driver' });
    return out.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
  }, [d]);
  return (
    <section className="adm-card" aria-labelledby="ride-timeline">
      <h3 id="ride-timeline">Timeline</h3>
      {lines.length ? (
        <ul className="adm-history">
          {lines.map((l, i) => (
            <li key={i} className={l.cancel ? 'adm-tl-cancel' : undefined}>
              <b>{l.title}</b>{l.detail ? <> · {l.detail}</> : null}
              <small>{l.who ? `${l.who} · ` : ''}{dateTime(l.at)}</small>
            </li>
          ))}
        </ul>
      ) : <p className="adm-field-hint" style={{ margin: 0 }}>Nothing recorded for this ride yet.</p>}
    </section>
  );
}
