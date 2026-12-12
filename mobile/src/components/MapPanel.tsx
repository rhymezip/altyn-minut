import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import MapView, { Marker } from 'react-native-maps';
import { useApp } from '../store/app';
import { MARKER_STYLE, type MapPanelProps } from './mapTypes';
import { YandexMap } from './YandexMap';
import { Icon } from './Icon';

/** Key from Settings, else from EXPO_PUBLIC_YANDEX_MAPS_KEY (see mobile/.env.example). */
export function useYandexKey(): string {
  const fromSettings = useApp((s) => s.settings.yandexMapsKey);
  return (fromSettings || process.env.EXPO_PUBLIC_YANDEX_MAPS_KEY || '').trim();
}

/**
 * Yandex Maps (most detailed for Turkmenistan) when a key is configured;
 * falls back to the built-in native map if there is no key or Yandex cannot load (offline).
 */
export function MapPanel(props: MapPanelProps) {
  const key = useYandexKey();
  const [yandexFailed, setYandexFailed] = useState(false);
  if (props.points.length === 0) return null;
  if (key && !yandexFailed) return <YandexMap {...props} apiKey={key} onError={() => setYandexFailed(true)} />;
  return <NativeMap {...props} />;
}

function NativeMap({ points, height = 260 }: MapPanelProps) {
  const region = useMemo(() => {
    const lats = points.map((p) => p.position.lat);
    const lngs = points.map((p) => p.position.lng);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    return {
      latitude: (minLat + maxLat) / 2,
      longitude: (minLng + maxLng) / 2,
      latitudeDelta: Math.max(0.006, (maxLat - minLat) * 1.6),
      longitudeDelta: Math.max(0.006, (maxLng - minLng) * 1.6),
    };
  }, [points]);

  return (
    <View style={{ height, borderRadius: 16, overflow: 'hidden' }}>
      <MapView style={{ flex: 1 }} region={region} toolbarEnabled={false} accessibilityLabel="map">
        {points.map((p) => {
          const s = MARKER_STYLE[p.kind];
          return (
            <Marker key={p.id} coordinate={{ latitude: p.position.lat, longitude: p.position.lng }} title={p.label} tracksViewChanges={false}>
              <View
                style={{
                  backgroundColor: s.color,
                  borderRadius: 18,
                  minWidth: 36,
                  height: 36,
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderWidth: 2,
                  borderColor: '#FFFFFF',
                  paddingHorizontal: 4,
                }}
              >
                <Icon name={s.icon} size={18} color="#FFFFFF" strokeWidth={2.6} />
              </View>
            </Marker>
          );
        })}
      </MapView>
    </View>
  );
}
