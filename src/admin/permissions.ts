// Mirror of admin_role_permissions() in supabase/migrations/011_admin_foundation.sql.
// Used ONLY to hide menu items and buttons. The database checks every request on its own,
// so changing this file can never give anyone more access.

export type AdminRole = 'owner' | 'operations' | 'safety' | 'finance' | 'support';

export type Permission =
  | 'overview.view' | 'live.view' | 'rides.view' | 'rides.cancel' | 'people.view' | 'drivers.review' | 'drivers.suspend'
  | 'users.block' | 'reveal.driver_docs' | 'reveal.contact' | 'safety.view' | 'safety.manage' | 'finance.view'
  | 'finance.mark_paid' | 'analytics.view' | 'notifications.send' | 'settings.pricing' | 'settings.commission'
  | 'admins.manage' | 'audit.view';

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
  { key: 'live', label: 'Live Operations', group: 'Operate', icon: 'live', needs: ['live.view'], built: true, task: 'A7' },
  { key: 'rides', label: 'Rides', group: 'Operate', icon: 'rides', needs: ['rides.view'], built: true, task: 'A5' },
  { key: 'passengers', label: 'Passengers', group: 'People', icon: 'passengers', needs: ['people.view'], built: true, task: 'A6' },
  { key: 'drivers', label: 'Drivers', group: 'People', icon: 'drivers', needs: ['people.view'], built: true, task: 'A3' },
  { key: 'finance', label: 'Payments & Finance', group: 'Money', icon: 'finance', needs: ['finance.view'], built: true, task: 'A8' },
  { key: 'safety', label: 'Safety & Incidents', group: 'Safety', icon: 'safety', needs: ['safety.view'], built: true, task: 'A4' },
  { key: 'analytics', label: 'Analytics & Reports', group: 'Insights', icon: 'analytics', needs: ['analytics.view'], built: false, task: 'A12' },
  { key: 'notifications', label: 'Notifications', group: 'Platform', icon: 'notifications', needs: ['notifications.send'], built: false, task: 'A11' },
  { key: 'settings', label: 'System Settings', group: 'Platform', icon: 'settings', needs: ['settings.pricing', 'settings.commission'], built: true, task: 'A9' },
  { key: 'admins', label: 'Admin Users & Permissions', group: 'Platform', icon: 'admins', needs: ['admins.manage', 'audit.view'], built: true, task: 'A10' },
];

// Mirror of admin_role_permissions() (019_admin_settings.sql), for the Roles tab only. The database is the source of truth.
export const ROLE_PERMISSIONS: Record<AdminRole, Permission[]> = {
  owner: ['overview.view', 'live.view', 'rides.view', 'rides.cancel', 'people.view', 'drivers.review', 'drivers.suspend',
    'users.block', 'reveal.driver_docs', 'reveal.contact', 'safety.view', 'safety.manage', 'finance.view',
    'finance.mark_paid', 'analytics.view', 'notifications.send', 'settings.pricing', 'settings.commission',
    'admins.manage', 'audit.view'],
  operations: ['overview.view', 'live.view', 'rides.view', 'rides.cancel', 'people.view', 'drivers.review', 'drivers.suspend',
    'users.block', 'reveal.driver_docs', 'safety.view', 'analytics.view', 'notifications.send', 'settings.pricing'],
  safety: ['overview.view', 'live.view', 'rides.view', 'rides.cancel', 'people.view', 'drivers.suspend', 'reveal.contact',
    'safety.view', 'safety.manage', 'analytics.view'],
  finance: ['overview.view', 'live.view', 'rides.view', 'finance.view', 'finance.mark_paid', 'settings.commission', 'analytics.view'],
  support: ['overview.view', 'live.view', 'rides.view', 'people.view', 'analytics.view'],
};

export const ROLE_SUMMARY: Record<AdminRole, string> = {
  owner: 'Everything, including adding admins, changing roles and reading the audit log.',
  operations: 'Day-to-day running: rides, drivers, passengers, prices. Cannot see contact numbers or money.',
  safety: 'SOS alerts and reports, contact numbers when needed, suspending drivers.',
  finance: 'Trip value, commission, marking trips paid, the commission rate.',
  support: 'Looks only. Sees rides, passengers and drivers but cannot change anything.',
};

// Plain-words names for the Roles tab, grouped like the menu.
export const PERMISSION_GROUPS: { title: string; items: { key: Permission; label: string }[] }[] = [
  { title: 'Operate', items: [
    { key: 'overview.view', label: 'See the Overview' },
    { key: 'live.view', label: 'See Live Operations' },
    { key: 'rides.view', label: 'See rides' },
    { key: 'rides.cancel', label: 'Cancel a ride' },
  ] },
  { title: 'People', items: [
    { key: 'people.view', label: 'See passengers and drivers' },
    { key: 'drivers.review', label: 'Approve driver applications' },
    { key: 'drivers.suspend', label: 'Suspend a driver' },
    { key: 'users.block', label: 'Block a passenger' },
    { key: 'reveal.driver_docs', label: 'Show a driver\'s ID number' },
    { key: 'reveal.contact', label: 'Show phone numbers' },
  ] },
  { title: 'Safety', items: [
    { key: 'safety.view', label: 'See SOS alerts and reports' },
    { key: 'safety.manage', label: 'Handle and close incidents' },
  ] },
  { title: 'Money', items: [
    { key: 'finance.view', label: 'See trip value and commission' },
    { key: 'finance.mark_paid', label: 'Mark trips paid' },
  ] },
  { title: 'Platform', items: [
    { key: 'analytics.view', label: 'See Analytics & Reports' },
    { key: 'notifications.send', label: 'Send notifications' },
    { key: 'settings.pricing', label: 'Change prices and rules' },
    { key: 'settings.commission', label: 'Change the commission' },
    { key: 'admins.manage', label: 'Add admins and change their access' },
    { key: 'audit.view', label: 'Read and download the audit log' },
  ] },
];

export function can(perms: readonly string[] | undefined, needs: Permission[]) {
  return needs.some((p) => perms?.includes(p));
}

export function navFor(key: string) {
  return NAV.find((n) => n.key === key);
}
