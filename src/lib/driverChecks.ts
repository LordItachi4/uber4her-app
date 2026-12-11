// Driver identity and safety checks, shared by the app and the demo backend.
// The database enforces the same rules (supabase/migrations/005 and 006).
import type { Driver } from './types';

export const MIN_DRIVER_AGE = 21;
export const CLEARANCE_MAX_MONTHS = 6;

// Date of birth from a Namibian ID number (first 6 digits are YYMMDD). Null if not valid.
export function idBirthDate(id: string | null | undefined): Date | null {
  if (!id || !/^\d{11}$/.test(id)) return null;
  const yy = Number(id.slice(0, 2));
  const mm = Number(id.slice(2, 4));
  const dd = Number(id.slice(4, 6));
  const year = yy > new Date().getFullYear() % 100 ? 1900 + yy : 2000 + yy;
  const d = new Date(Date.UTC(year, mm - 1, dd));
  return d.getUTCMonth() === mm - 1 && d.getUTCDate() === dd ? d : null;
}

export function ageOn(born: Date, on = new Date()) {
  let age = on.getUTCFullYear() - born.getUTCFullYear();
  const m = on.getUTCMonth() - born.getUTCMonth();
  if (m < 0 || (m === 0 && on.getUTCDate() < born.getUTCDate())) age--;
  return age;
}

const today = () => new Date().toISOString().slice(0, 10);
function monthsAgo(n: number) {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() - n);
  return d.toISOString().slice(0, 10);
}

export function clearanceTooOld(date: string | null | undefined) {
  return !date || date < monthsAgo(CLEARANCE_MAX_MONTHS);
}

// Reasons an admin cannot approve this driver yet. Empty means she can be approved.
export function approvalProblems(d: Partial<Driver>): string[] {
  const out: string[] = [];
  const t = today();
  if (!d.selfie_path) out.push('No selfie yet');
  const born = idBirthDate(d.id_number);
  if (!born) out.push('ID number missing or not valid');
  else if (ageOn(born) < MIN_DRIVER_AGE) out.push(`Under ${MIN_DRIVER_AGE} (from her ID number)`);
  if (!d.licence_expiry || d.licence_expiry < t) out.push("Driver's licence missing or expired");
  for (const [k, label] of [
    ['permit_expiry', 'Permit'],
    ['prdp_expiry', 'PrDP'],
    ['roadworthy_expiry', 'Roadworthy'],
    ['insurance_expiry', 'Insurance'],
  ] as const)
    if (!d[k] || String(d[k]) < t) out.push(`${label} expired`);
  if (clearanceTooOld(d.police_clearance_date)) out.push(`Police clearance older than ${CLEARANCE_MAX_MONTHS} months`);
  return out;
}

export const normalPlate = (p: string | null | undefined) => (p ?? '').replace(/\s/g, '').toUpperCase();
