import * as Location from 'expo-location';
import { DEMO_LOCATION } from './geo';
import type { LatLng } from './types';

export interface LocationResult {
  position: LatLng;
  accuracyM?: number;
  source: 'gps' | 'last_known' | 'demo';
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]);
}

/**
 * Best-effort location with consent. Falls back to the last known position, then to the demo point,
 * so a call is never blocked by GPS (indoor GPS on stage is unreliable).
 */
export async function getLocation(forceDemo = false): Promise<LocationResult> {
  if (forceDemo) return { position: DEMO_LOCATION, source: 'demo' };
  try {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') return { position: DEMO_LOCATION, source: 'demo' };
    const pos = await withTimeout(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }), 8000);
    if (pos) {
      return {
        position: { lat: pos.coords.latitude, lng: pos.coords.longitude },
        accuracyM: pos.coords.accuracy ?? undefined,
        source: 'gps',
      };
    }
    const last = await Location.getLastKnownPositionAsync();
    if (last) {
      return {
        position: { lat: last.coords.latitude, lng: last.coords.longitude },
        accuracyM: last.coords.accuracy ?? undefined,
        source: 'last_known',
      };
    }
  } catch {
    // permission or hardware error → demo fallback below
  }
  return { position: DEMO_LOCATION, source: 'demo' };
}
