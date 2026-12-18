// Proves the downloadable app (Android/iOS) contains no admin dashboard, and the web build does.
//   node scripts/check-no-admin-in-app.mjs
// It bundles the app for each platform and searches the bundle for text that exists only in admin screens.
// Admin screens are .web.tsx files; the phone app gets src/admin/NativeStub.tsx instead (Task A1).
import { execSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ADMIN_ONLY = [
  'adm-sidebar', // dashboard stylesheet
  'Set up your authenticator', // MFA screen
  'No data for this period', // overview charts
  'Restore this version', // settings history
  'Talk to a driver here before suspending her', // drivers low-rating tab
  'Search by booking code or name', // safety list
  'Nobody has taken this SOS on yet', // incident page
  'Search by booking code, rider or driver', // rides list
  'not sent to their phones', // ride page cancel
  'Search by name or phone number', // passengers list
  'Keep her active', // passenger block dialog
  'Cannot be approved yet', // driver page
  'Search by name, number plate or permit number', // drivers list
  'How do you know it was paid?', // finance mark-paid dialog
  'Driver statements', // finance page
  'Nothing on the map right now', // live operations
  'Show her ride', // live operations drawer
  'Search admins by name or email', // admin users list
  'Search reasons or IDs in the audit log', // audit log
  'What they will see', // notifications compose
  'Busiest pickup areas', // analytics demand
];

function bundleText(platform) {
  const out = `/tmp/admin-check-${platform}`;
  execSync(`npx expo export --platform ${platform} --output-dir ${out} --clear`, { stdio: 'ignore', env: { ...process.env, CI: '1' } });
  const files = [];
  const walk = (d) => readdirSync(d).forEach((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : files.push(join(d, f))));
  walk(join(out, '_expo'));
  return files.filter((f) => /\.(js|hbc)$/.test(f)).map((f) => readFileSync(f, 'latin1')).join('\n');
}

let failed = false;
for (const platform of ['android', 'ios', 'web']) {
  const text = bundleText(platform);
  const found = ADMIN_ONLY.filter((s) => text.includes(s));
  if (platform === 'web') {
    const missing = ADMIN_ONLY.filter((s) => !text.includes(s));
    console.log(`web: ${missing.length ? `MISSING admin text: ${missing.join(', ')}` : 'admin dashboard included'}`);
    if (missing.length) failed = true;
  } else {
    console.log(`${platform}: ${found.length ? `ADMIN CODE FOUND: ${found.join(', ')}` : 'no admin code'}`);
    if (found.length) failed = true;
    if (!text.includes('Admin tools are on the web dashboard')) {
      console.log(`${platform}: missing the "use the web dashboard" message`);
      failed = true;
    }
  }
}
if (failed) process.exit(1);
console.log('OK: the downloadable app has no admin dashboard.');
