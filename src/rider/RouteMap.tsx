// Full-size map behind the rider booking screen (Android and iPhone): Leaflet in a WebView, like LiveMap.
import { useEffect, useRef, type ComponentType, type Ref } from 'react';
import { View } from 'react-native';
import { WebView } from 'react-native-webview';
import { MAP_CENTER } from '../lib/config';
import { ATTRIBUTION, MAP_CSS, MIN_FIT, TILES, type RouteMapProps } from './routeMap.shared';

type WebViewHandle = { injectJavaScript: (js: string) => void };
const Web = WebView as unknown as ComponentType<{ ref?: Ref<WebViewHandle>; originWhitelist?: string[]; source: { html: string }; onLoadEnd?: () => void }>;

const html = `<!DOCTYPE html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>html,body,#m{height:100%;margin:0}${MAP_CSS}</style></head><body><div id="m" class="rider-map"></div><script>
var center=[${MAP_CENTER.lat},${MAP_CENTER.lng}],trip={pts:[],covered:0,pad:{top:40,right:40,bottom:40,left:40}},moved=false;
var map=L.map('m',{zoomControl:false,zoomSnap:.5}).setView(center,13),g=L.layerGroup().addTo(map);
L.tileLayer('${TILES}',{maxZoom:19,attribution:'${ATTRIBUTION}'}).addTo(map);
function fit(){var p=trip.pts.map(function(x){return [x.lat,x.lng]}),s=map.getSize();if(s.x<50||s.y-trip.covered<50)return;
  var tight=s.y-trip.pad.top-trip.pad.bottom<${MIN_FIT};map.getContainer().classList.toggle('tight',tight);
  map.fitBounds(L.latLngBounds(p.length?p:[center]),{paddingTopLeft:[trip.pad.left,tight?18:trip.pad.top],paddingBottomRight:[trip.pad.right,tight?trip.covered+18:trip.pad.bottom],maxZoom:p.length===0?13:p.length===1?15:16,animate:false});}
map.on('dragstart',function(){moved=true});map.on('resize',function(){if(!moved)fit()});
window.setTrip=function(t){trip=t;g.clearLayers();
  document.querySelector('.leaflet-bottom.leaflet-right').style.bottom=t.covered+'px';
  if(t.pts.length===2){var l=t.pts.map(function(x){return [x.lat,x.lng]});
    L.polyline(l,{color:'#fff',weight:8,opacity:.9,interactive:false}).addTo(g);L.polyline(l,{color:'#192923',weight:4,dashArray:'1 9',interactive:false}).addTo(g);}
  t.pts.forEach(function(x){var u=t.pts.length===2&&t.pts[0].lat!==t.pts[1].lat&&x.lat===Math.min(t.pts[0].lat,t.pts[1].lat);var e=document.createElement('span');e.textContent=x.name;
    L.marker([x.lat,x.lng],{icon:L.divIcon({className:'pin pin-'+x.id,iconSize:[20,20]}),interactive:false,keyboard:false}).bindTooltip(e,{permanent:true,direction:u?'bottom':'top',offset:[0,u?12:-12],className:'pin-label'}).addTo(g);});
  fit();};
</script></body></html>`;

export function RouteMap({ from, to, pad, covered = 0 }: RouteMapProps) {
  const ref = useRef<WebViewHandle>(null);
  const pts = [...(from ? [{ id: 'from', name: from.name, lat: from.lat, lng: from.lng }] : []), ...(to ? [{ id: 'to', name: to.name, lat: to.lat, lng: to.lng }] : [])];
  // "<" is escaped so a place name can never close the injected script.
  const payload = JSON.stringify({ pts, pad, covered }).replace(/</g, '\\u003c');
  const send = () => ref.current?.injectJavaScript(`window.setTrip && window.setTrip(${payload}); true;`);
  useEffect(send, [payload]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <View style={{ flex: 1 }} accessibilityLabel="Map of your trip">
      <Web ref={ref} originWhitelist={['*']} source={{ html }} onLoadEnd={send} />
    </View>
  );
}
