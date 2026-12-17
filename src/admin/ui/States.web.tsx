// Loading, empty, error and "not built yet" states used on every admin page.
import { useEffect, type CSSProperties, type ReactNode } from 'react';
import { DEMO } from '../../lib/supabase';
import { ADMIN_CSS } from '../theme';
import { Icon } from './Icons.web';
import type { IconName } from '../permissions';

/** Adds the dashboard stylesheet to the page once. */
export function useAdminStyles() {
  useEffect(() => {
    if (document.getElementById('adm-css')) return;
    const el = document.createElement('style');
    el.id = 'adm-css';
    el.textContent = ADMIN_CSS;
    document.head.appendChild(el);
  }, []);
}

export function Skeleton({ width = '100%', height = 14, style }: { width?: number | string; height?: number; style?: CSSProperties }) {
  return <div className="adm-skel" style={{ width, height, ...style }} aria-hidden />;
}

export function FullPageLoading({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="adm-root">
      <div className="adm-center" role="status" aria-live="polite">
        <div style={{ width: 280 }}>
          <span style={{ position: 'absolute', left: -9999 }}>{label}…</span>
          <Skeleton height={28} width={160} style={{ marginBottom: 16 }} />
          <Skeleton style={{ marginBottom: 8 }} />
          <Skeleton width="70%" />
        </div>
      </div>
    </div>
  );
}

type StateProps = { icon?: IconName; title: string; children?: ReactNode; action?: ReactNode; tone?: 'neutral' | 'error' };

function State({ icon = 'inbox', title, children, action, tone = 'neutral' }: StateProps) {
  return (
    <div className="adm-state" role={tone === 'error' ? 'alert' : undefined}>
      <div className="adm-state-icon" style={tone === 'error' ? { background: '#fde7ea', color: '#b00020' } : undefined}>
        <Icon name={icon} size={22} />
      </div>
      <h3>{title}</h3>
      {children ? <p>{children}</p> : null}
      {action}
    </div>
  );
}

export function EmptyState(props: Omit<StateProps, 'tone'>) {
  return <State {...props} />;
}

export function ErrorState({ title = 'Something went wrong', message, onRetry }: { title?: string; message: string; onRetry?: () => void }) {
  return (
    <State icon="alert" tone="error" title={title}
      action={onRetry ? <button className="adm-btn adm-btn-secondary" onClick={onRetry}>Try again</button> : undefined}>
      {message}
    </State>
  );
}

/** Shows whether the page shows real database data or the demo build's sample data. */
export function DataBadge() {
  return DEMO ? (
    <span className="adm-badge adm-badge-warning" title="Demo build: invented sample data, nothing is saved">
      <span className="adm-dot" /> Sample data
    </span>
  ) : (
    <span className="adm-badge adm-badge-success" title="Real data from the live database">
      <span className="adm-dot" /> Live data
    </span>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="adm-pageheader">
      <div style={{ flex: 1, minWidth: 0 }}>
        <h2>{title}</h2>
        {subtitle ? <p>{subtitle}</p> : null}
      </div>
      {actions}
    </div>
  );
}
