// Builds the web demo (sample data, no backend) as ONE self-contained HTML file.
//   node scripts/build-preview.mjs           -> dist-preview/index.html (private Claude preview, drawn map)
//   node scripts/build-preview.mjs --public  -> dist-public/ (GitHub Pages demo, real OpenStreetMap)
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const isPublic = process.argv.includes('--public');
const BASE = '/uber4her-demo'; // GitHub Pages path of the public demo repo
const outDir = isPublic ? 'dist-public' : 'dist-preview';
const exportDir = '/tmp/expo-web-export';

execSync(`npx expo export --platform web --clear --output-dir ${exportDir}`, {
  stdio: 'inherit',
  env: {
    ...process.env,
    EXPO_PUBLIC_DEMO: '1',
    CI: '1',
    ...(isPublic ? { EXPO_PUBLIC_REAL_MAP: '1', EXPO_BASE_URL: BASE } : {}),
  },
});

let html = readFileSync(join(exportDir, 'index.html'), 'utf8');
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
  return `<script>${js.replace(/<\/script/gi, '<\\/script')}</script>`;
});
html = html.replace('<!doctype html>', '<!DOCTYPE html>');
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'index.html'), html);
if (isPublic) {
  // GitHub Pages serves 404.html for screen paths like /uber4her-demo/rider, so reloads keep working.
  writeFileSync(join(outDir, '404.html'), html);
  writeFileSync(join(outDir, '.nojekyll'), '');
}
console.log(`${outDir}/index.html ${(html.length / 1e6).toFixed(2)} MB`);
