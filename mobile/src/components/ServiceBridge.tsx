import { router } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Vibration } from 'react-native';
import { demoPosition, getLocation } from '../core/location';
import type { ClientMsg, ServerMsg } from '../services/protocol';
import { DEFAULT_PATIENT_ID, DEFAULT_PATIENT_PIN, effectiveServerUrl } from '../config';
import { getService, type ServiceConfig } from '../services';
import { useApp } from '../store/app';
import { useConnection, useRuntime } from './useConnection';

/**
 * Connects the store to the emergency service:
 *  - routes server messages into the store (call view, volunteer alerts/missions)
 *  - re-identifies this device after reconnects (call.watch / volunteer.register)
 *  - flushes calls saved offline once the connection is back
 *  - keeps the volunteer's position and availability registered
 */
export function ServiceBridge() {
  const service = getService(useServiceConfig());
  const setConn = useRuntime((s) => s.setConn);
  const setError = useRuntime((s) => s.setError);
  const { offline } = useConnection();

  // connection status
  useEffect(() => {
    setConn(service.status());
    return service.onStatus(setConn);
  }, [service, setConn]);

  // errors from the backend (e.g. a refused call) are shown on the tracking screen
  useEffect(() => {
    setError(undefined);
    return service.onError?.(setError);
  }, [service, setError]);

  // inbound messages
  useEffect(() => {
    return service.subscribe((msg: ServerMsg) => {
      const s = useApp.getState();
      switch (msg.type) {
        case 'call.updated':
          if (s.activeCall?.id === msg.view.callId) s.set({ callView: msg.view });
          break;
        case 'volunteer.alert':
          if (!s.available || s.mission) return;
          s.set({ alert: msg.alert });
          Vibration.vibrate([0, 600, 300, 600, 300, 600], false);
          router.push('/volunteer/alert');
          break;
        case 'volunteer.mission':
          if (!s.mission || s.mission.callId === msg.mission.callId) {
            s.set({ mission: msg.mission, alert: s.alert?.callId === msg.mission.callId ? undefined : s.alert });
          }
          break;
        case 'volunteer.released': {
          if (s.alert?.callId === msg.callId) {
            s.set({ alert: undefined });
            Vibration.cancel();
          }
          if (s.mission?.callId === msg.callId) {
            const m = s.mission;
            s.set({
              mission: undefined,
              lastMission: {
                callId: m.callId,
                role: m.role,
                startedAt: m.startedAt,
                onSceneAt: m.phase === 'on_scene' ? Date.now() : undefined,
                endedAt: Date.now(),
                reason: msg.reason,
              },
              volunteer: s.volunteer
                ? {
                    ...s.volunteer,
                    stats: {
                      ...s.volunteer.stats,
                      responses: s.volunteer.stats.responses + 1,
                      // on scene when the ambulance arrived = help started in the "golden minutes"
                      beforeAmbulance: (s.volunteer.stats.beforeAmbulance ?? 0) + (m.phase === 'on_scene' && msg.reason === 'brigade_arrived' ? 1 : 0),
                    },
                  }
                : s.volunteer,
            });
            router.replace('/volunteer/debrief');
          }
          break;
        }
      }
    });
  }, [service]);

  // identify this device to the server (re-sent after reconnects)
  const activeCallId = useApp((s) => s.activeCall?.id);
  const volunteer = useApp((s) => s.volunteer);
  const available = useApp((s) => s.available);
  const lastPos = useRef<{ lat: number; lng: number } | null>(null);
  useEffect(() => {
    let cancelled = false;
    async function identify() {
      const hello: ClientMsg[] = [];
      if (activeCallId) hello.push({ type: 'call.watch', callId: activeCallId });
      if (volunteer) {
        if (!lastPos.current || available) {
          const loc = await getLocation(useApp.getState().settings.alwaysDemoLocation);
          lastPos.current = loc.position;
        }
        hello.push({ type: 'volunteer.register', profile: volunteer, position: lastPos.current ?? demoPosition(), available });
      }
      if (cancelled) return;
      service.setHello(hello);
      if (service.kind === 'local') hello.forEach((m) => service.send(m));
    }
    void identify();
    const timer = volunteer && available ? setInterval(identify, 30_000) : undefined;
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
    };
  }, [service, activeCallId, volunteer, available]);

  // flush calls that were created offline
  const outbox = useApp((s) => s.outbox);
  useEffect(() => {
    if (offline || outbox.length === 0) return;
    for (const call of outbox) service.send({ type: 'call.create', call: { ...call, channel: 'sms_fallback' } });
    const last = outbox[outbox.length - 1];
    useApp.getState().set({ outbox: [], activeCall: { ...last, channel: 'sms_fallback' } });
  }, [offline, outbox, service]);

  return null;
}

/** Convenience for screens. */
export function useService() {
  return getService(useServiceConfig());
}

function useServiceConfig(): ServiceConfig {
  const s = useApp((st) => st.settings);
  return serviceConfigFrom(s);
}

export function serviceConfigFrom(s: ReturnType<typeof useApp.getState>['settings']): ServiceConfig {
  return {
    serverUrl: effectiveServerUrl(s),
    demoSpeed: s.demoSpeed,
    patientActor: s.patientActor || DEFAULT_PATIENT_ID,
    patientPin: s.patientPin || (s.patientActor ? s.demoPin : DEFAULT_PATIENT_PIN) || DEFAULT_PATIENT_PIN,
    volunteerActor: s.volunteerActor,
    volunteerPin: s.volunteerPin || s.demoPin,
    lang: s.lang,
  };
}
