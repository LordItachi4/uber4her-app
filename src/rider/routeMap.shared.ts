import type { Place } from '../lib/places';

export type MapPadding = { top: number; right: number; bottom: number; left: number };
export type RouteMapProps = { from: Place | null; to: Place | null; pad: MapPadding; /** px at the bottom hidden behind the sheet */ covered?: number };

/** With less free height than this the map is "tight": small margins and no name labels (the panel names both places). */
export const MIN_FIT = 110;

export const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const ATTRIBUTION = '© OpenStreetMap contributors';

// Quieter street map, so the trip stands out. Applied to the map images only.
// The dashed line joins the two places directly: the app has no road routing, so it is not the driver's route.
export const MAP_CSS = `
.rider-map{background:#EFEEE8;font-family:Grotesk-400,system-ui,sans-serif}
.rider-map .leaflet-tile-pane{filter:saturate(.45) brightness(1.04) contrast(.94)}
.rider-map .pin{box-sizing:border-box;background:#fff;border:6px solid #192923;box-shadow:0 0 0 3px #fff,0 2px 8px rgba(25,41,35,.35)}
.rider-map .pin-from{border-radius:50%}
.rider-map .pin-to{border-radius:5px;background:#192923}
.rider-map .leaflet-tooltip.pin-label{border:0;border-radius:10px;background:#fff;color:#111;font:600 14px/18px Grotesk-600,system-ui,sans-serif;padding:6px 10px;box-shadow:0 2px 10px rgba(25,41,35,.2);max-width:180px;overflow:hidden;text-overflow:ellipsis}
.rider-map.tight .pin-label{display:none}
.rider-map .leaflet-tooltip.pin-label::before{display:none}
.rider-map .leaflet-bar{border:0;border-radius:14px;overflow:hidden;box-shadow:0 6px 20px rgba(25,41,35,.14)}
.rider-map .leaflet-bar a{width:44px;height:44px;line-height:44px;color:#111;border-color:#E6E7DF}
/* Phones pinch to zoom; the map is too small there for buttons. */
@media (max-width:767px){.rider-map .leaflet-control-zoom{display:none}}
.rider-map .leaflet-control-attribution{font-size:11px}
`;
