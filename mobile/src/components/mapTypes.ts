import type { IconName } from './Icon';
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

export const MARKER_STYLE: Record<MapPointKind, { color: string; icon: IconName }> = {
  patient: { color: '#DC2626', icon: 'plus' },
  ambulance: { color: '#1D4ED8', icon: 'ambulance' },
  volunteer: { color: '#0F766E', icon: 'heart' },
  aed: { color: '#15803D', icon: 'aed' },
  me: { color: '#7C3AED', icon: 'dot' },
};
