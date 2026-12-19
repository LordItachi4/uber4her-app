// Builds the web demo (sample data, no backend) as ONE self-contained HTML file.
//   node scripts/build-preview.mjs           -> dist-preview/index.html (private Claude preview, drawn map)
//   node scripts/build-preview.mjs --public  -> dist-public/ (GitHub Pages demo, real OpenStreetMap)
//   node scripts/build-preview.mjs --live    -> dist-live/ (the REAL app on the web, using the Supabase
//                                               project saved in eas.json; served at /uber4her-demo/app/)
import { execSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const isLive = process.argv.includes('--live');
const isPublic = isLive || process.argv.includes('--public');
const BASE = isLive ? '/uber4her-demo/app' : '/uber4her-demo'; // GitHub Pages path
const outDir = isLive ? 'dist-live' : isPublic ? 'dist-public' : 'dist-preview';
const liveEnv = isLive ? JSON.parse(readFileSync('eas.json', 'utf8')).build.production.env : {};
if (isLive && !liveEnv.EXPO_PUBLIC_SUPABASE_URL) throw new Error('No Supabase URL in eas.json');
const exportDir = '/tmp/expo-web-export';

execSync(`npx expo export --platform web --clear --output-dir ${exportDir}`, {
  stdio: 'inherit',
  env: {
    ...process.env,
    ...(isLive ? liveEnv : { EXPO_PUBLIC_DEMO: '1' }),
    CI: '1',
    ...(isPublic ? { EXPO_PUBLIC_REAL_MAP: '1', EXPO_BASE_URL: BASE } : {}),
  },
});

let html = readFileSync(join(exportDir, 'index.html'), 'utf8');
const fontFiles = [];
html = html.replace(/<link rel="icon"[^>]*>/, '');
html = html.replace(/<link rel="preload"[^>]*as="style">/g, '');
html = html.replace(/<link rel="stylesheet" href="([^"]+)">/g, (_m, href) => {
  const file = isPublic && href.startsWith(BASE) ? href.slice(BASE.length) : href;
  return `<style>${readFileSync(join(exportDir, file), 'utf8')}</style>`;
});
html = html.replace(/<script src="([^"]+)" defer><\/script>/g, (_m, src) => {
  const file = isPublic && src.startsWith(BASE) ? src.slice(BASE.length) : src;
  let js = readFileSync(join(exportDir, file), 'utf8');
  // Inline images the bundle refers to by absolute path.
  js = js.replace(/"((?:\/[\w-]+)?\/assets\/[^"]+\.png)"/g, (m, p) => {
    const f = join(exportDir, isPublic && p.startsWith(BASE) ? p.slice(BASE.length) : p);
    return existsSync(f) ? JSON.stringify(`data:image/png;base64,${readFileSync(f).toString('base64')}`) : m;
  });
  // Icon fonts (driver app, @expo/vector-icons): published builds serve the font file next to the page;
  // the single-file private preview inlines it.
  js = js.replace(/"((?:\/[\w-]+)*\/assets\/[^"]+\.ttf)"/g, (m, p) => {
    const rel = isPublic && p.startsWith(BASE) ? p.slice(BASE.length) : p;
    const f = join(exportDir, rel);
    if (!existsSync(f)) return m;
    if (isPublic) {
      fontFiles.push(rel);
      return m;
    }
    return JSON.stringify(`data:font/ttf;base64,${readFileSync(f).toString('base64')}`);
  });
  return `<script>${js.replace(/<\/script/gi, '<\\/script')}</script>`;
});
html = html.replace('<!doctype html>', '<!DOCTYPE html>');
if (isLive) {
  // Lets iPhone users "Add to Home Screen" and open it full screen like an app.
  html = html.replace('<head>', '<head><meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="Women rides"><meta name="apple-mobile-web-app-status-bar-style" content="black">');
}
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'index.html'), html);
for (const rel of fontFiles) {
  mkdirSync(dirname(join(outDir, rel)), { recursive: true });
  copyFileSync(join(exportDir, rel), join(outDir, rel));
}
if (isPublic) {
  // GitHub Pages serves 404.html for screen paths like /uber4her-demo/rider, so reloads keep working.
  // The demo's 404 page also sends reloads of live-app screens back to the live app.
  // A reload of an admin driver, incident or ride page (/app/admin/drivers/<id>, /app/admin/safety/<id>, /app/admin/rides/<id>, /app/admin/passengers/<id>) goes to its list, which opens it.
  const toLive = `<script>if(location.pathname.indexOf('/uber4her-demo/app/')===0&&!${isLive}){var m=location.pathname.match(/^\\/uber4her-demo\\/app\\/admin\\/(drivers|safety|rides|passengers)\\/([0-9a-f-]{36})\\/?$/);location.replace(m?'/uber4her-demo/app/admin/'+m[1]+'/?open='+m[2]:'/uber4her-demo/app/')}</script>`;
  writeFileSync(join(outDir, '404.html'), isLive ? html : html.replace('<head>', '<head>' + toLive));
  writeFileSync(join(outDir, '.nojekyll'), '');
  // GitHub Pages uses only the site's top-level 404.html, which sends every unknown /app/... path to the app's
  // start page. Give each admin and driver address its own copy of the page so links and reloads open the right screen.
  const adminPaths = ['admin', 'admin/sign-in', 'admin/mfa', ...['live', 'rides', 'passengers', 'drivers',
    'finance', 'safety', 'analytics', 'notifications', 'settings', 'admins'].map((k) => `admin/${k}`)];
  // The same for the driver section's screens (Task D1).
  const driverPaths = ['driver', 'driver/apply', 'driver/status', ...['trips', 'earnings', 'insights', 'account'].map((k) => `driver/${k}`)];
  driverPaths.push('driver/safety', 'driver/contacts', 'driver/report', 'share'); // Task D2
  for (const p of [...adminPaths, ...driverPaths]) {
    mkdirSync(join(outDir, p), { recursive: true });
    writeFileSync(join(outDir, p, 'index.html'), html);
  }
}
console.log(`${outDir}/index.html ${(html.length / 1e6).toFixed(2)} MB`);
