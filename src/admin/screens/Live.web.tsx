// Live Operations (Task A7): who is waiting, which drivers are free and where, and which trips are under way.
// Everything comes from admin_live_board (017_admin_live.sql): first names, areas and positions, never phone numbers.
// It refreshes a moment after any ride, offer or driver change, and every 15 seconds for driver movement.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LiveMap, type MapPin } from '../../components/LiveMap';
import { DEMO } from '../../lib/supabase';
import { adminHref, go, useAdmin } from '../AdminLayout.web';
import { cancelRide, liveBoard, PAYMENT_LABEL, rideDetail, type LiveBoard, type LiveDriver, type LiveUnderWay, type LiveWaiting } from '../api';
import { money, TZ } from '../format';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { listenToSignals } from '../hooks/useTableRefresh';
import { t } from '../theme';
import { ConfirmDialog } from '../ui/ConfirmDialog.web';
import { Icon } from '../ui/Icons.web';
import { Tabs } from '../ui/ListControls.web';
import { Badge, RideStatusBadge } from '../ui/StatusBadge.web';
import { EmptyState, ErrorState, PageHeader, Skeleton } from '../ui/States.web';
import { StatCard } from '../ui/StatCard.web';

const POLL_MS = 15_000;
const LONG_WAIT_MIN = 5; // a request with no offer after this long stands out
const STALE = '#8c9690';
const STAGE: Record<LiveUnderWay['status'], string> = { accepted: 'Driver on the way', arrived: 'Driver has arrived', in_progress: 'On the trip' };
type Panel = 'waiting' | 'under_way' | 'drivers';
type Selected = { kind: 'ride'; id: string } | { kind: 'driver'; id: string } | null;

const minutesSince = (iso: string, now: number) => Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));
const mins = (n: number) => (n < 1 ? 'under a minute' : n === 1 ? '1 min' : n < 120 ? `${n} min` : `${Math.floor(n / 60)} h ${n % 60} min`);
const longWait = (w: LiveWaiting, now: number) => w.offers === 0 && minutesSince(w.waiting_since, now) >= LONG_WAIT_MIN;
const first = (n: string | null) => (n ?? '').trim().split(' ')[0] || '–';
const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: TZ });

export default function Live() {
  const { can } = useAdmin();
  const allowed = can('live.view');
  const board = useAdminQuery(liveBoard, [], allowed);
  const [now, setNow] = useState(Date.now());
  const [panel, setPanel] = useState<Panel>('waiting');
  const [selected, setSelected] = useState<Selected>(null);
  const [last, setLast] = useState<LiveBoard | null>(null);

  // Keep the last good answer, so a failed refresh shows a warning over the old data instead of an empty page.
  useEffect(() => {
    if (board.data) setLast(board.data);
  }, [board.data]);
  useLiveRefresh(allowed, board.retry, setNow);

  if (!allowed) {
    return <div className="adm-card"><EmptyState icon="lock" title="Not available for your role">Ask an owner if you need access to Live Operations.</EmptyState></div>;
  }
  const d = board.data ?? last;
  const subtitle = d
    ? `Updated ${clock(d.as_of)} (Windhoek time), from ${DEMO ? 'sample data (not live)' : 'the live database'}. Opening this page is recorded in the audit log.`
    : 'Drivers online and rides happening now.';

  return (
    <>
      <PageHeader title="Live Operations" subtitle={subtitle}
        actions={<button className="adm-btn adm-btn-secondary" onClick={board.retry} disabled={board.loading} aria-label="Refresh the live board">Refresh</button>} />
      {board.error && d ? (
        <div className="adm-alert adm-alert-warning" role="alert" style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <span style={{ flex: 1 }}>Could not refresh: {board.error}. Showing what we had at {clock(d.as_of)}; it may be out of date.</span>
          <button className="adm-btn adm-btn-secondary" onClick={board.retry}>Try again</button>
        </div>
      ) : null}
      {!d ? (
        board.error ? <div className="adm-card"><ErrorState message={board.error} onRetry={board.retry} /></div> : <LoadingBoard />
      ) : (
        <Board d={d} now={now} panel={panel} setPanel={setPanel} selected={selected} setSelected={setSelected} onChanged={board.retry} />
      )}
    </>
  );
}

/** Refreshes soon after a ride, offer or driver changes, every 15 seconds for driver movement, and ticks the wait times. */
function useLiveRefresh(enabled: boolean, refresh: () => void, setNow: (n: number) => void) {
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(refresh, 1000);
    };
    const every = setInterval(() => {
      refresh();
      setNow(Date.now());
    }, POLL_MS);
    const stop = listenToSignals('admin-live', ['rides', 'ride_offers', 'drivers'], soon);
    return () => {
      clearTimeout(timer);
      clearInterval(every);
      stop();
    };
  }, [enabled, refresh, setNow]);
}

function LoadingBoard() {
  return (
    <div aria-busy="true" aria-label="Loading the live board">
      <div className="adm-kpis adm-live-kpis">{[0, 1, 2, 3, 4].map((i) => <StatCard key={i} label=" " value="" loading />)}</div>
      <div className="adm-live"><Skeleton height={560} /><Skeleton height={560} /></div>
    </div>
  );
}

function Board({ d, now, panel, setPanel, selected, setSelected, onChanged }: {
  d: LiveBoard; now: number; panel: Panel; setPanel: (p: Panel) => void; selected: Selected; setSelected: (s: Selected) => void; onChanged: () => void;
}) {
  const free = d.drivers.filter((x) => !x.ride_id).length;
  const oldest = d.waiting.length ? Math.max(...d.waiting.map((w) => minutesSince(w.waiting_since, now))) : null;
  const stuck = d.waiting.filter((w) => longWait(w, now)).length;

  const pins: MapPin[] = useMemo(() => [
    ...d.drivers.map((x) => ({ id: `d-${x.id}`, lat: x.lat, lng: x.lng, label: x.first_name ?? 'Driver',
      color: x.stale ? STALE : x.ride_id ? t.info : t.chartCompleted })),
    ...d.waiting.filter((w) => w.lat != null && w.lng != null).map((w) => ({ id: `r-${w.id}`, lat: w.lat!, lng: w.lng!, label: w.code,
      color: t.chartCancelled })),
  ], [d]);
  const selectedPin = selected ? (selected.kind === 'driver' ? `d-${selected.id}` : `r-${selected.id}`) : null;
  const onPin = useCallback((pin: string) => {
    if (pin.startsWith('d-')) setSelected({ kind: 'driver', id: pin.slice(2) });
    else setSelected({ kind: 'ride', id: pin.slice(2) });
  }, [setSelected]);

  return (
    <>
      <div className="adm-kpis adm-live-kpis">
        <StatCard label="Drivers online" value={d.drivers.length} sub="heard from in the last 10 minutes"
          hint="Approved drivers marked online whose phone sent a position in the last 10 minutes" />
        <StatCard label="Free now" value={free} sub={`${d.drivers.length - free} on a trip`} />
        <StatCard label="Waiting for a driver" value={d.waiting.length} alert={stuck > 0}
          sub={stuck ? `${stuck} with no offer for ${LONG_WAIT_MIN}+ min` : 'requests looking for a driver now'} />
        <StatCard label="Under way" value={d.under_way.length} sub="on the way, arrived or on the trip" />
        <StatCard label="Longest wait" value={oldest == null ? '–' : mins(oldest)} alert={stuck > 0}
          sub={oldest == null ? 'nobody is waiting' : 'since the request (or its booked time)'} />
      </div>

      <div className="adm-live">
        <div className="adm-card adm-live-map">
          <div className="adm-cardhead">
            <h3>Map</h3>
            <span className="adm-legend">
              <span><i className="adm-swatch" style={{ background: t.chartCompleted, borderRadius: 5 }} />Driver free</span>
              <span><i className="adm-swatch" style={{ background: t.info, borderRadius: 5 }} />On a trip</span>
              <span><i className="adm-swatch" style={{ background: STALE, borderRadius: 5 }} />No position for 2+ min</span>
              <span><i className="adm-swatch" style={{ background: t.chartCancelled, borderRadius: 5 }} />Pickup waiting</span>
            </span>
          </div>
          {pins.length ? (
            <LiveMap pins={pins} height={560} onPinPress={onPin} selected={selectedPin} />
          ) : (
            <EmptyState icon="live" title="Nothing on the map right now">No drivers are online and nobody is waiting for a pickup. Drivers appear here as soon as they go online.</EmptyState>
          )}
        </div>

        <div className="adm-card adm-live-side">
          {selected ? (
            <Drawer key={`${selected.kind}-${selected.id}`} selected={selected} d={d} now={now} onClose={() => setSelected(null)} onChanged={onChanged}
              onOpenRide={(id) => setSelected({ kind: 'ride', id })} />
          ) : (<>
          <Tabs label="Live lists" value={panel} onChange={setPanel}
            tabs={[
              { key: 'waiting', label: 'Waiting', count: d.waiting.length },
              { key: 'under_way', label: 'Under way', count: d.under_way.length },
              { key: 'drivers', label: 'Drivers', count: d.drivers.length },
            ]} />
          <div className="adm-live-list" role="tabpanel">
            {panel === 'waiting' ? <WaitingList rows={d.waiting} now={now} selected={selected} onPick={(id) => setSelected({ kind: 'ride', id })} /> : null}
            {panel === 'under_way' ? <UnderWayList rows={d.under_way} now={now} selected={selected} onPick={(id) => setSelected({ kind: 'ride', id })} /> : null}
            {panel === 'drivers' ? <DriverList rows={d.drivers} selected={selected} onPick={(id) => setSelected({ kind: 'driver', id })} /> : null}
          </div>
          </>)}
        </div>
      </div>
    </>
  );
}

function Item({ active, warn, onPick, children, label }: { active: boolean; warn?: boolean; onPick: () => void; children: React.ReactNode; label: string }) {
  return (
    <li>
      <button className={`adm-live-item${active ? ' adm-active' : ''}${warn ? ' adm-warn' : ''}`} onClick={onPick} aria-pressed={active} aria-label={label}>
        {children}
      </button>
    </li>
  );
}

function WaitingList({ rows, now, selected, onPick }: { rows: LiveWaiting[]; now: number; selected: Selected; onPick: (id: string) => void }) {
  if (!rows.length) return <EmptyState icon="inbox" title="Nobody is waiting">New requests appear here at once, oldest first.</EmptyState>;
  return (
    <ul className="adm-live-items">
      {rows.map((w) => {
        const m = minutesSince(w.waiting_since, now);
        const stuck = longWait(w, now);
        return (
          <Item key={w.id} active={selected?.kind === 'ride' && selected.id === w.id} warn={stuck} onPick={() => onPick(w.id)}
            label={`Booking ${w.code}, waiting ${mins(m)}, ${w.offers} offers`}>
            <span className="adm-live-top">
              <b className="adm-mono">{w.code}</b>
              {stuck ? <Badge tone="warning">No offer · {mins(m)}</Badge> : <span className="adm-live-meta">waiting {mins(m)}</span>}
            </span>
            <span className="adm-live-line">{[w.pickup_street, w.pickup_area].filter(Boolean).join(', ') || 'Pickup'} → {w.dropoff_area ?? 'Drop-off'}</span>
            <span className="adm-live-meta">
              {w.rider_name ?? 'Rider'} · offers {money(w.offered_fare)} · {PAYMENT_LABEL[w.payment_method] ?? w.payment_method} · {w.offers === 1 ? '1 driver offer' : `${w.offers} driver offers`}
              {w.scheduled_at ? ' · booked for later' : ''}
            </span>
          </Item>
        );
      })}
    </ul>
  );
}

function UnderWayList({ rows, now, selected, onPick }: { rows: LiveUnderWay[]; now: number; selected: Selected; onPick: (id: string) => void }) {
  if (!rows.length) return <EmptyState icon="rides" title="No rides under way">Rides appear here once a rider chooses a driver.</EmptyState>;
  return (
    <ul className="adm-live-items">
      {rows.map((r) => (
        <Item key={r.id} active={selected?.kind === 'ride' && selected.id === r.id} onPick={() => onPick(r.id)}
          label={`Booking ${r.code}, ${STAGE[r.status]}`}>
          <span className="adm-live-top">
            <b className="adm-mono">{r.code}</b>
            <RideStatusBadge status={r.status} />
          </span>
          <span className="adm-live-line">{r.pickup_area ?? 'Pickup'} → {r.dropoff_area ?? 'Drop-off'}</span>
          <span className="adm-live-meta">
            {r.driver_name ?? 'Driver'} with {r.rider_name ?? 'rider'} · {r.status === 'in_progress' ? `trip started ${mins(minutesSince(r.since, now))} ago` : `accepted ${mins(minutesSince(r.since, now))} ago`}
          </span>
        </Item>
      ))}
    </ul>
  );
}

function DriverList({ rows, selected, onPick }: { rows: LiveDriver[]; selected: Selected; onPick: (id: string) => void }) {
  if (!rows.length) return <EmptyState icon="drivers" title="No drivers online">Drivers appear here when they go online in the app.</EmptyState>;
  return (
    <ul className="adm-live-items">
      {rows.map((x) => (
        <Item key={x.id} active={selected?.kind === 'driver' && selected.id === x.id} warn={x.stale} onPick={() => onPick(x.id)}
          label={`${x.first_name ?? 'Driver'}, ${x.ride_id ? `on trip ${x.ride_code}` : 'free'}`}>
          <span className="adm-live-top">
            <b>{x.first_name ?? 'Driver'}</b>
            {x.ride_id ? <Badge tone="info">On trip {x.ride_code}</Badge> : <Badge tone="success">Free</Badge>}
          </span>
          <span className="adm-live-meta">
            {x.stale ? <span className="adm-problem">No position since {clock(x.location_at)}</span> : `Position updated ${clock(x.location_at)}`}
          </span>
        </Item>
      ))}
    </ul>
  );
}

// ---------- Drawer ----------

function Drawer({ selected, d, now, onClose, onChanged, onOpenRide }: {
  selected: NonNullable<Selected>; d: LiveBoard; now: number; onClose: () => void; onChanged: () => void; onOpenRide: (id: string) => void;
}) {
  const box = useRef<HTMLElement>(null);
  // When the lists sit under the map (narrow screens), bring the details into view.
  useEffect(() => {
    if (window.innerWidth < 1100) box.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !document.querySelector('.adm-overlay') && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <section ref={box} className="adm-drawer" aria-label={selected.kind === 'ride' ? 'Selected ride' : 'Selected driver'}>
      <div className="adm-drawer-head">
        <button className="adm-btn adm-btn-ghost" onClick={onClose}><Icon name="back" size={16} /> Back to the lists</button>
      </div>
      {selected.kind === 'ride'
        ? <RideDrawer id={selected.id} board={d} now={now} onChanged={onChanged} />
        : <DriverDrawer driver={d?.drivers.find((x) => x.id === selected.id) ?? null} onOpenRide={onOpenRide} />}
    </section>
  );
}

function RideDrawer({ id, board, now, onChanged }: { id: string; board: LiveBoard | null; now: number; onChanged: () => void }) {
  const { can } = useAdmin();
  const q = useAdminQuery(() => rideDetail(id), [id], can('rides.view'));
  const [cancelling, setCancelling] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  // Follow the board: when the ride changes stage, load its details again.
  const stage = board ? (board.waiting.some((w) => w.id === id) ? 'requested' : board.under_way.find((r) => r.id === id)?.status ?? 'gone') : null;
  useEffect(() => {
    if (stage) q.retry();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage]);

  if (!can('rides.view')) return <EmptyState icon="lock" title="Not available for your role">Ask an owner if you need access to Rides.</EmptyState>;
  if (q.error && !q.data) return <ErrorState message={q.error} onRetry={q.retry} />;
  const r = q.data;
  if (!r) return <div aria-busy="true"><Skeleton width="50%" height={22} /><div style={{ height: 12 }} /><Skeleton /><div style={{ height: 8 }} /><Skeleton width="70%" /></div>;
  const finished = r.status === 'completed' || r.status === 'cancelled';
  const offers = r.offers.filter((o) => o.status === 'pending').length;
  const ago = (iso: string | null) => (iso ? mins(minutesSince(iso, now)) + ' ago' : '–');

  return (
    <>
      {done ? <div className="adm-alert adm-alert-info" role="status">{done}</div> : null}
      <div className="adm-live-top" style={{ marginBottom: 12 }}>
        <b className="adm-mono" style={{ fontSize: 18 }}>{r.code}</b>
        <RideStatusBadge status={r.status} scheduled={r.tab === 'scheduled'} />
      </div>
      <dl className="adm-dl adm-dl-tight">
        <dt>From</dt><dd>{r.pickup_area ?? 'Pickup'}</dd>
        <dt>To</dt><dd>{r.dropoff_area ?? 'Drop-off'}</dd>
        <dt>Rider</dt><dd>{first(r.rider.name)}</dd>
        <dt>Driver</dt><dd>{r.driver ? `${first(r.driver.name)} · ${r.driver.car} · ${r.driver.plate}` : r.status === 'requested' ? `Not chosen yet · ${offers === 1 ? '1 offer' : `${offers} offers`}` : '–'}</dd>
        <dt>Booked</dt><dd>{ago(r.created_at)}</dd>
        {r.accepted_at ? (<><dt>Driver chosen</dt><dd>{ago(r.accepted_at)}</dd></>) : null}
        {r.started_at ? (<><dt>Trip started</dt><dd>{ago(r.started_at)}</dd></>) : null}
        <dt>Fare</dt><dd>{r.fares.agreed != null ? `${money(r.fares.agreed)} agreed` : `${money(r.fares.offered)} offered`} · {PAYMENT_LABEL[r.payment_method] ?? r.payment_method}</dd>
        {r.cancel_reason && r.status === 'cancelled' ? (<><dt>Cancelled</dt><dd>by {r.cancelled_by ?? 'someone'}</dd></>) : null}
      </dl>
      <div className="adm-drawer-links">
        <a href={adminHref(`/admin/rides/${r.id}`)} onClick={(e) => go(e, `/admin/rides/${r.id}`)}>Open the ride page</a>
        {can('people.view') ? <a href={adminHref(`/admin/passengers/${r.rider.id}`)} onClick={(e) => go(e, `/admin/passengers/${r.rider.id}`)}>Rider's page</a> : null}
        {r.driver && can('people.view') ? <a href={adminHref(`/admin/drivers/${r.driver.id}`)} onClick={(e) => go(e, `/admin/drivers/${r.driver!.id}`)}>Driver's page</a> : null}
      </div>
      {can('rides.cancel') && !finished ? (
        <div style={{ marginTop: 20 }}>
          <button className="adm-btn adm-btn-danger" onClick={() => setCancelling(true)}>Cancel ride</button>
        </div>
      ) : null}
      <ConfirmDialog open={cancelling} onClose={() => setCancelling(false)} danger
        title={`Cancel booking ${r.code}?`} confirmLabel="Cancel ride" cancelLabel="Keep the ride"
        message={r.status === 'in_progress'
          ? 'This trip has started. Only cancel it if the trip is really over or cannot go on. The rider and driver get a notification that our team cancelled it. This cannot be undone.'
          : 'The rider and driver get a notification that our team cancelled it. This cannot be undone.'}
        reason={{ label: 'Why are you cancelling it?', minLength: 10, multiline: true, hint: 'Only admins see this: it is saved with the ride and in the audit log, not sent to their phones.' }}
        onConfirm={async (why) => {
          await cancelRide(r.id, why);
          setDone(r.driver ? 'Ride cancelled. The rider and driver have been notified.' : 'Ride cancelled. The rider has been notified.');
          q.retry();
          onChanged();
        }} />
    </>
  );
}

function DriverDrawer({ driver, onOpenRide }: { driver: LiveDriver | null; onOpenRide: (id: string) => void }) {
  const { can } = useAdmin();
  if (!driver) return <EmptyState icon="drivers" title="This driver is offline now">She is no longer on the live board.</EmptyState>;
  return (
    <>
      <div className="adm-live-top" style={{ marginBottom: 12 }}>
        <b style={{ fontSize: 18 }}>{driver.first_name ?? 'Driver'}</b>
        {driver.ride_id ? <Badge tone="info">On trip {driver.ride_code}</Badge> : <Badge tone="success">Free</Badge>}
      </div>
      <dl className="adm-dl adm-dl-tight">
        <dt>Position</dt>
        <dd>{driver.stale ? <span className="adm-problem">No update since {clock(driver.location_at)}</span> : `Updated ${clock(driver.location_at)}`}</dd>
        {driver.ride_id ? (<><dt>Trip</dt><dd>{driver.ride_status ? STAGE[driver.ride_status] : '–'}</dd></>) : null}
      </dl>
      <div className="adm-drawer-links">
        {driver.ride_id ? <button className="adm-linklike" onClick={() => onOpenRide(driver.ride_id!)}>Show her ride {driver.ride_code}</button> : null}
        {can('people.view') ? <a href={adminHref(`/admin/drivers/${driver.id}`)} onClick={(e) => go(e, `/admin/drivers/${driver.id}`)}>Driver's page</a> : null}
      </div>
      {driver.stale ? (
        <p className="adm-live-meta" style={{ marginTop: 16 }}>
          <Icon name="alert" size={14} /> Her phone has not sent a position for over 2 minutes. She may have lost signal or closed the app.
        </p>
      ) : null}
    </>
  );
}
