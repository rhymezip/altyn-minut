import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canSkipRedFlag, triage } from './triage';
import type { TriageAnswers } from './types';

const base: TriageAnswers = { category: 'other', conscious: 'yes', breathing: 'normal', redFlag: 'no' };

test('not breathing + unconscious = P1, suspected arrest, reanimation', () => {
  const r = triage({ ...base, category: 'heart', conscious: 'no', breathing: 'none' });
  assert.equal(r.priority, 'P1');
  assert.equal(r.suspectedArrest, true);
  assert.equal(r.profile, 'reanimation');
});

test('unconscious with unknown breathing is still a suspected arrest', () => {
  const r = triage({ ...base, conscious: 'no', breathing: 'unknown' });
  assert.equal(r.priority, 'P1');
  assert.equal(r.suspectedArrest, true);
});

test('red flag alone = P1 but not an arrest; heart → cardio', () => {
  const r = triage({ ...base, category: 'heart', redFlag: 'yes' });
  assert.equal(r.priority, 'P1');
  assert.equal(r.suspectedArrest, false);
  assert.equal(r.profile, 'cardio');
});

test('unknown answers never lower priority below P2', () => {
  assert.equal(triage({ ...base, conscious: 'unknown' }).priority, 'P2');
  assert.equal(triage({ ...base, redFlag: 'unknown' }).priority, 'P2');
});

test('risk categories are at least P2', () => {
  assert.equal(triage({ ...base, category: 'child' }).priority, 'P2');
  assert.equal(triage({ ...base, category: 'obstetric' }).priority, 'P2');
});

test('everything fine = P3, general', () => {
  const r = triage(base);
  assert.equal(r.priority, 'P3');
  assert.equal(r.profile, 'general');
});

test('trauma P2 → trauma brigade; breathing P1 → reanimation', () => {
  assert.equal(triage({ ...base, category: 'trauma', breathing: 'difficult' }).profile, 'trauma');
  assert.equal(triage({ ...base, category: 'breathing', redFlag: 'yes' }).profile, 'reanimation');
});

test('red-flag question is skipped once the call is already P1', () => {
  assert.equal(canSkipRedFlag('no', 'normal'), true);
  assert.equal(canSkipRedFlag('yes', 'none'), true);
  assert.equal(canSkipRedFlag('yes', 'difficult'), false);
});
