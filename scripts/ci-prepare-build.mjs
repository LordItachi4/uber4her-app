// Fills the app's connection settings into eas.json and app.json just before an Android build.
// Used by .github/workflows/android-build.yml. The values come from GitHub repository secrets,
// so nobody has to edit code: add the secrets and the next build picks them up.
//
//   EXPO_PUBLIC_SUPABASE_URL       e.g. https://abcdxyz.supabase.co
//   EXPO_PUBLIC_SUPABASE_ANON_KEY  the anon / publishable key (safe to ship in the app)
//   EAS_PROJECT_ID                 the Expo project ID (a UUID)
import { readFileSync, writeFileSync } from 'node:fs';

const url = (process.env.EXPO_PUBLIC_SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
const key = (process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '').trim();
const projectId = (process.env.EAS_PROJECT_ID ?? '').trim();

const problems = [];
if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url)) problems.push('EXPO_PUBLIC_SUPABASE_URL should look like https://abcdxyz.supabase.co');
if (!(key.startsWith('eyJ') || key.startsWith('sb_publishable_'))) problems.push('EXPO_PUBLIC_SUPABASE_ANON_KEY should start with "eyJ" (anon key) or "sb_publishable_" (publishable key). Never use the service_role / secret key.');
if (key.startsWith('sb_secret_') || /service_role/.test(Buffer.from(key.split('.')[1] ?? '', 'base64').toString()))
  problems.push('That is the SECRET service_role key. Remove it from GitHub now and use the anon / publishable key instead.');
if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(projectId)) problems.push('EAS_PROJECT_ID should be a UUID like 1a2b3c4d-1234-5678-9abc-1234567890ab');
if (problems.length) {
  console.error('Build settings are not ready:\n- ' + problems.join('\n- '));
  process.exit(1);
}

const eas = JSON.parse(readFileSync('eas.json', 'utf8'));
for (const profile of ['preview', 'production'])
  if (eas.build[profile]) eas.build[profile].env = { ...(eas.build[profile].env ?? {}), EXPO_PUBLIC_SUPABASE_URL: url, EXPO_PUBLIC_SUPABASE_ANON_KEY: key };
writeFileSync('eas.json', JSON.stringify(eas, null, 2) + '\n');

const app = JSON.parse(readFileSync('app.json', 'utf8'));
app.expo.extra = { ...(app.expo.extra ?? {}), eas: { ...(app.expo.extra?.eas ?? {}), projectId } };
writeFileSync('app.json', JSON.stringify(app, null, 2) + '\n');
console.log('Build settings filled in for Supabase project', url.replace('https://', '').split('.')[0]);
