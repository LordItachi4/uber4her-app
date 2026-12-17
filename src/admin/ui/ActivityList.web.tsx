// Latest events across the service. Text comes from the database already reduced to ride codes,
// areas and first names (admin_recent_activity in 012_admin_overview.sql).
import type { Activity } from '../api';
import { timeAgo } from '../format';
import type { IconName } from '../permissions';
import { Icon } from './Icons.web';

function iconFor(kind: string): { icon: IconName; color?: string; bg?: string } {
  if (kind === 'incident.sos') return { icon: 'safety', color: '#b00020', bg: '#fde7ea' };
  if (kind.startsWith('incident.')) return { icon: 'alert', color: '#8a4b00', bg: '#fff4e0' };
  if (kind === 'ride.cancelled') return { icon: 'rides', color: '#c46a1b', bg: '#fff4e0' };
  if (kind === 'ride.completed') return { icon: 'rides', color: '#1f6b3a', bg: '#e5f0e7' };
  if (kind.startsWith('ride.')) return { icon: 'rides' };
  if (kind.startsWith('driver.')) return { icon: 'drivers', color: '#2f5d8a', bg: '#e8eff6' };
  if (kind.startsWith('admin.')) return { icon: 'lock' };
  return { icon: 'inbox' };
}

export function ActivityList({ items }: { items: Activity[] }) {
  return (
    <ul className="adm-activity">
      {items.map((a, i) => {
        const ic = iconFor(a.kind);
        return (
          <li key={`${a.kind}-${a.ref_id}-${a.at}-${i}`}>
            <span className="adm-act-icon" style={ic.bg ? { background: ic.bg, color: ic.color } : undefined}><Icon name={ic.icon} size={15} /></span>
            <span style={{ minWidth: 0 }}>
              <span className="adm-act-title" style={{ display: 'block' }}>{a.title}</span>
              <span className="adm-act-meta">{[a.detail, timeAgo(a.at)].filter(Boolean).join(' · ')}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
