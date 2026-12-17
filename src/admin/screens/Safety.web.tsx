// Safety & Incidents (Task A4): every SOS and problem report, from admin_incidents_list (014_admin_safety.sql).
// The list never holds phone numbers or positions; the database leaves them out.
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { adminHref, go, useAdmin } from '../AdminLayout.web';
import { incidentsList, OUTCOME_LABEL, type IncidentKind, type IncidentTab } from '../api';
import { dateTime, timeAgo } from '../format';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { useTableRefresh } from '../hooks/useTableRefresh';
import { Pagination, SearchInput, Tabs } from '../ui/ListControls.web';
import { IncidentStatusBadge } from '../ui/StatusBadge.web';
import { EmptyState, ErrorState, PageHeader, Skeleton } from '../ui/States.web';

const TABS: { key: IncidentTab; label: string; empty: string }[] = [
  { key: 'open', label: 'Open', empty: 'No open incidents. When someone presses SOS or reports a problem, it appears here at once.' },
  { key: 'mine', label: 'Assigned to me', empty: 'Nothing is assigned to you right now.' },
  { key: 'closed', label: 'Closed', empty: 'No closed incidents yet.' },
  { key: 'all', label: 'All', empty: 'No incidents have been reported yet.' },
];
const KINDS: { key: IncidentKind | ''; label: string }[] = [
  { key: '', label: 'All types' },
  { key: 'sos', label: 'SOS' },
  { key: 'report', label: 'Reports' },
];
const ROLE_WORD: Record<string, string> = { rider: 'Rider', driver: 'Driver', admin: 'Admin' };

export default function Safety() {
  const { can } = useAdmin();
  const params = useLocalSearchParams<{ tab?: string; kind?: string; q?: string; page?: string; open?: string }>();
  const tab = (TABS.some((x) => x.key === params.tab) ? params.tab : 'open') as IncidentTab;
  const kind = (params.kind === 'sos' || params.kind === 'report' ? params.kind : null) as IncidentKind | null;
  const q = params.q ?? '';
  const page = Math.max(1, Number(params.page) || 1);

  // A reload of /admin/safety/<id> on GitHub Pages arrives here as ?open=<id>.
  useEffect(() => {
    if (params.open && /^[0-9a-z-]{6,40}$/i.test(params.open)) router.replace(`/admin/safety/${params.open}` as never);
  }, [params.open]);

  const list = useAdminQuery(() => incidentsList(tab, kind, q, page), [tab, kind, q, page], can('safety.view'));
  useTableRefresh('admin-safety', ['incidents'], list.retry);
  const set = (p: Record<string, string | undefined>) => router.setParams(p as never);

  if (!can('safety.view')) {
    return <div className="adm-card"><EmptyState icon="lock" title="Not available for your role">Ask an owner if you need access to Safety & Incidents.</EmptyState></div>;
  }
  const d = list.data;
  const tabInfo = TABS.find((x) => x.key === tab)!;
  const tabs = can('safety.manage') ? TABS : TABS.filter((x) => x.key !== 'mine');

  return (
    <>
      <PageHeader title="Safety & Incidents"
        subtitle={can('safety.manage')
          ? 'Every SOS and problem report. Take one on, keep notes, and close it with an outcome. Every step is recorded.'
          : 'Every SOS and problem report. Your role can follow incidents; the safety team handles them.'} />
      <Tabs label="Incident status" value={tab} onChange={(k) => set({ tab: k, page: undefined })}
        tabs={tabs.map((x) => ({ key: x.key, label: x.label, count: d?.counts[x.key] }))} />
      <div className="adm-card" style={{ padding: 16 }}>
        <div className="adm-toolbar">
          <SearchInput label="Search incidents" placeholder="Search by booking code or name" value={q}
            onSearch={(v) => set({ q: v || undefined, page: undefined })} />
          <div className="adm-filter" role="group" aria-label="Type">
            {KINDS.map((k) => (
              <button key={k.key} aria-pressed={(kind ?? '') === k.key} onClick={() => set({ kind: k.key || undefined, page: undefined })}>{k.label}</button>
            ))}
          </div>
          {q || kind ? <button className="adm-btn adm-btn-ghost" onClick={() => set({ q: undefined, kind: undefined, page: undefined })}>Clear</button> : null}
        </div>
        {list.error && !d ? (
          <ErrorState message={list.error} onRetry={list.retry} />
        ) : !d ? (
          <div aria-busy="true" aria-label="Loading incidents">{[0, 1, 2, 3, 4].map((i) => <div key={i} style={{ padding: '14px 0' }}><Skeleton height={20} /></div>)}</div>
        ) : d.rows.length === 0 ? (
          <EmptyState icon={q || kind ? 'search' : 'safety'} title={q || kind ? 'No matching incidents' : 'Nothing here'}>
            {q || kind ? `No incident in "${tabInfo.label}" matches your search or filter.` : tabInfo.empty}
          </EmptyState>
        ) : (
          <>
            {list.error ? <div className="adm-alert adm-alert-error" role="alert">Could not refresh: {list.error}</div> : null}
            <div style={{ overflowX: 'auto' }}>
              <table className="adm-dtable">
                <thead>
                  <tr>
                    <th scope="col">Incident</th>
                    <th scope="col" className="adm-hide-md">Booking</th>
                    <th scope="col">Status</th>
                    <th scope="col" className="adm-hide-lg">Handled by</th>
                    <th scope="col" className="adm-hide-md">Reported</th>
                  </tr>
                </thead>
                <tbody>
                  {d.rows.map((r) => {
                    const path = `/admin/safety/${r.id}`;
                    return (
                      <tr key={r.id} onClick={() => router.push(path as never)}>
                        <td>
                          <div className="adm-person">
                            <div style={{ minWidth: 0 }}>
                              <a href={adminHref(path)} onClick={(e) => { e.stopPropagation(); go(e, path); }} style={{ color: 'inherit', textDecoration: 'none' }}>
                                <b><span className={r.kind === 'sos' ? 'adm-kind-sos' : undefined}>{r.kind === 'sos' ? 'SOS' : 'Report'}</span> from {r.reporter_name}</b>
                              </a>
                              <span>{ROLE_WORD[r.reporter_role] ?? r.reporter_role}{r.has_location ? ' · Location sent' : ''}{r.outcome ? ` · ${OUTCOME_LABEL[r.outcome]}` : ''}</span>
                            </div>
                          </div>
                        </td>
                        <td className="adm-hide-md adm-mono">{r.ride_code ?? '–'}</td>
                        <td><IncidentStatusBadge status={r.status} /></td>
                        <td className="adm-hide-lg">{r.assigned_name ?? (r.status === 'closed' ? '–' : <span className="adm-problem">Nobody yet</span>)}</td>
                        <td className="adm-hide-md" title={dateTime(r.created_at)}>{timeAgo(r.created_at)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination page={d.page} perPage={d.per_page} total={d.total} noun="incidents" onPage={(p) => set({ page: p > 1 ? String(p) : undefined })} />
          </>
        )}
      </div>
    </>
  );
}
