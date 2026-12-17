import { useEffect, useMemo, useRef, type ComponentType, type Ref } from 'react';
import { View } from 'react-native';
import { WebView } from 'react-native-webview';
import { MAP_CENTER } from '../lib/config';
import { colors } from './ui';

// react-native-webview 14 types resolve to `never` with React 19.3 types; narrow to the props we use.
type WebViewHandle = { injectJavaScript: (js: string) => void };
const Web = WebView as unknown as ComponentType<{
  ref?: Ref<WebViewHandle>;
  originWhitelist?: string[];
  source: { html: string };
  onLoadEnd?: () => void;
  onMessage?: (e: { nativeEvent: { data: string } }) => void;
}>;

export type MapPin = { id: string; lat: number; lng: number; label: string; color?: string };

// Free map: OpenStreetMap tiles (every street name and landmark) shown with Leaflet in a WebView.
// No API key, no bill. OSM asks heavy users to run their own tiles; fine for a pilot, revisit at scale.
const html = `<!DOCTYPE html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>html,body,#m{height:100%;margin:0}</style></head><body><div id="m"></div><script>
var map=L.map('m',{zoomControl:true}).setView([${MAP_CENTER.lat},${MAP_CENTER.lng}],13);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap contributors'}).addTo(map);
var pins={};
window.setPins=function(list,fit){
  var seen={};
  list.forEach(function(p){
    seen[p.id]=1;
    if(pins[p.id]){pins[p.id].setLatLng([p.lat,p.lng]);pins[p.id].setTooltipContent(p.label);}
    else{pins[p.id]=L.circleMarker([p.lat,p.lng],{radius:9,color:'#fff',weight:3,fillColor:p.color||'#36454f',fillOpacity:1}).addTo(map).bindTooltip(p.label,{permanent:true,direction:'top',offset:[0,-8]});}
  });
  Object.keys(pins).forEach(function(k){if(!seen[k]){map.removeLayer(pins[k]);delete pins[k];}});
  if(!fit)return;
  var pts=list.map(function(p){return [p.lat,p.lng];});
  if(pts.length===1)map.setView(pts[0],16);
  else if(pts.length>1)map.fitBounds(pts,{padding:[50,50],maxZoom:16});
};
map.on('click',function(e){
  if(window.ReactNativeWebView)window.ReactNativeWebView.postMessage(JSON.stringify({lat:e.latlng.lat,lng:e.latlng.lng}));
});
</script></body></html>`;

// onPinPress and selected are only used on the web (admin Live Operations page); the phone map ignores them.
type Props = { pins: MapPin[]; height?: number; onPick?: (lat: number, lng: number) => void; fit?: boolean;
  onPinPress?: (id: string) => void; selected?: string | null };

export function LiveMap({ pins, height = 260, onPick, fit = true }: Props) {
  const ref = useRef<WebViewHandle>(null);
  const payload = useMemo(() => JSON.stringify(pins), [pins]);
  // Refit the view only when pins are added or removed, not on every driver move.
  const shape = pins.map((p) => p.id).join(',');
  const lastShape = useRef('');

  useEffect(() => {
    const refit = fit && shape !== lastShape.current;
    lastShape.current = shape;
    ref.current?.injectJavaScript(`window.setPins && window.setPins(${payload}, ${refit}); true;`);
  }, [payload, shape, fit]);

  return (
    <View style={{ height, borderRadius: 12, overflow: 'hidden', borderWidth: 1, borderColor: colors.line, marginBottom: 14 }}>
      <Web
        ref={ref}
        originWhitelist={['*']}
        source={{ html }}
        onLoadEnd={() => ref.current?.injectJavaScript(`window.setPins(${payload}, true); true;`)}
        onMessage={(e) => {
          if (!onPick) return;
          try {
            const { lat, lng } = JSON.parse(e.nativeEvent.data) as { lat: number; lng: number };
            onPick(lat, lng);
          } catch {}
        }}
      />
    </View>
  );
}
