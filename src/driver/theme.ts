// Driver app design tokens (Task D1). Approved in the "Driver app proposal" doc, 18 Dec 2026.
//
// Contrast (WCAG 2.1, checked by scripts/check-driver-contrast.mjs):
// * The accent green #16A36A is too light for white or small text on the page (3.0:1), so green
//   buttons carry ink (black) labels (5.8:1), and small green text on light backgrounds uses accentText.
// * Every text colour below is at least 4.5:1 on the background it is used on.
export const dc = {
  dark: '#192923', // top bar, tab bar, full-width trip and status banners
  page: '#F8F8F4', // page background
  card: '#FFFFFF',
  ink: '#111111', // main text and labels on green buttons
  accent: '#16A36A', // primary button fill, online ring, selected tab
  accentText: '#0E7A4E', // small green text on light backgrounds
  accentSoft: '#E3F4EC', // light green panel behind accentText
  grey: '#5F6368', // secondary text
  line: '#DCDDD5', // borders and dividers
  danger: '#C62828', // SOS, cancel, expired
  dangerSoft: '#FCE8E8',
  warn: '#7A4300', // text on warnSoft
  warnSoft: '#FFF1DB',
  onDark: '#F8F8F4', // text on dark
  onDarkMuted: '#B9C4BE', // secondary text on dark
} as const;

export const type = { small: 13, body: 15, large: 17, title: 22, money: 28 } as const;
export const space = { xs: 4, s: 8, m: 12, l: 16, xl: 24, xxl: 32 } as const;
export const radius = 12;
/** Smallest touch target, and the height of the main action buttons. */
export const touch = { min: 48, main: 56 } as const;
