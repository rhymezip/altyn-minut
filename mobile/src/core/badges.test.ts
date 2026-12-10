import assert from 'node:assert/strict';
import { test } from 'node:test';
import { badgesFor } from './badges';
import type { VolunteerProfile } from './types';

const v: VolunteerProfile = { id: 'V', displayName: 'V', kind: 'student', verified: true, certificateValidUntil: '2027-06-01', stats: { responses: 1, trainingMinutes: 4 } };

test('badges follow stats and certificate validity', () => {
  const earned = (p: VolunteerProfile, today = '2026-12-15') => badgesFor(p, today).filter((b) => b.earned).map((b) => b.id);
  assert.deepEqual(earned(v), ['certified', 'first_response']);
  assert.deepEqual(earned(v, '2027-07-01'), ['first_response']);
  assert.ok(earned({ ...v, stats: { responses: 5, trainingMinutes: 12, beforeAmbulance: 1 } }).includes('golden_minute'));
});
