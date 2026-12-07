// Builds the web preview (sample data, no backend) as ONE self-contained HTML file:
//   node scripts/build-preview.mjs  ->  dist-preview/index.html
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const out = '/tmp/expo-web-export';
execSync(`npx expo export --platform web --clear --output-dir ${out}`, {
  stdio: 'inherit',
  env: { ...process.env, EXPO_PUBLIC_DEMO: '1', CI: '1' },
});

let html = readFileSync(join(out, 'index.html'), 'utf8');
html = html.replace(/<link rel="icon"[^>]*>/, '');
html = html.replace(/<script src="([^"]+)" defer><\/script>/g, (_m, src) => {
  let js = readFileSync(join(out, src), 'utf8');
  // Inline images the bundle refers to by absolute path.
  js = js.replace(/"(\/assets\/[^"]+\.png)"/g, (m, p) => {
    const f = join(out, p);
    return existsSync(f) ? JSON.stringify(`data:image/png;base64,${readFileSync(f).toString('base64')}`) : m;
  });
  return `<script>${js.replace(/<\/script/gi, '<\\/script')}</script>`;
});
html = html.replace('<!doctype html>', '<!DOCTYPE html>');
mkdirSync('dist-preview', { recursive: true });
writeFileSync('dist-preview/index.html', html);
console.log(`dist-preview/index.html ${(html.length / 1e6).toFixed(2)} MB`);
