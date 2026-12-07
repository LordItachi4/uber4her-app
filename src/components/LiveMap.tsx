import { useEffect, useMemo, useRef, type ComponentType, type Ref } from 'react';
import { View } from 'react-native';
import { WebView } from 'react-native-webview';

// react-native-webview 14 types resolve to `never` with React 19.3 types; narrow to the props we use.
type WebViewHandle = { injectJavaScript: (js: string) => void };
const Web = WebView as unknown as ComponentType<{
  ref?: Ref<WebViewHandle>;
  originWhitelist?: string[];
  source: { html: string };
  onLoadEnd?: () => void;
}>;
import { MAP_CENTER } from '../lib/config';
import { colors } from './ui';

export type MapPin = { id: string; lat: number; lng: number; label: string; color?: string };

// Free map: OpenStreetMap tiles shown with Leaflet inside a WebView. No API key, no bill.
// OSM asks heavy users to run their own tiles; fine for a pilot, revisit at scale.
const html = `<!DOCTYPE html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>html,body,#m{height:100%;margin:0}</style></head><body><div id="m"></div><script>
var map=L.map('m',{zoomControl:false}).setView([${MAP_CENTER.lat},${MAP_CENTER.lng}],13);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap'}).addTo(map);
var pins={};
window.setPins=function(list){
  var seen={};
  list.forEach(function(p){
    seen[p.id]=1;
    if(pins[p.id]){pins[p.id].setLatLng([p.lat,p.lng]);}
    else{pins[p.id]=L.circleMarker([p.lat,p.lng],{radius:9,color:'#fff',weight:3,fillColor:p.color||'#7a2e8e',fillOpacity:1}).addTo(map).bindTooltip(p.label,{permanent:true,direction:'top',offset:[0,-8]});}
  });
  Object.keys(pins).forEach(function(k){if(!seen[k]){map.removeLayer(pins[k]);delete pins[k];}});
  var pts=list.map(function(p){return [p.lat,p.lng];});
  if(pts.length===1)map.setView(pts[0],15);
  else if(pts.length>1)map.fitBounds(pts,{padding:[40,40]});
};
</script></body></html>`;

export function LiveMap({ pins, height = 260 }: { pins: MapPin[]; height?: number }) {
  const ref = useRef<WebViewHandle>(null);
  const payload = useMemo(() => JSON.stringify(pins), [pins]);

  useEffect(() => {
    ref.current?.injectJavaScript(`window.setPins && window.setPins(${payload}); true;`);
  }, [payload]);

  return (
    <View style={{ height, borderRadius: 12, overflow: 'hidden', borderWidth: 1, borderColor: colors.line, marginBottom: 14 }}>
      <Web
        ref={ref}
        originWhitelist={['*']}
        source={{ html }}
        onLoadEnd={() => ref.current?.injectJavaScript(`window.setPins(${payload}); true;`)}
      />
    </View>
  );
}
