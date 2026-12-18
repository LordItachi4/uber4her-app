// Design tokens for the admin dashboard (see the "Design system" section of the admin proposal).
// Brand colours come from src/components/ui.tsx so the dashboard and the app stay one brand.
import { colors as app } from '../components/ui';

export const t = {
  sidebar: '#23292e',
  sidebarHover: '#2f363c',
  sidebarActive: '#364049',
  sidebarText: '#c9d1cc',
  sidebarMuted: '#8c9690',
  bg: app.bg, // #f4f6f3
  card: app.card,
  line: app.line, // #dde3de
  ink: app.ink, // #2b3035
  muted: app.muted, // #5f676e
  primary: app.accent, // #1f6b3a
  primaryHover: '#185a30',
  primarySoft: app.accentSoft,
  success: '#1d7a46',
  successBg: app.accentSoft,
  warning: app.warn,
  warningBg: app.warnBg,
  danger: app.danger,
  dangerBg: '#fde7ea',
  info: '#2f5d8a',
  infoBg: '#e8eff6',
  // Chart series (validated for colour-blind separation with the dataviz palette checker). Grey = context only.
  chartCompleted: '#1f6b3a',
  chartCancelled: '#c46a1b',
  chartOpen: '#c9d1cc',
  chartBlue: '#2f6db5', // second series next to green or orange (checked with the palette validator)
  font: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  sidebarWidth: 256,
  railWidth: 64,
  topbar: 56,
} as const;

// One stylesheet for the whole dashboard. Class names start with "adm-" so they never clash with the app.
// Media queries: >= 1280 px full sidebar, 768-1279 px icon rail, < 768 px drawer.
export const ADMIN_CSS = `
.adm-root { display:flex; flex:1; min-height:100%; height:100%; background:${t.bg}; color:${t.ink}; font-family:${t.font};
  font-size:14px; line-height:1.5; -webkit-font-smoothing:antialiased; }
.adm-root *, .adm-root *::before, .adm-root *::after { box-sizing:border-box; }
:where(.adm-root) button, :where(.adm-root) input { font:inherit; color:inherit; }
.adm-num { font-variant-numeric: tabular-nums; }
:where(.adm-root) :focus-visible { outline:2px solid ${t.primary}; outline-offset:2px; border-radius:6px; }

.adm-sidebar { width:${t.sidebarWidth}px; flex-shrink:0; background:${t.sidebar}; color:${t.sidebarText}; display:flex; flex-direction:column;
  height:100%; overflow-y:auto; transition:transform 200ms ease-out; }
.adm-brand { height:${t.topbar}px; display:flex; align-items:center; gap:10px; padding:0 20px; color:#fff; font-weight:600; font-size:15px;
  border-bottom:1px solid #2f363c; white-space:nowrap; }
.adm-brand-mark { width:28px; height:28px; border-radius:6px; background:${t.primary}; display:flex; align-items:center; justify-content:center;
  font-size:13px; flex-shrink:0; }
.adm-nav { padding:12px 0 24px; }
.adm-group { padding:16px 20px 6px; font-size:11px; font-weight:600; letter-spacing:.06em; text-transform:uppercase; color:${t.sidebarMuted}; }
.adm-navitem { display:flex; align-items:center; gap:12px; height:40px; padding:0 20px; color:${t.sidebarText}; text-decoration:none;
  border-left:3px solid transparent; transition:background 150ms ease-out, color 150ms ease-out; white-space:nowrap; cursor:pointer; }
.adm-navitem:hover { background:${t.sidebarHover}; color:#fff; }
.adm-navitem[aria-current="page"] { background:${t.sidebarActive}; color:#fff; border-left-color:${t.primary}; font-weight:500; }
.adm-navitem svg { flex-shrink:0; }
.adm-navlabel { overflow:hidden; text-overflow:ellipsis; }
.adm-navitem .adm-soon { margin-left:auto; font-size:11px; color:${t.sidebarMuted}; }

.adm-main { flex:1; display:flex; flex-direction:column; min-width:0; height:100%; }
.adm-topbar { height:${t.topbar}px; flex-shrink:0; background:${t.card}; border-bottom:1px solid ${t.line}; display:flex; align-items:center;
  gap:16px; padding:0 32px; }
.adm-topbar h1 { font-size:16px; font-weight:600; margin:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.adm-spacer { flex:1; }
.adm-content { flex:1; overflow-y:auto; }
.adm-page { max-width:1440px; margin:0 auto; padding:32px; }
.adm-btn.adm-menu-btn { display:none; }

.adm-pageheader { display:flex; align-items:flex-end; gap:16px; margin-bottom:24px; }
.adm-pageheader h2 { font-size:24px; font-weight:600; margin:0; line-height:1.25; }
.adm-pageheader p { margin:4px 0 0; color:${t.muted}; }

.adm-card { background:${t.card}; border:1px solid ${t.line}; border-radius:8px; padding:20px; }
.adm-card h3 { font-size:16px; font-weight:600; margin:0 0 8px; }
.adm-grid { display:grid; grid-template-columns:repeat(12, minmax(0,1fr)); gap:24px; }

.adm-btn { display:inline-flex; align-items:center; justify-content:center; gap:8px; height:36px; padding:0 14px; border-radius:6px;
  border:1px solid transparent; font-weight:500; cursor:pointer; transition:background 150ms ease-out, border-color 150ms ease-out;
  text-decoration:none; white-space:nowrap; }
.adm-btn:disabled { opacity:.55; cursor:not-allowed; }
.adm-btn-primary { background:${t.primary}; color:#fff; }
.adm-btn-primary:hover:not(:disabled) { background:${t.primaryHover}; }
.adm-btn-secondary { background:${t.card}; color:${t.ink}; border-color:${t.line}; }
.adm-btn-secondary:hover:not(:disabled) { background:${t.bg}; }
.adm-btn-danger { background:${t.danger}; color:#fff; }
.adm-btn-ghost { background:transparent; color:${t.ink}; }
.adm-btn-ghost:hover { background:${t.bg}; }
.adm-btn-block { width:100%; height:40px; }

.adm-field { display:flex; flex-direction:column; gap:6px; margin-bottom:16px; }
.adm-field label { font-size:13px; font-weight:500; }
.adm-input { height:40px; border:1px solid ${t.line}; border-radius:6px; padding:0 12px; background:#fff; font-size:14px;
  transition:border-color 150ms ease-out; }
.adm-input:focus { border-color:${t.primary}; outline:none; box-shadow:0 0 0 3px ${t.primarySoft}; }
.adm-input[aria-invalid="true"] { border-color:${t.danger}; }
.adm-field-error { font-size:13px; color:${t.danger}; }
.adm-field-hint { font-size:13px; color:${t.muted}; }
.adm-code { letter-spacing:.4em; font-size:20px; text-align:center; font-variant-numeric:tabular-nums; }

.adm-badge { display:inline-flex; align-items:center; gap:6px; height:24px; padding:0 10px; border-radius:999px; font-size:12px; font-weight:500;
  white-space:nowrap; }
.adm-badge-success { background:${t.successBg}; color:${t.success}; }
.adm-badge-warning { background:${t.warningBg}; color:${t.warning}; }
.adm-badge-danger { background:${t.dangerBg}; color:${t.danger}; }
.adm-badge-info { background:${t.infoBg}; color:${t.info}; }
.adm-badge-neutral { background:${t.bg}; color:${t.muted}; border:1px solid ${t.line}; }
.adm-dot { width:6px; height:6px; border-radius:50%; background:currentColor; }

.adm-alert { border-radius:6px; padding:12px 14px; margin-bottom:16px; font-size:14px; }
.adm-alert-error { background:${t.dangerBg}; color:${t.danger}; }
.adm-alert-info { background:${t.infoBg}; color:${t.info}; }
.adm-alert-warning { background:${t.warningBg}; color:${t.warning}; }

.adm-state { display:flex; flex-direction:column; align-items:center; justify-content:center; text-align:center; padding:48px 24px; gap:8px; }
.adm-state h3 { margin:0; font-size:16px; font-weight:600; }
.adm-state p { margin:0 0 8px; color:${t.muted}; max-width:440px; }
.adm-state-icon { width:44px; height:44px; border-radius:50%; display:flex; align-items:center; justify-content:center; margin-bottom:4px;
  background:${t.bg}; color:${t.muted}; }

.adm-skel { background:linear-gradient(90deg, #eceeeb 0%, #f6f7f5 50%, #eceeeb 100%); background-size:200% 100%;
  animation:adm-shimmer 1.2s ease-in-out infinite; border-radius:6px; }
@keyframes adm-shimmer { from { background-position:200% 0; } to { background-position:-200% 0; } }

.adm-center { min-height:100%; display:flex; align-items:center; justify-content:center; padding:32px 16px; flex:1; background:${t.bg}; }
.adm-authcard { width:100%; max-width:400px; }
.adm-authcard .adm-card { padding:32px; }

.adm-userbtn { display:flex; align-items:center; gap:10px; background:none; border:0; padding:4px 8px; border-radius:6px; cursor:pointer; }
.adm-userbtn:hover { background:${t.bg}; }
.adm-avatar { width:32px; height:32px; border-radius:50%; background:${t.primarySoft}; color:${t.primary}; display:flex; align-items:center;
  justify-content:center; font-weight:600; font-size:13px; flex-shrink:0; }
.adm-popover { position:absolute; right:0; top:44px; min-width:220px; background:#fff; border:1px solid ${t.line}; border-radius:8px;
  box-shadow:0 8px 24px rgba(35,41,46,.12); padding:8px; z-index:30; animation:adm-fade 150ms ease-out; }
.adm-popover .adm-btn { width:100%; justify-content:flex-start; }

.adm-overlay { position:fixed; inset:0; background:rgba(35,41,46,.45); z-index:40; display:flex; align-items:center; justify-content:center;
  padding:16px; animation:adm-fade 200ms ease-out; }
.adm-dialog { background:#fff; border-radius:8px; width:100%; max-width:440px; padding:24px; box-shadow:0 16px 48px rgba(35,41,46,.24);
  animation:adm-rise 200ms ease-out; }
.adm-dialog h3 { margin:0 0 8px; font-size:18px; font-weight:600; }
.adm-dialog p { margin:0 0 16px; color:${t.muted}; }
.adm-dialog-actions { display:flex; justify-content:flex-end; gap:8px; margin-top:8px; }
@keyframes adm-fade { from { opacity:0; } to { opacity:1; } }
@keyframes adm-rise { from { opacity:0; transform:translateY(8px); } to { opacity:1; transform:none; } }

.adm-qr { display:flex; justify-content:center; padding:12px; border:1px solid ${t.line}; border-radius:8px; margin:12px 0; background:#fff; }
.adm-qr img { width:180px; height:180px; }
.adm-secret { font-family:ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size:13px; word-break:break-all; background:${t.bg};
  border-radius:6px; padding:8px 10px; }
.adm-steps { margin:0 0 16px; padding-left:20px; color:${t.muted}; }
.adm-steps li { margin-bottom:4px; }

.adm-kpis { display:grid; grid-template-columns:repeat(4, minmax(0,1fr)); gap:16px; margin-bottom:24px; }
.adm-kpi { background:${t.card}; border:1px solid ${t.line}; border-radius:8px; padding:16px 20px; display:flex; flex-direction:column; gap:6px;
  min-height:112px; text-decoration:none; color:inherit; transition:border-color 150ms ease-out; }
a.adm-kpi:hover { border-color:${t.primary}; }
.adm-kpi-label { font-size:13px; color:${t.muted}; display:flex; align-items:center; gap:6px; }
.adm-kpi-value { font-size:30px; font-weight:600; line-height:1.15; font-variant-numeric:tabular-nums; letter-spacing:-.01em; }
.adm-kpi-sub { font-size:13px; color:${t.muted}; }
.adm-kpi-alert .adm-kpi-value { color:${t.danger}; }
.adm-kpi-error { font-size:13px; color:${t.danger}; }

.adm-seg { display:inline-flex; border:1px solid ${t.line}; border-radius:6px; overflow:hidden; background:#fff; }
.adm-seg button { border:0; background:transparent; padding:0 14px; height:34px; cursor:pointer; font-weight:500; color:${t.muted};
  transition:background 150ms ease-out, color 150ms ease-out; }
.adm-seg button + button { border-left:1px solid ${t.line}; }
.adm-seg button[aria-pressed="true"] { background:${t.primarySoft}; color:${t.primary}; }

.adm-row2 { display:grid; grid-template-columns:minmax(0,2fr) minmax(0,1fr); gap:24px; margin-bottom:24px; }
.adm-cardhead { display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:12px; }
.adm-cardhead h3 { margin:0; flex:1 1 auto; white-space:nowrap; }
.adm-cardsub { font-size:13px; color:${t.muted}; margin:-8px 0 12px; }
.adm-legend { display:flex; gap:16px; font-size:13px; color:${t.muted}; flex-wrap:wrap; }
.adm-legend span { display:inline-flex; align-items:center; gap:6px; }
.adm-swatch { width:10px; height:10px; border-radius:2px; display:inline-block; }
.adm-chart { position:relative; }
.adm-chart svg { display:block; width:100%; overflow:visible; }
.adm-axis { font-size:11px; fill:${t.muted}; font-variant-numeric:tabular-nums; }
.adm-tip { position:absolute; pointer-events:none; background:${t.ink}; color:#fff; font-size:12px; padding:8px 10px; border-radius:6px;
  white-space:nowrap; transform:translate(-50%, calc(-100% - 10px)); z-index:5; line-height:1.5; }
.adm-tip b { font-weight:600; }
.adm-linkbtn { background:none; border:0; padding:0; color:${t.primary}; cursor:pointer; font-size:13px; font-weight:500; }
.adm-table { width:100%; border-collapse:collapse; font-size:13px; font-variant-numeric:tabular-nums; }
.adm-table th, .adm-table td { text-align:right; padding:6px 8px; border-bottom:1px solid ${t.line}; }
.adm-table th:first-child, .adm-table td:first-child { text-align:left; }
.adm-table th { color:${t.muted}; font-weight:500; }

.adm-activity { list-style:none; margin:0; padding:0; }
.adm-activity li { display:flex; gap:12px; padding:10px 0; border-bottom:1px solid ${t.line}; }
.adm-activity li:last-child { border-bottom:0; }
.adm-act-icon { width:28px; height:28px; border-radius:50%; flex-shrink:0; display:flex; align-items:center; justify-content:center;
  background:${t.bg}; color:${t.muted}; }
.adm-act-title { font-weight:500; }
.adm-act-meta { font-size:12px; color:${t.muted}; }
.adm-scroll { max-height:420px; overflow-y:auto; }

.adm-heat-wrap { overflow-x:auto; }
.adm-heat { position:relative; min-width:520px; display:flex; flex-direction:column; gap:2px; }
.adm-heat-row { display:grid; grid-template-columns:36px repeat(24, minmax(0,1fr)); gap:2px; align-items:center; }
.adm-heat-cell { height:22px; border-radius:3px; }
.adm-heat-day, .adm-heat-hour { font-size:11px; color:${t.muted}; font-variant-numeric:tabular-nums; }
.adm-heat-scale { display:inline-flex; align-items:center; gap:3px !important; }
.adm-two { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:24px; margin-bottom:24px; }
.adm-bars td { vertical-align:middle; }
.adm-bar-track { background:${t.bg}; border-radius:4px; height:8px; min-width:60px; }
.adm-bar-fill { height:8px; border-radius:4px; background:${t.primary}; }
.adm-bar-other .adm-bar-fill { background:${t.chartOpen}; }
.adm-split { display:flex; gap:2px; height:16px; border-radius:4px; overflow:hidden; margin:8px 0 12px; }
.adm-split > span { display:block; height:100%; }
.adm-locked { display:flex; gap:10px; align-items:center; color:${t.muted}; font-size:13px; }

@media (max-width:1279px) { .adm-kpis { grid-template-columns:repeat(2, minmax(0,1fr)); } .adm-row2 { grid-template-columns:minmax(0,1fr); } }
@media (max-width:1023px) { .adm-two { grid-template-columns:minmax(0,1fr); } }
@media (max-width:767px) { .adm-kpis { grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:12px; } .adm-kpi-value { font-size:24px; }
  .adm-pageheader { flex-direction:column; align-items:flex-start; } }

.adm-backdrop { display:none; }

/* ---------- Lists (Task A3): tabs, search, data table, pagination ---------- */
.adm-tabs { display:flex; gap:4px; border-bottom:1px solid ${t.line}; margin-bottom:16px; overflow-x:auto; }
.adm-tab { appearance:none; background:none; border:0; border-bottom:2px solid transparent; padding:10px 12px; font:inherit; font-size:14px;
  color:${t.muted}; cursor:pointer; white-space:nowrap; display:inline-flex; gap:8px; align-items:center; margin-bottom:-1px; }
.adm-tab:hover { color:${t.ink}; }
.adm-tab[aria-selected="true"] { color:${t.primary}; border-bottom-color:${t.primary}; font-weight:600; }
.adm-tab:focus-visible { outline:2px solid ${t.primary}; outline-offset:-2px; }
.adm-count { font-size:12px; font-weight:600; background:${t.bg}; border:1px solid ${t.line}; border-radius:999px; padding:0 7px; line-height:18px; color:${t.muted}; }
.adm-tab[aria-selected="true"] .adm-count { background:${t.primarySoft}; border-color:${t.primarySoft}; color:${t.primary}; }
.adm-toolbar { display:flex; gap:12px; align-items:center; margin-bottom:12px; flex-wrap:wrap; }
.adm-search { position:relative; flex:1 1 280px; max-width:420px; }
.adm-search .adm-input { width:100%; padding-left:36px; box-sizing:border-box; }
.adm-search svg { position:absolute; left:11px; top:11px; color:${t.muted}; }
.adm-dtable { width:100%; border-collapse:collapse; font-size:14px; }
.adm-dtable th { text-align:left; font-size:12px; font-weight:600; color:${t.muted}; padding:10px 12px; border-bottom:1px solid ${t.line}; white-space:nowrap; }
.adm-dtable td { padding:12px; border-bottom:1px solid ${t.line}; vertical-align:middle; }
.adm-dtable tbody tr { cursor:pointer; }
.adm-dtable tbody tr:hover { background:${t.bg}; }
.adm-dtable tbody tr:focus-visible { outline:2px solid ${t.primary}; outline-offset:-2px; }
.adm-dtable .adm-num { text-align:right; font-variant-numeric:tabular-nums; }
.adm-person { display:flex; gap:12px; align-items:center; min-width:0; }
.adm-person b { font-weight:600; display:block; }
.adm-person span { color:${t.muted}; font-size:13px; }
.adm-thumb { border-radius:50%; object-fit:cover; background:${t.line}; flex:none; display:inline-flex; align-items:center; justify-content:center;
  color:#fff; font-weight:600; }
.adm-thumb-initials { background:${t.sidebar}; }
.adm-ok { color:${t.success}; font-weight:500; }
.adm-problem { color:${t.warning}; }
.adm-pager { display:flex; align-items:center; gap:12px; justify-content:space-between; padding-top:12px; color:${t.muted}; font-size:13px; flex-wrap:wrap; }
.adm-pager-btns { display:flex; gap:8px; }
.adm-mono { font-family:ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size:13px; }
/* Driver page */
.adm-back { display:inline-flex; gap:6px; align-items:center; color:${t.muted}; text-decoration:none; font-size:14px; margin-bottom:12px; }
.adm-back:hover { color:${t.ink}; }
.adm-detail { display:grid; grid-template-columns:minmax(0,1fr) 360px; gap:20px; align-items:start; }
.adm-profile { display:flex; gap:20px; align-items:center; }
.adm-profile h2 { margin:0; font-size:22px; font-weight:600; }
.adm-profile-meta { display:flex; gap:8px; flex-wrap:wrap; margin-top:8px; }
.adm-actions { display:flex; gap:8px; flex-wrap:wrap; margin-left:auto; }
.adm-dl { display:grid; grid-template-columns:160px minmax(0,1fr); gap:10px 16px; margin:0; font-size:14px; }
.adm-dl dt { color:${t.muted}; }
.adm-dl dd { margin:0; display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
.adm-docs { list-style:none; margin:0; padding:0; }
.adm-docs li { display:flex; justify-content:space-between; gap:12px; padding:10px 0; border-bottom:1px solid ${t.line}; font-size:14px; }
.adm-docs li:last-child { border-bottom:0; }
.adm-history { list-style:none; margin:0; padding:0; }
.adm-history li { padding:10px 0; border-bottom:1px solid ${t.line}; font-size:14px; }
.adm-history li:last-child { border-bottom:0; }
.adm-history small { color:${t.muted}; display:block; margin-top:2px; }
.adm-stack { display:flex; flex-direction:column; gap:20px; }
.adm-textarea { height:auto; min-height:84px; padding:10px 12px; resize:vertical; font-family:inherit; line-height:1.45; }
.adm-sos { display:flex; align-items:center; gap:12px; padding:10px 32px; background:${t.danger}; color:#fff; font-size:14px; }
.adm-sos b { font-weight:600; }
.adm-sos .adm-btn { margin-left:auto; height:32px; background:#fff; color:${t.danger}; }
.adm-sos-dot { width:10px; height:10px; border-radius:50%; background:#fff; flex:none; animation:adm-pulse 1.4s ease-in-out infinite; }
@keyframes adm-pulse { 0%,100% { opacity:1; } 50% { opacity:.35; } }
.adm-filter { display:inline-flex; border:1px solid ${t.line}; border-radius:6px; overflow:hidden; }
.adm-filter button { appearance:none; border:0; background:#fff; padding:0 12px; height:38px; font:inherit; font-size:13px; color:${t.ink}; cursor:pointer; }
.adm-filter button + button { border-left:1px solid ${t.line}; }
.adm-filter button[aria-pressed="true"] { background:${t.primarySoft}; color:${t.primary}; font-weight:500; }
.adm-kind-sos, .adm-person .adm-kind-sos { color:${t.danger}; font-weight:600; font-size:inherit; }
.adm-timeline li[data-kind="note"] b { font-weight:500; }
.adm-quote { margin:12px 0 0; padding:10px 12px; background:${t.bg}; border-radius:6px; font-size:14px; }
.adm-linklike { appearance:none; background:none; border:0; padding:0; font:inherit; font-size:13px; color:${t.primary}; cursor:pointer; text-decoration:underline; }
.adm-seg button { white-space:nowrap; }
.adm-check { display:inline-flex; gap:8px; align-items:center; font-size:14px; color:${t.ink}; cursor:pointer; }
.adm-check input[type="checkbox"] { width:16px; height:16px; accent-color:${t.primary}; margin:0; }
.adm-check .adm-input { height:36px; }
.adm-tl-cancel b { color:${t.danger}; }
@media (max-width:1100px) { .adm-detail { grid-template-columns:minmax(0,1fr); } }
@media (max-width:767px) {
  .adm-dtable .adm-hide-md { display:none; }
  .adm-toolbar .adm-seg { max-width:100%; overflow-x:auto; }
  .adm-toolbar .adm-seg button { padding:0 10px; }
  .adm-profile { flex-wrap:wrap; }
  .adm-actions { margin-left:0; width:100%; }
  .adm-dl { grid-template-columns:1fr; gap:2px 0; }
  .adm-dl dd { margin-bottom:10px; }
}
@media (max-width:1023px) { .adm-dtable .adm-hide-lg { display:none; } }
@media (max-width:1279px) {
  .adm-sidebar { width:${t.railWidth}px; }
  .adm-brand { padding:0 18px; }
  .adm-brand-text, .adm-group, .adm-navlabel, .adm-navitem .adm-soon { display:none; }
  .adm-group-rule { display:block; height:1px; background:#2f363c; margin:10px 14px; }
  .adm-navitem { padding:0; justify-content:center; }
}
@media (min-width:1280px) { .adm-group-rule { display:none; } }
@media (max-width:767px) {
  .adm-sidebar { position:fixed; left:0; top:0; bottom:0; z-index:50; width:${t.sidebarWidth}px; transform:translateX(-100%); }
  .adm-sidebar.adm-open { transform:none; }
  .adm-sidebar .adm-brand-text, .adm-sidebar .adm-group, .adm-sidebar .adm-navlabel, .adm-sidebar .adm-navitem .adm-soon { display:revert; }
  .adm-sidebar .adm-navitem { padding:0 20px; justify-content:flex-start; }
  .adm-sidebar .adm-group-rule { display:none; }
  .adm-backdrop.adm-open { display:block; position:fixed; inset:0; background:rgba(35,41,46,.45); z-index:45; }
  .adm-btn.adm-menu-btn { display:inline-flex; }
  .adm-topbar { padding:0 16px; gap:8px; }
  .adm-page { padding:20px 16px; }
  .adm-hide-sm { display:none; }
  .adm-sos { padding:10px 16px; flex-wrap:wrap; }
}
/* Live Operations (Task A7) */
.adm-live-kpis { grid-template-columns:repeat(5, minmax(0,1fr)); }
.adm-live { display:grid; grid-template-columns:minmax(0,1fr) 380px; gap:20px; align-items:start; }
.adm-live-map { padding:16px; }
.adm-live-side { padding:8px 16px 16px; }
.adm-live-list { max-height:560px; overflow-y:auto; }
.adm-live-items { list-style:none; margin:0; padding:0; }
.adm-live-item { appearance:none; display:flex; flex-direction:column; gap:4px; width:100%; text-align:left; background:#fff; border:1px solid ${t.line};
  border-radius:8px; padding:10px 12px; margin-bottom:8px; cursor:pointer; font:inherit; color:inherit; transition:border-color 150ms ease-out, background 150ms ease-out; }
.adm-live-item:hover { border-color:${t.primary}; }
.adm-live-item.adm-active { border-color:${t.primary}; background:${t.primarySoft}; }
.adm-live-item.adm-warn { border-left:4px solid ${t.warning}; }
.adm-live-top { display:flex; align-items:center; justify-content:space-between; gap:8px; }
.adm-live-line { font-size:14px; }
.adm-live-meta { font-size:13px; color:${t.muted}; }
.adm-drawer { padding:8px 0 4px; animation:adm-slide 200ms ease-out; }
.adm-drawer-head { display:flex; align-items:center; margin:0 0 12px -14px; }
.adm-drawer-links { display:flex; flex-direction:column; gap:8px; margin-top:16px; font-size:14px; align-items:flex-start; }
.adm-drawer-links a { color:${t.primary}; font-weight:500; }
.adm-dl-tight { grid-template-columns:110px minmax(0,1fr); }
@keyframes adm-slide { from { transform:translateX(24px); opacity:0; } to { transform:none; opacity:1; } }
@media (max-width:1279px) { .adm-live-kpis { grid-template-columns:repeat(3, minmax(0,1fr)); } }
@media (max-width:1100px) { .adm-live { grid-template-columns:minmax(0,1fr); } .adm-live-list { max-height:none; } }
@media (max-width:767px) { .adm-live-kpis { grid-template-columns:minmax(0,1fr) minmax(0,1fr); } }
.adm-setgrid { display:grid; grid-template-columns:repeat(auto-fill, minmax(230px, 1fr)); gap:0 20px; }
.adm-setgrid .adm-input { width:100%; box-sizing:border-box; }
.adm-setgrid .adm-input:disabled, .adm-input:disabled { background:${t.bg}; color:${t.muted}; cursor:not-allowed; }
.adm-reach { display:flex; flex-direction:column; gap:2px; padding:12px; margin-bottom:16px; background:${t.bg}; border-radius:8px; }
.adm-phone { background:linear-gradient(160deg, #2b3035, #1f6b3a); border-radius:20px; padding:28px 14px 48px; }
.adm-phone-note { display:flex; flex-direction:column; gap:2px; background:rgba(255,255,255,0.94); border-radius:14px; padding:10px 12px;
  font-size:14px; color:${t.ink}; overflow-wrap:anywhere; white-space:pre-wrap; }
.adm-phone-app { font-size:11px; letter-spacing:0.4px; color:${t.muted}; }
.adm-savebar { position:sticky; bottom:0; z-index:5; display:flex; gap:12px; align-items:center; flex-wrap:wrap; padding:12px 16px;
  margin:16px 0 0; background:#fff; border:1px solid ${t.line}; border-radius:8px; box-shadow:0 -4px 16px rgba(0,0,0,.06); }
.adm-savebar > span { flex:1 1 auto; font-size:14px; }
.adm-changes { list-style:none; margin:0 0 12px; padding:0; font-size:14px; max-height:240px; overflow:auto; }
.adm-changes li { padding:6px 0; border-top:1px solid ${t.line}; display:flex; gap:8px; flex-wrap:wrap; }
.adm-changes li:first-child { border-top:0; }
.adm-changes b { font-weight:500; flex:1 1 180px; }
.adm-old { color:${t.muted}; text-decoration:line-through; }
.adm-preview td.adm-up .adm-new { color:${t.danger}; font-weight:600; } .adm-preview td.adm-down .adm-new { color:${t.primary}; font-weight:600; }
@media (prefers-reduced-motion: reduce) {
  .adm-root *, .adm-overlay, .adm-dialog, .adm-popover, .adm-drawer { animation:none !important; transition:none !important; }
}
`;
