// One headline figure. Shows a skeleton while loading, a short error if its data failed,
// and links to the page that explains the number (when that page exists).
import type { ReactNode } from 'react';
import { adminHref, go } from '../AdminLayout.web';
import { Skeleton } from './States.web';

type Props = {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  loading?: boolean;
  error?: string | null;
  alert?: boolean; // red value, e.g. open SOS
  href?: string;
  hint?: string; // tooltip explaining exactly what is counted
};

export function StatCard({ label, value, sub, loading, error, alert, href, hint }: Props) {
  const body = (
    <>
      <span className="adm-kpi-label" title={hint}>{label}</span>
      {loading ? (
        <>
          <Skeleton height={30} width={90} />
          <Skeleton height={12} width={140} />
        </>
      ) : error ? (
        <span className="adm-kpi-error" role="alert">Could not load</span>
      ) : (
        <>
          <span className="adm-kpi-value">{value}</span>
          {sub ? <span className="adm-kpi-sub">{sub}</span> : null}
        </>
      )}
    </>
  );
  const cls = `adm-kpi${alert ? ' adm-kpi-alert' : ''}`;
  return href ? (
    <a className={cls} href={adminHref(href)} onClick={(e) => go(e, href)} title={hint}>{body}</a>
  ) : (
    <div className={cls} title={hint}>{body}</div>
  );
}
