import { useEffect, useMemo, useRef, useState, type ComponentType, type Ref } from 'react';
import { View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import type { WebViewProps } from 'react-native-webview/lib/WebView';
import type { MapPanelProps, MapPointKind } from './mapTypes';

// Yandex Maps JavaScript API 2.1 inside a WebView (works in Expo Go, no native SDK needed).
// Yandex has the most detailed map data for Turkmenistan. Needs a free "JavaScript API and
// HTTP Geocoder" key from the Yandex developer console; tiles load from the internet.

const PRESET: Record<MapPointKind, string> = {
  patient: 'islands#redCircleDotIcon',
  ambulance: 'islands#blueCircleDotIcon',
  volunteer: 'islands#darkGreenCircleDotIcon',
  aed: 'islands#greenCircleDotIcon',
  me: 'islands#violetCircleDotIcon',
};

// The package types WebView as a plain function component, but at runtime it forwards a ref
// exposing injectJavaScript (documented API). Typed here so the ref is checked.
type WebViewHandle = { injectJavaScript: (script: string) => void };
const WebViewWithRef = WebView as unknown as ComponentType<WebViewProps & { ref?: Ref<WebViewHandle> }>;

/** The WebView page's origin; add it to the key's allowed referrers if you restrict the key. */
export const YANDEX_BASE_URL = 'https://altynminut.app/';

function html(apiKey: string) {
  return `<!DOCTYPE html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1"/>
<style>html,body,#map{margin:0;padding:0;width:100%;height:100%;background:#EEF2F7}</style>
<script src="https://api-maps.yandex.ru/2.1/?apikey=${encodeURIComponent(apiKey)}&lang=ru_RU"
  onerror="window.ReactNativeWebView.postMessage('error')"></script>
</head><body><div id="map"></div><script>
  var map, objects = {}, fitted = 0;
  function post(m){ window.ReactNativeWebView.postMessage(m); }
  if (!window.ymaps) { post('error'); }
  else ymaps.ready(function () {
    map = new ymaps.Map('map', { center: [37.95, 58.38], zoom: 14, controls: ['zoomControl'] },
                        { suppressMapOpenBlock: true });
    window.__update = function (points) {
      var seen = {};
      points.forEach(function (p) {
        seen[p.id] = true;
        var coords = [p.position.lat, p.position.lng];
        if (objects[p.id]) { objects[p.id].geometry.setCoordinates(coords); }
        else {
          objects[p.id] = new ymaps.Placemark(coords, { iconCaption: p.label }, { preset: p.preset });
          map.geoObjects.add(objects[p.id]);
        }
      });
      Object.keys(objects).forEach(function (id) {
        if (!seen[id]) { map.geoObjects.remove(objects[id]); delete objects[id]; }
      });
      // refit when the set of points changes, and every few updates as things move
      if (points.length !== fitted || Math.random() < 0.15) {
        fitted = points.length;
        var b = map.geoObjects.getBounds();
        if (b) map.setBounds(b, { checkZoomRange: true, zoomMargin: 40, duration: 300 }).then(function () {
          if (map.getZoom() > 17) map.setZoom(17);
        });
      }
    };
    post('ready');
  });
  setTimeout(function () { if (!map) post('error'); }, 10000);
</script></body></html>`;
}

/** Renders the points on Yandex Maps; calls onError if the API cannot load (no key, no internet). */
export function YandexMap({ points, height = 260, apiKey, onError }: MapPanelProps & { apiKey: string; onError: () => void }) {
  const ref = useRef<WebViewHandle>(null);
  const [ready, setReady] = useState(false);
  const source = useMemo(() => ({ html: html(apiKey), baseUrl: YANDEX_BASE_URL }), [apiKey]);

  useEffect(() => {
    if (!ready) return;
    const payload = points.map((p) => ({ id: p.id, position: p.position, label: p.label, preset: PRESET[p.kind] }));
    ref.current?.injectJavaScript(`window.__update && window.__update(${JSON.stringify(payload)}); true;`);
  }, [ready, points]);

  const onMessage = (e: WebViewMessageEvent) => {
    if (e.nativeEvent.data === 'ready') setReady(true);
    if (e.nativeEvent.data === 'error') onError();
  };

  return (
    <View style={{ height, borderRadius: 16, overflow: 'hidden' }}>
      <WebViewWithRef
        ref={ref}
        source={source}
        originWhitelist={['*']}
        onMessage={onMessage}
        onError={onError}
        javaScriptEnabled
        scrollEnabled={false}
        style={{ flex: 1, backgroundColor: '#EEF2F7' }}
        accessibilityLabel="map"
      />
    </View>
  );
}
