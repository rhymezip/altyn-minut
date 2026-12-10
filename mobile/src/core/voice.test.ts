import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coachingCue, pickVoiceLanguage } from './voice';

test('Turkmen falls back to Turkish, never to another language', () => {
  assert.equal(pickVoiceLanguage('tk', [{ language: 'en-US' }, { language: 'tr-TR' }]), 'tr-TR');
  assert.equal(pickVoiceLanguage('tk', [{ language: 'tk_TM' }, { language: 'tr-TR' }]), 'tk_TM');
  assert.equal(pickVoiceLanguage('tk', [{ language: 'en-US' }]), undefined);
  assert.equal(pickVoiceLanguage('ru', [{ language: 'ru-RU' }]), 'ru-RU');
});

test('coaching every 30 compressions, swap reminder at 220', () => {
  assert.equal(coachingCue(0), undefined);
  assert.equal(coachingCue(29), undefined);
  assert.equal(coachingCue(30), 'keep');
  assert.equal(coachingCue(220), 'swap');
});
