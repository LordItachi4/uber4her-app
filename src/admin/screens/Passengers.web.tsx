// Passengers (Task A6): every rider account, from admin_passengers_list (016_admin_passengers.sql).
// Phone numbers are masked by the database; a phone search needs at least 8 digits so numbers cannot be guessed.
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { adminHref, go, useAdmin } from '../AdminLayout.web';
import { passengersList, type PassengerTab } from '../api';
import { fullDate } from '../format';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { useTableRefresh } from '../hooks/useTableRefresh';
import { Pagination, SearchInput, Tabs } from '../ui/ListControls.web';
import { Badge } from '../ui/StatusBadge.web';
import { EmptyState, ErrorState, PageHeader, Skeleton } from '../ui/States.web';

const TABS: { key: PassengerTab; label: string; empty: string }[] = [
  { key: 'all', label: 'All', empty: 'No passengers have signed up yet.' },
  { key: 'new', label: 'New this week', empty: 'Nobody joined in the last 7 days.' },
  { key: 'low', label: 'Low rating', empty: 'No passenger is rated below 3.5 by drivers.' },
  { key: 'blocked', label: 'Blocked', empty: 'No passenger is blocked.' },
];

export default function Passengers() {
  const { can } = useAdmin();
  const params = useLocalSearchParams<{ tab?: string; q?: string; page?: string; open?: string }>();
  const tab = (TABS.some((x) => x.key === params.tab) ? params.tab : 'all') as PassengerTab;
  const q = params.q ?? '';
  const page = Math.max(1, Number(params.page) || 1);

  // A reload of /admin/passengers/<id> on GitHub Pages arrives here as ?open=<id>.
  useEffect(() => {
    if (params.open && /^[0-9a-z-]{4,40}$/i.test(params.open)) router.replace(`/admin/passengers/${params.open}` as never);
  }, [params.open]);

  const list = useAdminQuery(() => passengersList(tab, q, page), [tab, q, page], can('people.view'));
  useTableRefresh('admin-passengers', ['profiles'], list.retry);
  const set = (p: Record<string, string | undefined>) => router.setParams(p as never);

  if (!can('people.view')) {
    return <div className="adm-card"><EmptyState icon="lock" title="Not available for your role">Ask an owner if you need access to Passengers.</EmptyState></div>;
  }
  const d = list.data;
  const tabInfo = TABS.find((x) => x.key === tab)!;
  const shortPhone = list.error && /at least 8 digits/i.test(list.error);

  return (
    <>
      <PageHeader title="Passengers"
        subtitle={can('users.block')
          ? 'Every rider account. Open one to see her trips, the ratings drivers gave her and any reports, or to block her with a reason.'
          : 'Every rider account. Open one to see her trips, the ratings drivers gave her and any reports.'} />
      <Tabs label="Passenger group" value={tab} onChange={(k) => set({ tab: k === 'all' ? undefined : k, page: undefined })}
        tabs={TABS.map((x) => ({ key: x.key, label: x.label, count: d?.counts[x.key] }))} />
      <div className="adm-card" style={{ padding: 16 }}>
        <div className="adm-toolbar">
          <SearchInput label="Search passengers" placeholder="Search by name or phone number" value={q}
            onSearch={(v) => set({ q: v || undefined, page: undefined })} />
          {q ? <button className="adm-btn adm-btn-ghost" onClick={() => set({ q: undefined, page: undefined })}>Clear</button> : null}
        </div>
        {shortPhone ? (
          <EmptyState icon="search" title="Type the whole phone number">To find someone by phone, type at least 8 digits, for example 081 234 5678.</EmptyState>
        ) : list.error && !d ? (
          <ErrorState message={list.error} onRetry={list.retry} />
        ) : !d ? (
          <div aria-busy="true" aria-label="Loading passengers">{[0, 1, 2, 3, 4].map((i) => <div key={i} style={{ padding: '14px 0' }}><Skeleton height={20} /></div>)}</div>
        ) : d.rows.length === 0 ? (
          <EmptyState icon={q ? 'search' : 'passengers'} title={q ? 'No matching passengers' : 'Nothing here'}>
            {q ? `No passenger in "${tabInfo.label}" matches your search.` : tabInfo.empty}
          </EmptyState>
        ) : (
          <>
            {list.error ? <div className="adm-alert adm-alert-error" role="alert">Could not refresh: {list.error}</div> : null}
            <div style={{ overflowX: 'auto' }}>
              <table className="adm-dtable">
                <thead>
                  <tr>
                    <th scope="col">Passenger</th>
                    <th scope="col" className="adm-hide-md">Joined</th>
                    <th scope="col" className="adm-num">Trips</th>
                    <th scope="col" className="adm-hide-md">Rating</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {d.rows.map((r) => {
                    const path = `/admin/passengers/${r.id}`;
                    const low = (r.rating_count ?? 0) >= 3 && Number(r.rating_avg) < 3.5;
                    return (
                      <tr key={r.id} onClick={() => router.push(path as never)}>
                        <td>
                          <div className="adm-person">
                            <div style={{ minWidth: 0 }}>
                              <a href={adminHref(path)} onClick={(e) => { e.stopPropagation(); go(e, path); }} style={{ color: 'inherit', textDecoration: 'none' }}>
                                <b>{r.full_name}</b>
                              </a>
                              <span className="adm-mono">{r.phone_masked ?? 'No phone'}</span>
                            </div>
                          </div>
                        </td>
                        <td className="adm-hide-md">{fullDate(r.created_at)}</td>
                        <td className="adm-num">{r.trips_completed}</td>
                        <td className="adm-hide-md">
                          {r.rating_count ? <span className={low ? 'adm-problem' : undefined}>★ {Number(r.rating_avg).toFixed(1)} <small className="adm-field-hint">({r.rating_count})</small></span> : <span className="adm-field-hint">No ratings</span>}
                        </td>
                        <td>{r.blocked ? <Badge tone="danger">Blocked</Badge> : <Badge tone="success">Active</Badge>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination page={d.page} perPage={d.per_page} total={d.total} noun="passengers" onPage={(p) => set({ page: p > 1 ? String(p) : undefined })} />
          </>
        )}
      </div>
    </>
  );
}
