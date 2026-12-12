import assert from 'node:assert/strict';
import test from 'node:test';
import { apiUrlFromHostUri } from './devHost';

test('dev host → backend on the same laptop', () => {
  assert.equal(apiUrlFromHostUri('192.168.0.10:8081', '3001'), 'http://192.168.0.10:3001');
  assert.equal(apiUrlFromHostUri('192.168.0.10:8081/--/x', '3001'), 'http://192.168.0.10:3001');
  assert.equal(apiUrlFromHostUri('exp://10.0.0.5:8081', '4000'), 'http://10.0.0.5:4000');
  assert.equal(apiUrlFromHostUri('localhost:8081', '3001'), 'http://localhost:3001');
  assert.equal(apiUrlFromHostUri('desktop-seri.local:8081', '3001'), 'http://desktop-seri.local:3001');
  assert.equal(apiUrlFromHostUri('[fe80::1]:8081', '3001'), 'http://[fe80::1]:3001');
});

test('tunnels and missing host give no default', () => {
  assert.equal(apiUrlFromHostUri('abc-anonymous-8081.exp.direct', '3001'), '');
  assert.equal(apiUrlFromHostUri('c-serdar11-nu2kcn-abc.on.expo.app', '3001'), '');
  assert.equal(apiUrlFromHostUri('abc.ngrok-free.app:443', '3001'), '');
  assert.equal(apiUrlFromHostUri(undefined, '3001'), '');
  assert.equal(apiUrlFromHostUri('', '3001'), '');
});
