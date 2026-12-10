import type { LatLng } from '../core/types';

export type MapPointKind = 'patient' | 'ambulance' | 'volunteer' | 'aed' | 'me';

export interface MapPoint {
  id: string;
  kind: MapPointKind;
  position: LatLng;
  label: string;
}

export interface MapPanelProps {
  points: MapPoint[];
  height?: number;
}

export const MARKER_STYLE: Record<MapPointKind, { color: string; glyph: string }> = {
  patient: { color: '#DC2626', glyph: '✚' },
  ambulance: { color: '#1D4ED8', glyph: '🚑' },
  volunteer: { color: '#0F766E', glyph: '♥' },
  aed: { color: '#15803D', glyph: '⚡' },
  me: { color: '#7C3AED', glyph: '●' },
};
