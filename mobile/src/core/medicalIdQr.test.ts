import assert from 'node:assert/strict';
import { test } from 'node:test';
import { base64UrlDecode, base64UrlEncode, decodeMedicalIdQr, encodeMedicalId, QR_PREFIX } from './medicalIdQr';

test('base64url round-trips Turkmen and Russian text', () => {
  for (const s of ['', 'a', 'ab', 'abc', 'Ýürek ňäşç', 'Аллергия: пенициллин', '{"b":"A+"}']) {
    assert.equal(base64UrlDecode(base64UrlEncode(s)), s);
  }
  // same bytes as Node's base64url, which the backend uses
  assert.equal(base64UrlEncode('Ýürek ň'), Buffer.from('Ýürek ň', 'utf8').toString('base64url'));
});

test('medical ID QR uses the backend AM1 format and decodes back', () => {
  const qr = encodeMedicalId({
    fullName: 'Not in the QR',
    bloodType: 'a+',
    allergies: 'Penisillin, tozan',
    chronic: 'Diabet',
    emergencyContactLabel: 'Ejesi',
    emergencyContactPhone: '+993 65 123456',
  });
  assert.ok(qr.startsWith(QR_PREFIX));
  const json = JSON.parse(Buffer.from(qr.slice(QR_PREFIX.length), 'base64url').toString('utf8'));
  assert.deepEqual(json, { b: 'A+', a: ['Penisillin', 'tozan'], c: ['Diabet'], m: [], e: ['Ejesi', '+993 65 123456'] });
  const back = decodeMedicalIdQr(qr);
  assert.equal(back?.qrPayload, qr);
  assert.equal(back?.summary.bloodType, 'A+');
  assert.equal(back?.summary.allergies, 'Penisillin, tozan');
  assert.equal(back?.summary.fullName, undefined);
});

test('old app stickers still scan; junk does not', () => {
  const legacy = 'altynminut://patient?mid=' + encodeURIComponent(JSON.stringify({ bloodType: 'O-' }));
  assert.deepEqual(decodeMedicalIdQr(legacy), { summary: { bloodType: 'O-' } });
  assert.equal(decodeMedicalIdQr('AM1:!!!'), undefined);
  assert.equal(decodeMedicalIdQr('hello'), undefined);
});
