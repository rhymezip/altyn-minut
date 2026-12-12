import assert from 'node:assert/strict';
import { test } from 'node:test';
import { demoAedsAround, isAedOpen, rankAeds } from './aed';
import { DEMO_LOCATION } from './geo';
import { yandexRouteUrls } from './navigation';
import type { AedPoint } from './types';

const at = (h: number, m = 0) => new Date(2026, 11, 15, h, m);

test('24h AED is always open', () => {
  const a: AedPoint = { id: 'x', name: 'x', position: DEMO_LOCATION, access: '24h' };
  assert.equal(isAedOpen(a, at(3)), true);
});

test('business-hours AED respects its hours, including overnight ranges', () => {
  const day: AedPoint = { id: 'd', name: 'd', position: DEMO_LOCATION, access: 'business_hours', openFrom: '09:00', openTo: '21:00' };
  assert.equal(isAedOpen(day, at(8, 59)), false);
  assert.equal(isAedOpen(day, at(9)), true);
  assert.equal(isAedOpen(day, at(21)), false);
  const night: AedPoint = { ...day, openFrom: '20:00', openTo: '06:00' };
  assert.equal(isAedOpen(night, at(23)), true);
  assert.equal(isAedOpen(night, at(5)), true);
  assert.equal(isAedOpen(night, at(12)), false);
});

test('ranking puts open AEDs first, then nearest', () => {
  const ranked = rankAeds(demoAedsAround(DEMO_LOCATION), DEMO_LOCATION, at(3));
  const firstClosed = ranked.findIndex((r) => !r.open);
  assert.ok(firstClosed > 0);
  assert.ok(ranked.slice(firstClosed).every((r) => !r.open), 'no open AED after a closed one');
  for (let i = 1; i < firstClosed; i++) assert.ok(ranked[i - 1]!.distanceM <= ranked[i]!.distanceM);
});

test('yandex route links use pedestrian mode for walking', () => {
  const u = yandexRouteUrls({ lat: 1, lng: 2 }, { lat: 3, lng: 4 }, 'walk');
  assert.match(u.app, /^yandexmaps:\/\/maps\.yandex\.ru\/\?rtext=1\.000000,2\.000000~3\.000000,4\.000000&rtt=pd$/);
  assert.match(u.web, /^https:\/\/yandex\.ru\/maps\/\?rtext=.*&rtt=pd$/);
});
