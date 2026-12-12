import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type {
  MedicalIdSummary,
  NewCall,
  PatientCallView,
  ReleaseReason,
  VolunteerAlert,
  VolunteerMission,
  VolunteerProfile,
} from '../core/types';

export type Lang = 'tk' | 'ru';

export interface Settings {
  lang: Lang;
  highContrast: boolean; // also enables large text
  serverUrl: string; // '' = build default (EXPO_PUBLIC_API_URL), 'local' = simulation, http://… = backend, ws://… = mock server
  patientActor: string; // caller account on this device ('' = build default)
  patientPin: string;
  volunteerActor: string; // volunteer account ('' = not signed in)
  volunteerPin: string;
  demoPin: string; // legacy shared PIN, used when an account PIN is empty
  devTools: boolean; // developer / stage-demo options visible
  demoSpeed: number;
  simulateOffline: boolean;
  alwaysDemoLocation: boolean;
  yandexMapsKey: string; // '' = use EXPO_PUBLIC_YANDEX_MAPS_KEY, else built-in map
  onboarded: boolean; // first-run walkthrough seen
}

export interface FinishedMission {
  callId: string;
  role: VolunteerMission['role'];
  startedAt: number;
  onSceneAt?: number;
  endedAt: number;
  reason: ReleaseReason;
}

interface State {
  settings: Settings;
  // patient
  cannotSpeak: boolean;
  medicalId?: MedicalIdSummary;
  scannedMedicalId?: MedicalIdSummary; // from someone else's QR card (not persisted)
  scannedQrPayload?: string; // raw AM1 payload of that card, sent to the backend as qrPayload
  consentMedical: boolean;
  consentFamily: boolean;
  activeCall?: NewCall;
  callView?: PatientCallView;
  outbox: NewCall[]; // created while offline, sent when the network returns
  // volunteer
  volunteer?: VolunteerProfile;
  available: boolean;
  alert?: VolunteerAlert;
  mission?: VolunteerMission;
  lastMission?: FinishedMission;

  set: (patch: Partial<Omit<State, 'set' | 'setSettings' | 'reset'>>) => void;
  setSettings: (patch: Partial<Settings>) => void;
  reset: () => void;
}

const defaults = {
  settings: {
    lang: 'tk' as Lang,
    highContrast: false,
    serverUrl: '',
    patientActor: '',
    patientPin: '',
    volunteerActor: '',
    volunteerPin: '',
    demoPin: '',
    devTools: false,
    demoSpeed: 6,
    simulateOffline: false,
    alwaysDemoLocation: false,
    yandexMapsKey: '',
    onboarded: false,
  },
  cannotSpeak: false,
  consentMedical: false,
  consentFamily: false,
  outbox: [] as NewCall[],
  available: false,
};

// Storage can be missing or throw (private browsing, sandboxed web pages). The app must still start
// with defaults, so every failure reads as "nothing saved" and writes are best-effort.
const safeStorage = {
  getItem: async (k: string) => {
    try {
      return await AsyncStorage.getItem(k);
    } catch {
      return null;
    }
  },
  setItem: async (k: string, v: string) => {
    try {
      await AsyncStorage.setItem(k, v);
    } catch {
      // not saved — fine for a demo session
    }
  },
  removeItem: async (k: string) => {
    try {
      await AsyncStorage.removeItem(k);
    } catch {
      // ignore
    }
  },
};

export const useApp = create<State>()(
  persist(
    (set) => ({
      ...defaults,
      set: (patch) => set(patch),
      setSettings: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),
      reset: () =>
        set({
          ...defaults,
          medicalId: undefined,
          scannedMedicalId: undefined,
          scannedQrPayload: undefined,
          activeCall: undefined,
          callView: undefined,
          volunteer: undefined,
          alert: undefined,
          mission: undefined,
          lastMission: undefined,
        }),
    }),
    {
      name: 'altyn-minut',
      storage: createJSONStorage(() => safeStorage),
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<State>;
        return { ...current, ...p, settings: { ...current.settings, ...(p.settings ?? {}) } };
      },
      // live data (alerts, missions, call view) is not persisted; the server re-sends it
      partialize: (s) => ({
        settings: s.settings,
        cannotSpeak: s.cannotSpeak,
        medicalId: s.medicalId,
        consentMedical: s.consentMedical,
        consentFamily: s.consentFamily,
        activeCall: s.activeCall,
        outbox: s.outbox,
        volunteer: s.volunteer,
        available: s.available,
      }),
    },
  ),
);

/** True once the saved state has been loaded from the device (avoids flashing first-run screens). */
export function useHydrated(): boolean {
  const [hydrated, setHydrated] = useState(() => useApp.persist.hasHydrated());
  useEffect(() => {
    if (useApp.persist.hasHydrated()) setHydrated(true);
    return useApp.persist.onFinishHydration(() => setHydrated(true));
  }, []);
  return hydrated;
}
