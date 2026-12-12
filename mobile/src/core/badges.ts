import type { IconName } from '../components/Icon';
import type { VolunteerProfile } from './types';

export type BadgeId = 'certified' | 'first_response' | 'golden_minute' | 'trained' | 'five_responses';

export const BADGE_ICON: Record<BadgeId, IconName> = {
  certified: 'graduation',
  first_response: 'handshake',
  golden_minute: 'medal',
  trained: 'dumbbell',
  five_responses: 'star',
};

/** Badges keep student volunteers motivated and their CPR skills fresh. */
export function badgesFor(v: VolunteerProfile, today: string): { id: BadgeId; earned: boolean }[] {
  const s = v.stats;
  return [
    { id: 'certified', earned: v.verified && v.certificateValidUntil >= today },
    { id: 'first_response', earned: s.responses >= 1 },
    { id: 'golden_minute', earned: (s.beforeAmbulance ?? 0) >= 1 },
    { id: 'trained', earned: s.trainingMinutes >= 10 },
    { id: 'five_responses', earned: s.responses >= 5 },
  ];
}
