// Number, money and time formats for the dashboard. Windhoek is UTC+2 all year (no daylight saving).
export const TZ = 'Africa/Windhoek';
const WINDHOEK_OFFSET_MS = 2 * 60 * 60 * 1000;

export const num = (n: number | null | undefined) => (n == null ? '–' : new Intl.NumberFormat('en-US').format(n));
export const money = (n: number | null | undefined) =>
  n == null ? '–' : `N$${new Intl.NumberFormat('en-US', n >= 1000 || Number.isInteger(n) ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)}`;
export const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '–');

export function timeAgo(iso: string, now = Date.now()) {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: TZ });
}

export const dayLabel = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: TZ });
export const hourLabel = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: TZ });

export type PeriodKey = 'today' | '7d' | '30d';
export const PERIODS: { key: PeriodKey; label: string; long: string }[] = [
  { key: 'today', label: 'Today', long: 'today' },
  { key: '7d', label: '7 days', long: 'in the last 7 days' },
  { key: '30d', label: '30 days', long: 'in the last 30 days' },
];

/** [from, to) for a period: from midnight Windhoek time (today, or 6 / 29 days earlier) until now. */
export function periodRange(key: PeriodKey, now = new Date()): { from: Date; to: Date } {
  const local = new Date(now.getTime() + WINDHOEK_OFFSET_MS);
  const midnightLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  const days = key === 'today' ? 0 : key === '7d' ? 6 : 29;
  return { from: new Date(midnightLocal - WINDHOEK_OFFSET_MS - days * 86400000), to: now };
}

/** 17 Dec 2026 (Windhoek time). For dates-only values like "2027-06-30" no time zone shift is applied. */
export function fullDate(v: string | null | undefined) {
  if (!v) return '–';
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(v);
  return new Date(dateOnly ? `${v}T12:00:00Z` : v).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: dateOnly ? 'UTC' : TZ });
}
export const dateTime = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: TZ });
