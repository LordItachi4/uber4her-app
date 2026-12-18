// Checks every text / background colour pair the driver app uses against WCAG AA (Task D1).
//   node scripts/check-driver-contrast.mjs
// Normal text needs 4.5:1. Exits with an error if any pair fails.
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/driver/theme.ts', import.meta.url), 'utf8');
const dc = Object.fromEntries([...src.matchAll(/(\w+): '(#[0-9A-Fa-f]{6})'/g)].map((m) => [m[1], m[2]]));

const lum = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// [text, background, where]
const pairs = [
  ['ink', 'page', 'body text'], ['ink', 'card', 'card text'], ['grey', 'page', 'hints'], ['grey', 'card', 'hints on cards'],
  ['ink', 'accent', 'label on green buttons'], ['onDark', 'dark', 'top bar, tab bar, banners'],
  ['onDarkMuted', 'dark', 'inactive tabs, secondary text on dark'], ['accent', 'dark', 'green text on dark, active tab'],
  ['accentText', 'card', 'small green text'], ['accentText', 'accentSoft', 'info notices, good badges'],
  ['warn', 'warnSoft', 'warning notices and badges'], ['danger', 'dangerSoft', 'error notices'], ['danger', 'card', 'danger text'],
  ['#FFFFFF', 'danger', 'label on SOS and danger buttons'], ['ink', 'card', 'secondary buttons'],
];
let failed = 0;
for (const [fg, bg, where] of pairs) {
  const f = dc[fg] ?? fg, b = dc[bg] ?? bg;
  const r = ratio(f, b);
  const ok = r >= 4.5;
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${r.toFixed(2)}:1  ${fg} on ${bg}  (${where})`);
}
if (failed) { console.error(`${failed} pair(s) below 4.5:1`); process.exit(1); }
console.log('All driver colour pairs meet WCAG AA for normal text.');
