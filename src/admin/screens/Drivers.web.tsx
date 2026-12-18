// Drivers (Task A3): the verification queue and every driver, from admin_drivers_list (013_admin_drivers.sql).
// The list never holds ID numbers or phone numbers; the database leaves them out.
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { adminHref, go, useAdmin } from '../AdminLayout.web';
import { driversList, type DriverTab } from '../api';
import { fullDate } from '../format';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { useTableRefresh } from '../hooks/useTableRefresh';
import { Pagination, SearchInput, Tabs } from '../ui/ListControls.web';
import { Selfie } from '../ui/Selfie.web';
import { DriverStatusBadge } from '../ui/StatusBadge.web';
import { EmptyState, ErrorState, PageHeader, Skeleton } from '../ui/States.web';

const TABS: { key: DriverTab; label: string; empty: string }[] = [
  { key: 'pending', label: 'Waiting for verification', empty: 'No drivers are waiting. New applications appear here.' },
  { key: 'approved', label: 'Approved', empty: 'No approved drivers yet.' },
  { key: 'suspended', label: 'Suspended', empty: 'No suspended drivers.' },
  { key: 'online', label: 'Online now', empty: 'No drivers are online right now.' },
  { key: 'low', label: 'Low rating', empty: 'No approved driver is rated below 3.5 (with at least 3 ratings). Talk to a driver here before suspending her.' },
];

export default function Drivers() {
  const { can } = useAdmin();
  const params = useLocalSearchParams<{ tab?: string; q?: string; page?: string; open?: string }>();
  const tab = (TABS.some((x) => x.key === params.tab) ? params.tab : 'pending') as DriverTab;
  const q = params.q ?? '';
  const page = Math.max(1, Number(params.page) || 1);

  // A reload of /admin/drivers/<id> on GitHub Pages arrives here as ?open=<id>.
  useEffect(() => {
    if (params.open && /^[0-9a-z-]{6,40}$/i.test(params.open)) router.replace(`/admin/drivers/${params.open}` as never);
  }, [params.open]);

  const list = useAdminQuery(() => driversList(tab, q, page), [tab, q, page], can('people.view'));
  useTableRefresh('admin-drivers', ['drivers'], list.retry);
  const set = (p: Record<string, string | undefined>) => router.setParams(p as never);

  if (!can('people.view')) {
    return <div className="adm-card"><EmptyState icon="lock" title="Not available for your role">Ask an owner if you need access to Drivers.</EmptyState></div>;
  }
  const d = list.data;
  const tabInfo = TABS.find((x) => x.key === tab)!;

  return (
    <>
      <PageHeader title="Drivers" subtitle="Check documents and selfies, then approve, suspend or send a driver back to review. Every change needs a reason and is recorded." />
      <Tabs label="Driver status" value={tab} onChange={(k) => set({ tab: k, page: undefined })}
        tabs={TABS.map((x) => ({ key: x.key, label: x.label, count: d?.counts[x.key] }))} />
      <div className="adm-card" style={{ padding: 16 }}>
        <div className="adm-toolbar">
          <SearchInput label="Search drivers" placeholder="Search by name, number plate or permit number" value={q}
            onSearch={(v) => set({ q: v || undefined, page: undefined })} />
          {q ? <button className="adm-btn adm-btn-ghost" onClick={() => set({ q: undefined, page: undefined })}>Clear search</button> : null}
        </div>
        {list.error && !d ? (
          <ErrorState message={list.error} onRetry={list.retry} />
        ) : !d ? (
          <div aria-busy="true" aria-label="Loading drivers">{[0, 1, 2, 3, 4].map((i) => <div key={i} style={{ padding: '14px 0' }}><Skeleton height={20} /></div>)}</div>
        ) : d.rows.length === 0 ? (
          <EmptyState icon={q ? 'search' : 'drivers'} title={q ? 'No matching drivers' : 'Nothing here'}>
            {q ? `No driver in "${tabInfo.label}" matches "${q}".` : tabInfo.empty}
          </EmptyState>
        ) : (
          <>
            {list.error ? <div className="adm-alert adm-alert-error" role="alert">Could not refresh: {list.error}</div> : null}
            <div style={{ overflowX: 'auto' }}>
              <table className="adm-dtable">
                <thead>
                  <tr>
                    <th scope="col">Driver</th>
                    <th scope="col" className="adm-hide-md">Car</th>
                    <th scope="col">Status</th>
                    <th scope="col" className="adm-hide-lg">Approval checks</th>
                    <th scope="col" className="adm-hide-lg adm-num">Rating</th>
                    <th scope="col" className="adm-hide-md">Applied</th>
                  </tr>
                </thead>
                <tbody>
                  {d.rows.map((r) => {
                    const path = `/admin/drivers/${r.id}`;
                    return (
                      <tr key={r.id} onClick={() => router.push(path as never)}>
                        <td>
                          <div className="adm-person">
                            <Selfie path={r.selfie_path} name={r.full_name} />
                            <div style={{ minWidth: 0 }}>
                              <a href={adminHref(path)} onClick={(e) => { e.stopPropagation(); go(e, path); }} style={{ color: 'inherit', textDecoration: 'none' }}>
                                <b>{r.full_name}</b>
                              </a>
                              <span>{r.plate}{r.is_online ? ' · Online' : ''}{r.blocked ? ' · Account blocked' : ''}</span>
                            </div>
                          </div>
                        </td>
                        <td className="adm-hide-md">{r.car_colour} {r.car_make}</td>
                        <td><DriverStatusBadge status={r.status} /></td>
                        <td className="adm-hide-lg">
                          {r.problems.length === 0 ? <span className="adm-ok">Can be approved</span> : (
                            <span className="adm-problem">{r.problems[0]}{r.problems.length > 1 ? ` (+${r.problems.length - 1} more)` : ''}</span>
                          )}
                        </td>
                        <td className="adm-hide-lg adm-num">{r.rating_avg != null && r.rating_count ? `${Number(r.rating_avg).toFixed(1)} (${r.rating_count})` : '–'}</td>
                        <td className="adm-hide-md">{fullDate(r.applied_at)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination page={d.page} perPage={d.per_page} total={d.total} noun="drivers" onPage={(p) => set({ page: p > 1 ? String(p) : undefined })} />
          </>
        )}
      </div>
    </>
  );
}
