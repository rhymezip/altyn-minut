import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSosSms } from './sms';
import { strokeTriage } from './stroke';
import type { NewCall } from './types';

test('any FAST sign makes the call P1 stroke', () => {
  const r = strokeTriage({ face: 'no', arm: 'yes', speech: 'no', onset: 'lt1h' });
  assert.equal(r.triage.priority, 'P1');
  assert.deepEqual(r.triage.reasons, ['stroke_suspected']);
});

test('unknown never lowers priority below P2', () => {
  assert.equal(strokeTriage({ face: 'unknown', arm: 'no', speech: 'no', onset: 'unknown' }).triage.priority, 'P2');
  assert.equal(strokeTriage({ face: 'no', arm: 'no', speech: 'no', onset: 'unknown' }).triage.priority, 'P3');
});

test('stroke calls use the backend SMS code and say STROKE', () => {
  const stroke = { face: 'yes', arm: 'no', speech: 'no', onset: 'lt1h' } as const;
  const { answers, triage } = strokeTriage(stroke);
  const call: NewCall = { id: 'C-1', createdAt: 0, location: { lat: 1, lng: 2 }, answers, triage, cannotSpeak: false, familyConsent: false, channel: 'app', stroke };
  const sms = buildSosSms(call, 'x');
  assert.equal(sms.split('\n')[0], 'AM O P1 1.00000,2.00000 C1 B1 R1');
  assert.match(sms.split('\n')[1], /^STROKE\. x C-1$/);
});
