// Build-time configuration. EXPO_PUBLIC_* values come from mobile/.env (or EAS build env) and are bundled
// into the app — they are not secret. See .env.example.
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { apiUrlFromHostUri } from './core/devHost';
import type { Settings } from './store/app';

/** Backend the app uses out of the box, e.g. https://api.altynminut.tm or http://192.168.0.10:3001. */
export const BUILD_API_URL = (process.env.EXPO_PUBLIC_API_URL ?? '').trim();

/** Caller account this device uses until someone signs in with another one (Settings → Account). */
export const DEFAULT_PATIENT_ID = (process.env.EXPO_PUBLIC_DEFAULT_PATIENT_ID ?? '').trim() || 'patient-1';
export const DEFAULT_PATIENT_PIN = (process.env.EXPO_PUBLIC_DEFAULT_PATIENT_PIN ?? '').trim() || '2026';

export const APP_VERSION = Constants.expoConfig?.version ?? '1.0.0';

/** Port of the team backend (backend/.env PORT). */
export const API_PORT = (process.env.EXPO_PUBLIC_API_PORT ?? '').trim() || '3001';

/**
 * During development (`npx expo start` + Expo Go) the phone already knows the laptop's address: it loads
 * the app from it. The backend runs on the same laptop, so we use that address with the backend port.
 * Works on any Wi-Fi without editing .env. Not used in release builds or through an Expo tunnel.
 */
export function devApiUrl(): string {
  if (!__DEV__) return '';
  if (Platform.OS === 'web') {
    return typeof window !== 'undefined' && window.location?.hostname ? apiUrlFromHostUri(window.location.hostname, API_PORT) : '';
  }
  const goHost = (Constants.expoGoConfig as { debuggerHost?: string } | null)?.debuggerHost;
  const linking = Constants.linkingUri?.startsWith('exp') ? Constants.linkingUri : undefined;
  return apiUrlFromHostUri(Constants.expoConfig?.hostUri || goHost || linking, API_PORT);
}

/** Backend used when nothing is set by hand: the build's EXPO_PUBLIC_API_URL, else the dev laptop. */
export const DEFAULT_API_URL = BUILD_API_URL || devApiUrl();

/**
 * Server the app talks to: a manual override from developer settings, else the build default.
 * 'local' forces the on-phone simulation even when the build has a backend.
 */
export function effectiveServerUrl(s: Pick<Settings, 'serverUrl'>): string {
  const manual = s.serverUrl.trim();
  if (manual === 'local') return '';
  return manual || DEFAULT_API_URL;
}
