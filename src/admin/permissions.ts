// Mirror of admin_role_permissions() in supabase/migrations/011_admin_foundation.sql.
// Used ONLY to hide menu items and buttons. The database checks every request on its own,
// so changing this file can never give anyone more access.

export type AdminRole = 'owner' | 'operations' | 'safety' | 'finance' | 'support';

export type Permission =
  | 'overview.view' | 'live.view' | 'rides.view' | 'rides.cancel' | 'people.view' | 'drivers.review' | 'drivers.suspend'
  | 'users.block' | 'reveal.driver_docs' | 'reveal.contact' | 'safety.view' | 'safety.manage' | 'finance.view'
  | 'finance.mark_paid' | 'analytics.view' | 'notifications.send' | 'settings.pricing' | 'settings.commission'
  | 'admins.manage' | 'audit.view' | 'classic.use';

export const ROLE_LABEL: Record<AdminRole, string> = {
  owner: 'Owner',
  operations: 'Operations',
  safety: 'Safety',
  finance: 'Finance',
  support: 'Support (read-only)',
};

export type NavItem = {
  key: string; // route segment under /admin ('' = overview)
  label: string;
  group: string;
  icon: IconName;
  needs: Permission[]; // any one of these shows the item
  built: boolean; // false = "Coming in a later task"
  task?: string; // which task builds it
};

export type IconName =
  | 'overview' | 'live' | 'rides' | 'passengers' | 'drivers' | 'finance' | 'safety' | 'analytics' | 'notifications'
  | 'settings' | 'admins' | 'tools' | 'menu' | 'lock' | 'alert' | 'inbox' | 'logout' | 'search' | 'back' | 'eye';

// The 11 sections in Benjamen's order, in five groups.
export const NAV: NavItem[] = [
  { key: '', label: 'Overview', group: 'Operate', icon: 'overview', needs: ['overview.view'], built: true },
  { key: 'live', label: 'Live Operations', group: 'Operate', icon: 'live', needs: ['live.view'], built: false, task: 'A7' },
  { key: 'rides', label: 'Rides', group: 'Operate', icon: 'rides', needs: ['rides.view'], built: false, task: 'A5' },
  { key: 'passengers', label: 'Passengers', group: 'People', icon: 'passengers', needs: ['people.view'], built: false, task: 'A6' },
  { key: 'drivers', label: 'Drivers', group: 'People', icon: 'drivers', needs: ['people.view'], built: true, task: 'A3' },
  { key: 'finance', label: 'Payments & Finance', group: 'Money', icon: 'finance', needs: ['finance.view'], built: false, task: 'A8' },
  { key: 'safety', label: 'Safety & Incidents', group: 'Safety', icon: 'safety', needs: ['safety.view'], built: false, task: 'A4' },
  { key: 'analytics', label: 'Analytics & Reports', group: 'Insights', icon: 'analytics', needs: ['analytics.view'], built: false, task: 'A12' },
  { key: 'notifications', label: 'Notifications', group: 'Platform', icon: 'notifications', needs: ['notifications.send'], built: false, task: 'A11' },
  { key: 'settings', label: 'System Settings', group: 'Platform', icon: 'settings', needs: ['settings.pricing', 'settings.commission'], built: false, task: 'A9' },
  { key: 'admins', label: 'Admin Users & Permissions', group: 'Platform', icon: 'admins', needs: ['admins.manage'], built: false, task: 'A10' },
  // Today's admin tools, kept working until the pages above replace them.
  { key: 'classic', label: 'Current admin tools', group: 'Until replaced', icon: 'tools', needs: ['classic.use'], built: true },
];

export function can(perms: readonly string[] | undefined, needs: Permission[]) {
  return needs.some((p) => perms?.includes(p));
}

export function navFor(key: string) {
  return NAV.find((n) => n.key === key);
}
