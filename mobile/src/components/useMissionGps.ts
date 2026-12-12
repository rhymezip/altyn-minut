import * as Location from 'expo-location';
import { useEffect } from 'react';
import { useApp } from '../store/app';
import { useService } from './ServiceBridge';

/**
 * While a volunteer is on a mission and the app talks to the team backend, share the phone's GPS for that
 * call only, so the dispatcher and the caller see the volunteer approach. Stops when the mission ends.
 * Not used with the stage demo location (the real position would be far from the demo call).
 */
export function useMissionGps(callId: string | undefined, active: boolean) {
  const service = useService();
  const demoLocation = useApp((s) => s.settings.alwaysDemoLocation);
  const enabled = !!callId && active && service.kind === 'api' && !demoLocation;

  useEffect(() => {
    if (!enabled || !callId) return;
    let sub: Location.LocationSubscription | undefined;
    let stopped = false;
    void (async () => {
      try {
        const perm = await Location.getForegroundPermissionsAsync();
        if (!perm.granted || stopped) return;
        sub = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.High, timeInterval: 5000, distanceInterval: 10 },
          (p) => service.send({ type: 'volunteer.position', callId, position: { lat: p.coords.latitude, lng: p.coords.longitude } }),
        );
        if (stopped) sub.remove();
      } catch {
        // GPS unavailable: the backend keeps the last known position
      }
    })();
    return () => {
      stopped = true;
      sub?.remove();
    };
  }, [enabled, callId, service]);
}
