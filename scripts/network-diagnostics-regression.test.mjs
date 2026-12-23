import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../src/NetworkDiagnostics.jsx', import.meta.url), 'utf8');
const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

test('network diagnostics probe the configured Netlify routes sequentially with bounded timeouts', () => {
  assert.match(source, /PROBE_TIMEOUT_MS = 8000/);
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
  assert.match(source, /最多等待 8 秒/);\n  assert.match(source, /本次探测未完成/);\n  assert.match(source, /不等于应用的所有 API 都不可达/);
});

test('network diagnostics remain part of the Android app regression suite', () => {
  assert.match(packageJson.scripts['test:app'], /network-diagnostics-regression\.test\.mjs/);
});
