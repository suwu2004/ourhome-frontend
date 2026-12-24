import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../src/NetworkDiagnostics.jsx', import.meta.url), 'utf8');
const themeSource = await readFile(new URL('../src/ThemeContext.jsx', import.meta.url), 'utf8');
const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

test('network diagnostics probe app routes, direct Render and relay upstream sequentially', () => {
  assert.match(source, /PROBE_TIMEOUT_MS = 8000/);
  assert.match(source, /RELAY_PROBE_TIMEOUT_MS = 20_000/);
  assert.match(source, /RENDER_BACKEND_ORIGIN = 'https:\/\/ourhome-backend\.onrender\.com'/);
  assert.match(source, /NETWORK_RELAY_ORIGIN = 'https:\/\/ourhome-network-relay\.onrender\.com'/);
  assert.match(source, /id: 'primary'/);
  assert.match(source, /id: 'backup'/);
  assert.match(source, /id: 'render-direct'/);
  assert.match(source, /id: 'relay-upstream'/);
  assert.match(source, /\/api\/health/);
  assert.match(source, /for \(const target of TARGETS\)/);
  assert.match(source, /ourhome_probe/);
  assert.match(source, /cache: 'no-store'/);
  assert.match(source, /credentials: 'omit'/);
  assert.match(source, /controller\.abort\(\)/);
  assert.doesNotMatch(source, /Promise\.all/);
});

test('network diagnostics do not issue duplicate no-CORS or unbounded native HTTP probes', () => {
  assert.doesNotMatch(source, /CapacitorHttp/);
  assert.doesNotMatch(source, /probeNativeTransport/);
  assert.doesNotMatch(source, /probeOpaqueTransport/);
  assert.match(source, /普通入口最多等待 8 秒，Relay 最多等待 20 秒/);
  assert.match(source, /本次探测未完成/);
  assert.match(source, /不等于应用的所有 API 都不可达/);
});

test('network diagnostics remain part of the Android app regression suite', () => {
  assert.match(packageJson.scripts['test:app'], /network-diagnostics-regression\.test\.mjs/);
});


test('avatar and background settings refresh when WebView connectivity or API route recovers', () => {
  assert.match(themeSource, /window\.addEventListener\('online', handleConnectivityRestored\)/);
  assert.match(themeSource, /window\.addEventListener\('ourhome-api-route', handleConnectivityRestored\)/);
  assert.match(themeSource, /refreshTheme\(\{ refreshAssets: true \}\)/);
  assert.match(themeSource, /window\.removeEventListener\('online', handleConnectivityRestored\)/);
  assert.match(themeSource, /window\.removeEventListener\('ourhome-api-route', handleConnectivityRestored\)/);
});
