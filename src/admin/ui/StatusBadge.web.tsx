// Status pills with a word, never colour alone.
const DRIVER: Record<string, { label: string; tone: string }> = {
  pending: { label: 'Waiting for review', tone: 'warning' },
  approved: { label: 'Approved', tone: 'success' },
  suspended: { label: 'Suspended', tone: 'danger' },
};

export function DriverStatusBadge({ status }: { status: string }) {
  const s = DRIVER[status] ?? { label: status, tone: 'neutral' };
  return <span className={`adm-badge adm-badge-${s.tone}`}>{s.label}</span>;
}

export function Badge({ tone, children }: { tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral'; children: React.ReactNode }) {
  return <span className={`adm-badge adm-badge-${tone}`}>{children}</span>;
}

const INCIDENT: Record<string, { label: string; tone: string }> = {
  open: { label: 'Open', tone: 'danger' },
  in_progress: { label: 'In progress', tone: 'warning' },
  closed: { label: 'Closed', tone: 'neutral' },
};

export function IncidentStatusBadge({ status }: { status: string }) {
  const s = INCIDENT[status] ?? { label: status, tone: 'neutral' };
  return <span className={`adm-badge adm-badge-${s.tone}`}>{s.label}</span>;
}
