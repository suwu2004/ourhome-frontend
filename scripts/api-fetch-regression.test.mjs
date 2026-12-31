import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { canUseAlternateBackend, resolveBackendUrl } from '../src/apiRoutePolicy.js';

const storage = new Map([['ourhome_token', 'test-token']]);

test('Android Vercel-primary route keeps Render as the direct fallback', () => {
  const primary = 'https://ourhome-frontend.vercel.app/api';
  const alternate = 'https://ourhome-backend.onrender.com';
  const requestUrl = `${primary}/sessions/1/messages?limit=80`;

  assert.equal(resolveBackendUrl(requestUrl, primary, primary), requestUrl);
  assert.equal(
    resolveBackendUrl(requestUrl, primary, alternate),
    'https://ourhome-backend.onrender.com/sessions/1/messages?limit=80',
  );
  assert.equal(
    canUseAlternateBackend({ primaryBase: primary, alternateBase: alternate, url: requestUrl }),
    true,
  );
  assert.equal(
    canUseAlternateBackend({ primaryBase: primary, alternateBase: alternate, url: requestUrl, method: 'POST' }),
    false,
    'mutations remain single-shot unless their route has explicit server idempotency',
  );
  assert.equal(
    resolveBackendUrl('/api/sessions', '/api', '/api'),
    '/api/sessions',
  );
});


test('Vercel exposes a stable signed APK download path through the latest GitHub release', async () => {
  const config = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.deepEqual(config.rewrites[0], {
    source: '/download/OurHome-latest.apk',
    destination: 'https://github.com/suwu2004/ourhome-frontend/releases/latest/download/OurHome-latest.apk',
  });
  assert.match(config.rewrites[1].source, /^\/api\//);
});

function installBrowserGlobals() {
  globalThis.localStorage = {
    get length() { return storage.size; },
    key(index) { return [...storage.keys()][index] ?? null; },
    getItem(key) { return storage.has(key) ? storage.get(key) : null; },
    setItem(key, value) { storage.set(key, String(value)); },
    removeItem(key) { storage.delete(key); },
    clear() { storage.clear(); },
  };
  globalThis.location = { origin: 'https://ourhome.test' };
  globalThis.indexedDB = undefined;
  globalThis.window = { dispatchEvent() {} };
  globalThis.Event = class Event {
    constructor(type) { this.type = type; }
  };
  globalThis.CustomEvent = class CustomEvent extends globalThis.Event {
    constructor(type, options = {}) {
      super(type);
      this.detail = options.detail;
    }
  };
}

installBrowserGlobals();
const { apiFetch, DIRECT_BACKEND, getApiRouteState, getCloudSyncState, recheckCloudSync, clearOurHomePrivateCache, syncLocalFirstOutbox } = await import('../src/api.js');
const {
  clearLocalFirstData,
  getLocalFirstStats,
  listPendingMutations,
  localFirstMutation,
  localFirstReadPath,
} = await import('../src/localFirstStore.js');

test('local-first cache covers household data and excludes volatile or mutating routes', () => {
  assert.equal(localFirstReadPath('/api/sessions/one/messages?limit=80'), '/sessions/one/messages?limit=80');
  assert.equal(localFirstReadPath('/api/letters?category=future'), '/letters?category=future');
  assert.equal(localFirstReadPath('/api/messages/search?q=海棠'), '/messages/search?q=%E6%B5%B7%E6%A3%A0');
  assert.equal(localFirstReadPath('/api/vault'), '/vault');
  assert.equal(localFirstReadPath('/api/reading/books'), '/reading/books');
  assert.equal(localFirstReadPath('/api/lorebooks'), '/lorebooks');
  assert.equal(localFirstReadPath('/api/weather?city=武汉'), '');
  assert.equal(localFirstReadPath('/api/backup'), '');
  assert.equal(localFirstReadPath('/api/letters', { method: 'POST' }), '');
});

test('local-first outbox accepts only bounded, safe household mutations', () => {
  const safeOptions = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: '买花和牛奶' }),
  };
  const first = localFirstMutation('/api/home-memos', safeOptions, 'request-one', 402);
  const distinctWrite = localFirstMutation('/api/home-memos', safeOptions, 'request-two', 402);
  const sameRetry = localFirstMutation('/api/home-memos', safeOptions, 'request-one', 402);
  assert.equal(first?.replayable, true);
  assert.notEqual(first?.id, distinctWrite?.id, 'different writes must survive even when path and body match');
  assert.equal(first?.id, sameRetry?.id, 'retries with the same request id must deduplicate');

  assert.ok(localFirstMutation('/api/lorebooks/book-1', {
    ...safeOptions,
    method: 'PATCH',
    body: JSON.stringify({ name: '陆宅设定' }),
  }, 'lorebook', 402));

  assert.equal(localFirstMutation('/api/chat', safeOptions, 'chat', 402), null);
  assert.equal(localFirstMutation('/api/upload', safeOptions, 'upload', 402), null);
  assert.equal(localFirstMutation('/api/settings', {
    ...safeOptions,
    method: 'PATCH',
    body: JSON.stringify({ api_key: 'never-store-me' }),
  }, 'secret', 402), null);
  assert.equal(localFirstMutation('/api/letters', {
    method: 'POST',
    body: new FormData(),
  }, 'form', 402), null);
});

test('explicit quota failures queue one safe write and recovery replays it only once', async () => {
  await clearLocalFirstData();
  storage.set('ourhome_token', 'test-token');
  const options = {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-OurHome-Request-Id': 'home-memo-save-0001',
    },
    body: JSON.stringify({ content: '留在设备里', testMarker: 'quota-outbox' }),
  };
  globalThis.fetch = async () => new Response('{"message":"exceed_egress_quota"}', {
    status: 402,
    headers: { 'Content-Type': 'application/json' },
  });

  assert.equal((await apiFetch('/api/home-memos', options)).status, 402);
  assert.equal((await apiFetch('/api/home-memos', options)).status, 402);
  let pending = await listPendingMutations();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].replayable, true);

  let replayCalls = 0;
  globalThis.fetch = async (url, replayOptions) => {
    replayCalls += 1;
    assert.equal(String(url), '/api/home-memos');
    assert.equal(replayOptions.headers.get('X-OurHome-Local-Replay'), '1');
    return new Response('{"id":"memo-local"}', {
      status: 201,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  assert.deepEqual(await syncLocalFirstOutbox(), { applied: 1, remaining: 0 });
  assert.deepEqual(await syncLocalFirstOutbox(), { applied: 0, remaining: 0 });
  assert.equal(replayCalls, 1);
  pending = await listPendingMutations();
  assert.equal(pending.length, 0);
});

test('identical intentional writes with different request ids remain separate in the outbox', async () => {
  await clearLocalFirstData();
  storage.set('ourhome_token', 'test-token');
  const body = JSON.stringify({ content: '同样内容的另一条备忘录', testMarker: 'distinct-identical-writes' });
  const makeOptions = requestId => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-OurHome-Request-Id': requestId },
    body,
  });
  globalThis.fetch = async () => new Response('{"message":"exceed_egress_quota"}', {
    status: 402,
    headers: { 'Content-Type': 'application/json' },
  });

  await apiFetch('/api/home-memos', makeOptions('home-memo-save-001'));
  await apiFetch('/api/home-memos', makeOptions('home-memo-save-002'));
  const pending = await listPendingMutations({ replayableOnly: true });
  assert.equal(pending.length, 2);
  assert.deepEqual(pending.map(item => item.requestId).sort(), ['home-memo-save-001', 'home-memo-save-002']);

  await clearLocalFirstData();
});

test('transient GET failure is retried exactly once', async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return calls === 1
      ? new Response('{"error":"temporary"}', { status: 503, headers: { 'Content-Type': 'application/json' } })
      : new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const response = await apiFetch('/api/sessions');
  assert.equal(response.status, 200);
  assert.equal(calls, 2);
  assert.deepEqual(await response.json(), []);
});

test('a retryable Vercel-proxy 503 safely probes direct Render for GET reads', async () => {
  const fresh = await import(`../src/api.js?route-503-fallback=${Date.now()}`);
  storage.set('ourhome_token', 'test-token');
  fresh.clearOurHomePrivateCache();

  const urls = [];
  globalThis.fetch = async url => {
    urls.push(String(url));
    if (urls.length <= 2) {
      return new Response('{"error":"upstream unavailable"}', {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('[{"id":"memo-fresh"}]', {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const response = await fresh.apiFetch('/api/home-memos');
  assert.equal(response.status, 200);
  assert.equal(urls.length, 3, 'two same-origin attempts should be followed by one direct Render probe');
  assert.equal(urls[0], '/api/home-memos');
  assert.equal(urls[1], '/api/home-memos');
  assert.equal(urls[2], `${fresh.DIRECT_BACKEND}/home-memos`);
  assert.equal(fresh.getApiRouteState().mode, 'alternate-backend');
  assert.equal(fresh.getCloudSyncState().state, 'online');
});

test('retryable Vercel-proxy HTTP 500 safely probes direct Render for GET reads', async () => {
  const fresh = await import(`../src/api.js?route-500-fallback=${Date.now()}`);
  storage.set('ourhome_token', 'test-token');
  fresh.clearOurHomePrivateCache();

  const urls = [];
  globalThis.fetch = async url => {
    urls.push(String(url));
    if (urls.length <= 2) {
      return new Response('{"error":"temporary relay failure"}', {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('[{"id":"memo-from-render"}]', {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const response = await fresh.apiFetch('/api/home-memos');
  assert.equal(response.status, 200);
  assert.equal(urls.length, 3, 'two Vercel attempts should be followed by one direct Render probe');
  assert.equal(urls[0], '/api/home-memos');
  assert.equal(urls[1], '/api/home-memos');
  assert.equal(urls[2], `${fresh.DIRECT_BACKEND}/home-memos`);
  assert.equal(fresh.getApiRouteState().mode, 'alternate-backend');
});

test('full household reads fall back to the device copy after the cloud goes away', async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    throw new TypeError('both clouds are locked');
  };

  const response = await apiFetch('/api/sessions');
  assert.equal(calls, 3);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('X-OurHome-Local-First'), '1');
  assert.deepEqual(await response.json(), []);
  assert.ok((await getLocalFirstStats()).entries >= 1);
});

test('network wobble on GET gets one quiet retry', async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    if (calls === 1) throw new TypeError('temporary network failure');
    return new Response('[{"id":1}]', { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const response = await apiFetch('/api/sessions/1/messages');
  assert.equal(calls, 2);
  assert.deepEqual(await response.json(), [{ id: 1 }]);
});

test('a hard read timeout fails over immediately instead of retrying the same route', async () => {
  const fresh = await import(`../src/api.js?hard-timeout-fallback=${Date.now()}`);
  storage.set('ourhome_token', 'test-token');
  fresh.clearOurHomePrivateCache();

  const urls = [];
  globalThis.fetch = async url => {
    urls.push(String(url));
    if (urls.length === 1) {
      const error = new Error('primary route timed out');
      error.code = 'OURHOME_READ_TIMEOUT';
      throw error;
    }
    return new Response('[]', {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const response = await fresh.apiFetch('/api/sessions');
  assert.equal(response.status, 200);
  assert.equal(urls.length, 2, 'a hard timeout should move directly to the alternate route');
  assert.equal(urls[0], '/api/sessions');
  assert.equal(urls[1], `${fresh.DIRECT_BACKEND}/sessions`);
  assert.equal(fresh.getApiRouteState().mode, 'alternate-backend');
});

test('small home reads can fall back to the last successful sync after both routes fail', async () => {
  storage.set('ourhome_token', 'test-token');
  globalThis.fetch = async () => new Response('[{"id":"memo-1","content":"爱你"}]', {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

  const fresh = await apiFetch('/api/home-memos');
  assert.deepEqual(await fresh.json(), [{ id: 'memo-1', content: '爱你' }]);

  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    throw new TypeError('vpn wobble');
  };

  const cached = await apiFetch('/api/home-memos');
  assert.equal(calls, 3);
  assert.equal(cached.status, 200);
  assert.equal(cached.headers.get('X-OurHome-Cache'), 'stale');
  assert.deepEqual(await cached.json(), [{ id: 'memo-1', content: '爱你' }]);
});

test('Supabase quota 402 uses the safe home cache without retrying the blocked route', async () => {
  const fresh = await import(`../src/api.js?quota-cache=${Date.now()}`);
  storage.set('ourhome_token', 'test-token');
  fresh.clearOurHomePrivateCache();
  globalThis.fetch = async () => new Response('[{"id":"memo-quota","content":"留在家里"}]', {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
  await fresh.apiFetch('/api/home-memos');

  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return new Response('{"message":"exceed_egress_quota"}', {
      status: 402,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const cached = await fresh.apiFetch('/api/home-memos');
  assert.equal(calls, 1, 'quota responses should not be retried or cross-routed');
  assert.equal(cached.headers.get('X-OurHome-Cache'), 'stale');
  assert.deepEqual(await cached.json(), [{ id: 'memo-quota', content: '留在家里' }]);
  assert.equal(fresh.getCloudSyncState().reason, 'quota');
});

test('stale home cache self-heals with a read-only recheck after the cloud recovers', async () => {
  storage.set('ourhome_token', 'test-token');
  clearOurHomePrivateCache();
  globalThis.fetch = async () => new Response('[{"id":"m1"}]', {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
  await apiFetch('/api/milestones');

  globalThis.fetch = async () => { throw new TypeError('temporary outage'); };
  const cached = await apiFetch('/api/milestones');
  assert.equal(cached.headers.get('X-OurHome-Cache'), 'stale');
  assert.equal(getCloudSyncState().state, 'stale');
  assert.deepEqual(getCloudSyncState().paths, ['/api/milestones']);

  const urls = [];
  globalThis.fetch = async url => {
    urls.push(String(url));
    return new Response('[{"id":"m1"},{"id":"m2"}]', {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  assert.equal(await recheckCloudSync(), true);
  assert.equal(getCloudSyncState().state, 'online');
  assert.ok(urls.includes('/api/milestones') || urls.includes(`${DIRECT_BACKEND}/milestones`));
});

test('cloud badge uses adaptive stale backoff while keeping immediate recovery signals', async () => {
  const badge = await readFile(new URL('../src/CloudSyncBadge.jsx', import.meta.url), 'utf8');
  assert.match(badge, /recheckCloudSync/);
  assert.match(badge, /FIRST_RECHECK_DELAY_MS/);
  assert.match(badge, /STALE_RECHECK_BACKOFF_MS/);
  assert.match(badge, /15_000, 30_000, 60_000, 120_000, 300_000/);
  assert.doesNotMatch(badge, /setInterval/);
  assert.match(badge, /addEventListener\('online'/);
  assert.match(badge, /visibilitychange/);
  assert.match(badge, /云端额度暂时受限/);
  assert.match(badge, /NOTICE_VISIBLE_MS = 3600/);
  assert.match(badge, /setNoticeVisible\(false\)/);
  assert.match(badge, /subscribeGlobalSync/);
  assert.match(badge, /if \(!stale \|\| !noticeVisible\) return null/);
});

test('one stale recheck stops the round instead of probing every cached home endpoint', async () => {
  const fresh = await import(`../src/api.js?cloud-round=${Date.now()}`);
  storage.set('ourhome_token', 'test-token');
  fresh.clearOurHomePrivateCache();

  globalThis.fetch = async url => {
    const body = String(url).includes('settings') ? '{"dark_mode":false}' : '[{"id":"m1"}]';
    return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  await fresh.apiFetch('/api/settings');
  await fresh.apiFetch('/api/milestones');

  globalThis.fetch = async () => { throw new TypeError('shared cloud outage'); };
  assert.equal((await fresh.apiFetch('/api/settings')).headers.get('X-OurHome-Cache'), 'stale');
  assert.equal((await fresh.apiFetch('/api/milestones')).headers.get('X-OurHome-Cache'), 'stale');
  assert.equal(fresh.getCloudSyncState().paths.length, 2);

  let recheckCalls = 0;
  globalThis.fetch = async () => {
    recheckCalls += 1;
    throw new TypeError('still down');
  };
  assert.equal(await fresh.recheckCloudSync(), false);
  assert.equal(recheckCalls, 3, 'one logical safe read gets two same-origin attempts plus one direct-route attempt');
  assert.equal(fresh.getCloudSyncState().paths.length, 2);
});

test('cloud recheck rotates across stale endpoints and never clears unrelated failures', async () => {
  const fresh = await import(`../src/api.js?cloud-recheck-rotation=${Date.now()}`);
  storage.set('ourhome_token', 'test-token');
  fresh.clearOurHomePrivateCache();

  globalThis.fetch = async url => new Response(
    String(url).includes('settings') ? '{"dark_mode":false}' : '[{"id":"m1"}]',
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
  await fresh.apiFetch('/api/settings');
  await fresh.apiFetch('/api/milestones');

  globalThis.fetch = async () => { throw new TypeError('shared cloud outage'); };
  await fresh.apiFetch('/api/settings');
  await fresh.apiFetch('/api/milestones');
  assert.deepEqual(fresh.getCloudSyncState().paths, ['/api/settings', '/api/milestones']);

  const probed = [];
  globalThis.fetch = async url => {
    const value = String(url);
    probed.push(value);
    if (value.includes('/settings')) throw new TypeError('settings route remains unavailable');
    return new Response('[{"id":"m1"}]', {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  assert.equal(await fresh.recheckCloudSync(), false, 'a failed settings probe must leave both paths stale');
  assert.ok(probed.some(url => url.includes('/settings')), 'the first check probes only the current target');
  assert.deepEqual(fresh.getCloudSyncState().paths, ['/api/settings', '/api/milestones']);

  assert.equal(await fresh.recheckCloudSync(), false, 'a recovered milestones route must not clear the failing settings route');
  assert.ok(probed.some(url => url.includes('/milestones')), 'the next recheck must rotate to milestones');
  assert.deepEqual(fresh.getCloudSyncState().paths, ['/api/settings']);

  globalThis.fetch = async url => new Response('{"dark_mode":true}', {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
  assert.equal(await fresh.recheckCloudSync(), true);
  assert.equal(fresh.getCloudSyncState().state, 'online');
});

test('chat and session reads use their own device snapshot after both routes fail', async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    throw new TypeError('network down');
  };

  const response = await apiFetch('/api/sessions/1/messages');
  assert.equal(calls, 3);
  assert.equal(response.headers.get('X-OurHome-Local-First'), '1');
  assert.deepEqual(await response.json(), [{ id: 1 }]);
});

test('a failed same-origin GET may pin the page session to direct Render', async () => {
  const urls = [];
  globalThis.fetch = async url => {
    urls.push(String(url));
    if (urls.length <= 2) throw new TypeError('same-origin route unavailable');
    return new Response('[{"id":9}]', { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const response = await apiFetch('/api/sessions');
  assert.deepEqual(await response.json(), [{ id: 9 }]);
  assert.equal(urls.length, 3);
  assert.equal(urls[0], '/api/sessions');
  assert.equal(urls[1], '/api/sessions');
  assert.equal(urls[2], `${DIRECT_BACKEND}/sessions`);
  assert.equal(getApiRouteState().mode, 'alternate-backend');
});

test('POST is never retried or cross-routed after it is sent', async () => {
  storage.set('ourhome_token', 'test-token');
  let calls = 0;
  const urls = [];
  globalThis.fetch = async url => {
    calls += 1;
    urls.push(String(url));
    return new Response('{"error":"temporary"}', { status: 503, headers: { 'Content-Type': 'application/json' } });
  };

  const response = await apiFetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'hello' }),
  });

  assert.equal(response.status, 503);
  assert.equal(calls, 1);
  assert.equal(urls[0], `${DIRECT_BACKEND}/chat`);
});

test('a fresh module does not fall back after an ambiguous POST network failure', async () => {
  const fresh = await import(`../src/api.js?write-safety=${Date.now()}`);
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    throw new TypeError('write connection failed');
  };

  await assert.rejects(() => fresh.apiFetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'one shot only' }),
  }), /write connection failed/);
  assert.equal(calls, 1);
  assert.equal(fresh.getApiRouteState().mode, 'primary-backend');
});

test('caller-owned abort signals opt out of automatic retry and route fallback', async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return new Response('{"error":"temporary"}', { status: 503, headers: { 'Content-Type': 'application/json' } });
  };

  const controller = new AbortController();
  const response = await apiFetch('/api/settings/models', { signal: controller.signal });
  assert.equal(response.status, 503);
  assert.equal(calls, 1);
});

test('cached settings keep only visual home fields and never retain private prompts', async () => {
  storage.set('ourhome_token', 'test-token');
  globalThis.fetch = async () => new Response(JSON.stringify({
    dark_mode: true,
    home_bg_day_image_url: 'https://img.test/day.webp',
    calendar_day_colors: { '2026-08-09': '#E9A0B6' },
    system_prompt: 'private persona',
    selected_model: 'private-model',
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });

  await apiFetch('/api/settings');
  const cachedEntry = [...storage.entries()].find(([key]) => key.startsWith('ourhome_cloud_read:/api/settings'));
  assert.ok(cachedEntry);
  const cached = JSON.parse(cachedEntry[1]);
  assert.deepEqual(JSON.parse(cached.body), {
    dark_mode: true,
    home_bg_day_image_url: 'https://img.test/day.webp',
    calendar_day_colors: { '2026-08-09': '#E9A0B6' },
  });
});

test('auth cleanup removes cloud cache entries without touching unrelated preferences', () => {
  storage.set('ourhome_cloud_read:/api/settings', '{}');
  storage.set('ourhome_weather_city', '武汉');
  clearOurHomePrivateCache();
  assert.equal(storage.has('ourhome_cloud_read:/api/settings'), false);
  assert.equal(storage.get('ourhome_weather_city'), '武汉');
});

test('successful API reads do not wait forever for a stalled IndexedDB cache', async () => {
  const originalIndexedDB = globalThis.indexedDB;
  globalThis.indexedDB = {
    open() {
      // Simulate a browser storage initialization that never settles.
      return {};
    },
  };
  globalThis.fetch = async () => new Response('[{"id":"memo-cache-stall"}]', {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

  let timer;
  let result;
  try {
    result = await Promise.race([
      apiFetch('/api/home-memos?cache-stall-regression=1'),
      new Promise(resolve => { timer = setTimeout(() => resolve('timed-out'), 500); }),
    ]);
  } finally {
    clearTimeout(timer);
    if (originalIndexedDB === undefined) delete globalThis.indexedDB;
    else globalThis.indexedDB = originalIndexedDB;
  }

  assert.notEqual(result, 'timed-out', 'cache persistence must not block a successful network response');
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), [{ id: 'memo-cache-stall' }]);
});

test('read requests use a finite timeout without changing mutation retry semantics', async () => {
  const source = await readFile(new URL('../src/api.js', import.meta.url), 'utf8');
  assert.match(source, /READ_REQUEST_TIMEOUT_MS = 12_000/);
  assert.match(source, /function fetchWithReadTimeout/);
  assert.match(source, /OURHOME_READ_TIMEOUT/);
  assert.match(source, /CACHE_WRITE_MAX_WAIT_MS = 250/);
  assert.match(source, /waitForCacheWrites/);
  assert.match(source, /latestCacheWriteVersions/);
  assert.doesNotMatch(source, /void Promise\.all\(cacheWrites\)\.catch/);
  assert.doesNotMatch(source, /await Promise\.all\(cacheWrites\)/);
});

test('Android Netlify primary keeps Vercel as a safe-read alternate', () => {
  const primaryBase = 'https://extraordinary-praline-7f5873.netlify.app/api';
  const alternateBase = 'https://ourhome-frontend.vercel.app/api';
  const url = `${primaryBase}/sessions/1/messages`;

  assert.equal(canUseAlternateBackend({
    primaryBase, alternateBase, url, method: 'GET',
  }), true);
  assert.equal(canUseAlternateBackend({
    primaryBase, alternateBase, url, method: 'POST',
  }), false, 'mutations must never be cross-routed');
  assert.equal(canUseAlternateBackend({
    primaryBase, alternateBase, url, method: 'GET', hasSignal: true,
  }), false, 'caller-owned abort signals keep their semantics');
  assert.equal(canUseAlternateBackend({
    primaryBase, alternateBase, url: `${primaryBase}-attacker.example/sessions`, method: 'GET',
  }), false, 'the route prefix must match on a path boundary');
  assert.equal(canUseAlternateBackend({
    primaryBase, alternateBase: primaryBase, url, method: 'GET',
  }), false, 'identical primary and alternate routes are not a fallback');
});

test('Android build config uses Vercel as primary and direct Render as the fallback', async () => {
  const env = await readFile(new URL('../.env.android', import.meta.url), 'utf8');
  assert.match(env, /^VITE_BACKEND_URL=https:\/\/ourhome-frontend\.vercel\.app\/api\s*$/m);
  assert.match(env, /^VITE_DIRECT_BACKEND_URL=https:\/\/ourhome-backend\.onrender\.com\s*$/m);
});

test('cloud recheck bypasses HTTP validators and treats a 304 probe as reachable', async () => {
  const fresh = await import(`../src/api.js?cloud-recheck-304=${Date.now()}`);
  storage.set('ourhome_token', 'test-token');
  fresh.clearOurHomePrivateCache();

  globalThis.fetch = async () => new Response('[{"id":"m1"}]', {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
  await fresh.apiFetch('/api/milestones');

  globalThis.fetch = async () => { throw new TypeError('temporary outage'); };
  const cached = await fresh.apiFetch('/api/milestones');
  assert.equal(cached.headers.get('X-OurHome-Cache'), 'stale');
  assert.equal(fresh.getCloudSyncState().state, 'stale');

  let probeOptions = null;
  globalThis.fetch = async (_url, options) => {
    probeOptions = options;
    return new Response(null, { status: 304 });
  };

  assert.equal(await fresh.recheckCloudSync(), true);
  assert.equal(probeOptions?.cache, 'no-store');
  assert.equal(fresh.getCloudSyncState().state, 'online');
});

test('chat regeneration 504 uses the long relay and retries one cold-start 503 with the same request id', async () => {
  const fresh = await import(`../src/api.js?chat-regeneration-relay=${Date.now()}`);
  storage.set('ourhome_token', 'test-token');
  const requestId = 'chat-regen-relay-12345678';
  const body = JSON.stringify({ session_id: 22, model: 'model-a' });
  const seen = [];
  let relayCalls = 0;

  globalThis.fetch = async (url, options = {}) => {
    const headers = new Headers(options.headers || {});
    const entry = {
      url: String(url),
      method: String(options.method || 'GET').toUpperCase(),
      requestId: headers.get('X-OurHome-Request-Id'),
      body: options.body || '',
    };
    seen.push(entry);
    if (entry.url === '/api/chat/regenerate') {
      return new Response('{"error":"gateway timeout"}', {
        status: 504, headers: { 'Content-Type': 'application/json' },
      });
    }
    if (entry.url === 'https://ourhome-network-relay.onrender.com/api/chat/regenerate') {
      relayCalls += 1;
      if (relayCalls === 1) {
        return new Response('{"error":"waking"}', {
          status: 503, headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{"reply":"regenerated through relay"}', {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    }
    throw new Error(`unexpected URL ${entry.url}`);
  };

  const response = await fresh.apiFetch('/api/chat/regenerate', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-OurHome-Request-Id': requestId,
    },
    body,
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { reply: 'regenerated through relay' });
  assert.equal(seen.length, 3);
  assert.equal(seen[0].url, '/api/chat/regenerate');
  assert.ok(seen.slice(1).every(item => item.url === 'https://ourhome-network-relay.onrender.com/api/chat/regenerate'));
  assert.ok(seen.every(item => item.method === 'POST'));
  assert.ok(seen.every(item => item.requestId === requestId));
  assert.ok(seen.every(item => item.body === body));
});

test('an idempotent generation POST uses the relay after the primary transport throws', async () => {
  const fresh = await import(`../src/api.js?generation-network-relay=${Date.now()}`);
  storage.set('ourhome_token', 'test-token');
  const requestId = 'generation-network-relay-12345678';
  const body = JSON.stringify({ session_id: 22, model: 'model-a' });
  const seen = [];

  globalThis.fetch = async (url, options = {}) => {
    const headers = new Headers(options.headers || {});
    seen.push({
      url: String(url),
      method: String(options.method || 'GET').toUpperCase(),
      requestId: headers.get('X-OurHome-Request-Id'),
      authorization: headers.get('Authorization'),
      body: options.body || '',
    });
    if (String(url) === '/api/chat/regenerate') throw new TypeError('mobile transport disconnected');
    if (String(url) === 'https://ourhome-network-relay.onrender.com/api/chat/regenerate') {
      return new Response('{"reply":"recovered through relay"}', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    throw new Error(`unexpected URL ${url}`);
  };

  const response = await fresh.apiFetch('/api/chat/regenerate', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-OurHome-Request-Id': requestId,
    },
    body,
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { reply: 'recovered through relay' });
  assert.equal(seen.length, 2);
  assert.equal(seen[0].url, '/api/chat/regenerate');
  assert.equal(seen[1].url, 'https://ourhome-network-relay.onrender.com/api/chat/regenerate');
  assert.ok(seen.every(item => item.method === 'POST'));
  assert.ok(seen.every(item => item.requestId === requestId));
  assert.ok(seen.every(item => item.authorization === 'Bearer test-token'));
  assert.ok(seen.every(item => item.body === body));
});

test('idempotent generation POST uses the relay for a transient HTTP 502', async () => {
  const fresh = await import(`../src/api.js?generation-502-relay=${Date.now()}`);
  storage.set('ourhome_token', 'test-token');
  const requestId = 'generation-502-relay-12345678';
  const body = JSON.stringify({ session_id: 22, model: 'model-a' });
  const seen = [];

  globalThis.fetch = async (url, options = {}) => {
    const headers = new Headers(options.headers || {});
    seen.push({
      url: String(url),
      requestId: headers.get('X-OurHome-Request-Id'),
      body: options.body || '',
    });
    if (String(url) === '/api/chat/regenerate') {
      return new Response('{"error":"bad gateway"}', {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (String(url) === 'https://ourhome-network-relay.onrender.com/api/chat/regenerate') {
      return new Response('{"reply":"recovered after 502"}', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    throw new Error(`unexpected URL ${url}`);
  };

  const response = await fresh.apiFetch('/api/chat/regenerate', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-OurHome-Request-Id': requestId,
    },
    body,
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { reply: 'recovered after 502' });
  assert.equal(seen.length, 2);
  assert.equal(seen[0].url, '/api/chat/regenerate');
  assert.equal(seen[1].url, 'https://ourhome-network-relay.onrender.com/api/chat/regenerate');
  assert.ok(seen.every(item => item.requestId === requestId));
  assert.ok(seen.every(item => item.body === body));
});


test('a slow idempotent generation starts the Vercel hedge without changing request identity', async () => {
  const fresh = await import(`../src/api.js?generation-vercel-hedge=${Date.now()}`);
  fresh.__apiFetchTest.setGenerationVercelHedgeDelayForTest(0);
  storage.set('ourhome_token', 'test-token');
  const requestId = 'generation-vercel-hedge-1234';
  const body = JSON.stringify({ session_id: 22, model: 'model-a' });
  const seen = [];
  let primarySignal = null;

  globalThis.fetch = async (url, options = {}) => {
    const headers = new Headers(options.headers || {});
    seen.push({
      url: String(url),
      method: String(options.method || 'GET').toUpperCase(),
      requestId: headers.get('X-OurHome-Request-Id'),
      authorization: headers.get('Authorization'),
      body: options.body || '',
    });

    if (String(url) === '/api/chat/regenerate') {
      primarySignal = options.signal;
      // Simulate a primary route that remains open until the hedge cancels it.
      return new Promise((resolve, reject) => {
        options.signal?.addEventListener('abort', () => reject(new Error('primary waiter aborted')), { once: true });
      });
    }
    if (String(url) === 'https://ourhome-frontend.vercel.app/api/chat/regenerate') {
      return new Response('{"reply":"returned through Vercel hedge"}', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    throw new Error(`unexpected URL ${url}`);
  };

  const response = await fresh.apiFetch('/api/chat/regenerate', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-OurHome-Request-Id': requestId,
    },
    body,
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { reply: 'returned through Vercel hedge' });
  assert.equal(seen.length, 2);
  assert.equal(seen[0].url, '/api/chat/regenerate');
  assert.equal(seen[1].url, 'https://ourhome-frontend.vercel.app/api/chat/regenerate');
  assert.ok(seen.every(item => item.method === 'POST'));
  assert.ok(seen.every(item => item.requestId === requestId));
  assert.ok(seen.every(item => item.authorization === 'Bearer test-token'));
  assert.ok(seen.every(item => item.body === body));
  assert.equal(primarySignal?.aborted, true, 'the abandoned primary waiter should be cancelled after the hedge wins');
});

test('a stalled Vercel hedge is joined by Render Relay before the proxy timeout', async () => {
  const fresh = await import(`../src/api.js?generation-relay-hedge=${Date.now()}`);
  fresh.__apiFetchTest.setGenerationVercelHedgeDelayForTest(0);
  fresh.__apiFetchTest.setGenerationRelayHedgeDelayForTest(0);
  storage.set('ourhome_token', 'test-token');
  const requestId = 'generation-relay-hedge-1234';
  const body = JSON.stringify({ session_id: 22, model: 'model-a' });
  const seen = [];
  let primarySignal = null;
  let vercelSignal = null;

  globalThis.fetch = async (url, options = {}) => {
    const headers = new Headers(options.headers || {});
    seen.push({
      url: String(url),
      method: String(options.method || 'GET').toUpperCase(),
      requestId: headers.get('X-OurHome-Request-Id'),
      authorization: headers.get('Authorization'),
      body: options.body || '',
    });

    if (String(url) === '/api/chat/regenerate') {
      primarySignal = options.signal;
      return new Promise((resolve, reject) => {
        options.signal?.addEventListener('abort', () => reject(new Error('primary waiter aborted')), { once: true });
      });
    }
    if (String(url) === 'https://ourhome-frontend.vercel.app/api/chat/regenerate') {
      vercelSignal = options.signal;
      return new Promise((resolve, reject) => {
        options.signal?.addEventListener('abort', () => reject(new Error('Vercel waiter aborted')), { once: true });
      });
    }
    if (String(url) === 'https://ourhome-network-relay.onrender.com/api/chat/regenerate') {
      return new Response('{"reply":"returned through Render Relay"}', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    throw new Error(`unexpected URL ${url}`);
  };

  const response = await fresh.apiFetch('/api/chat/regenerate', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-OurHome-Request-Id': requestId,
    },
    body,
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { reply: 'returned through Render Relay' });
  assert.deepEqual(seen.map(item => item.url), [
    '/api/chat/regenerate',
    'https://ourhome-frontend.vercel.app/api/chat/regenerate',
    'https://ourhome-network-relay.onrender.com/api/chat/regenerate',
  ]);
  assert.ok(seen.every(item => item.method === 'POST'));
  assert.ok(seen.every(item => item.requestId === requestId));
  assert.ok(seen.every(item => item.authorization === 'Bearer test-token'));
  assert.ok(seen.every(item => item.body === body));
  assert.equal(primarySignal?.aborted, true);
  assert.equal(vercelSignal?.aborted, true);
});

test('a Vercel-primary generation is rescued by a proactive Render Relay hedge', async () => {
  const fresh = await import(`../src/api.js?generation-vercel-primary-relay=${Date.now()}`);
  fresh.__apiFetchTest.setGenerationRelayHedgeDelayForTest(0);
  storage.set('ourhome_token', 'test-token');
  const requestId = 'generation-vercel-primary-1234';
  const body = JSON.stringify({ session_id: 22, model: 'model-a' });
  const seen = [];
  let primarySignal = null;

  globalThis.fetch = async (url, options = {}) => {
    const headers = new Headers(options.headers || {});
    seen.push({
      url: String(url),
      requestId: headers.get('X-OurHome-Request-Id'),
      authorization: headers.get('Authorization'),
      body: options.body || '',
    });
    if (String(url) === 'https://ourhome-frontend.vercel.app/api/chat/regenerate') {
      primarySignal = options.signal;
      return new Promise((resolve, reject) => {
        options.signal?.addEventListener('abort', () => reject(new Error('Vercel primary aborted')), { once: true });
      });
    }
    if (String(url) === 'https://ourhome-network-relay.onrender.com/api/chat/regenerate') {
      return new Response('{"reply":"rescued by relay"}', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    throw new Error(`unexpected URL ${url}`);
  };

  const response = await fresh.apiFetch('https://ourhome-frontend.vercel.app/api/chat/regenerate', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-OurHome-Request-Id': requestId,
    },
    body,
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { reply: 'rescued by relay' });
  assert.deepEqual(seen.map(item => item.url), [
    'https://ourhome-frontend.vercel.app/api/chat/regenerate',
    'https://ourhome-network-relay.onrender.com/api/chat/regenerate',
  ]);
  assert.ok(seen.every(item => item.requestId === requestId));
  assert.ok(seen.every(item => item.authorization === 'Bearer test-token'));
  assert.ok(seen.every(item => item.body === body));
  assert.equal(primarySignal?.aborted, true);
});

test('idempotent generation relay retries 502 and transport drops with the same request identity', async () => {
  const fresh = await import(`../src/api.js?generation-relay-cold-start=${Date.now()}`);
  fresh.__apiFetchTest.setGenerationRelayRetryDelaysForTest([0, 0, 0]);
  storage.set('ourhome_token', 'test-token');
  const requestId = 'generation-cold-start-12345678';
  const body = JSON.stringify({ session_id: 22, model: 'model-a' });
  const seen = [];
  let relayCalls = 0;

  globalThis.fetch = async (url, options = {}) => {
    const headers = new Headers(options.headers || {});
    const entry = {
      url: String(url),
      method: String(options.method || 'GET').toUpperCase(),
      requestId: headers.get('X-OurHome-Request-Id'),
      body: options.body || '',
    };
    seen.push(entry);

    if (entry.url === '/api/chat/regenerate') {
      return new Response('{"error":"gateway timeout"}', {
        status: 504, headers: { 'Content-Type': 'application/json' },
      });
    }
    if (entry.url === 'https://ourhome-network-relay.onrender.com/api/chat/regenerate') {
      relayCalls += 1;
      if (relayCalls === 1) {
        return new Response('{"error":"relay waking"}', {
          status: 502, headers: { 'Content-Type': 'application/json' },
        });
      }
      if (relayCalls === 2) throw new TypeError('relay connection reset during cold start');
      return new Response('{"reply":"generation recovered"}', {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    }
    throw new Error(`unexpected URL ${entry.url}`);
  };

  const response = await fresh.apiFetch('/api/chat/regenerate', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-OurHome-Request-Id': requestId,
    },
    body,
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { reply: 'generation recovered' });
  assert.equal(relayCalls, 3);
  assert.equal(seen.length, 4);
  assert.equal(seen[0].url, '/api/chat/regenerate');
  assert.ok(seen.slice(1).every(item => item.url === 'https://ourhome-network-relay.onrender.com/api/chat/regenerate'));
  assert.ok(seen.every(item => item.method === 'POST'));
  assert.ok(seen.every(item => item.requestId === requestId));
  assert.ok(seen.every(item => item.body === body));
});

test('idempotent generation relay does not retry a structured backend error', async () => {
  const fresh = await import(`../src/api.js?generation-relay-final-error=${Date.now()}`);
  fresh.__apiFetchTest.setGenerationRelayRetryDelaysForTest([0, 0, 0]);
  storage.set('ourhome_token', 'test-token');
  const requestId = 'generation-final-error-1234';
  let relayCalls = 0;

  globalThis.fetch = async url => {
    if (String(url) === '/api/chat/regenerate') {
      return new Response('{"error":"bad gateway"}', { status: 504, headers: { 'Content-Type': 'application/json' } });
    }
    if (String(url) === 'https://ourhome-network-relay.onrender.com/api/chat/regenerate') {
      relayCalls += 1;
      return new Response('{"error":"provider rejected request","userMessage":"模型站点暂时不可用"}', {
        status: 503, headers: { 'Content-Type': 'application/json' },
      });
    }
    throw new Error(`unexpected URL ${url}`);
  };

  const response = await fresh.apiFetch('/api/chat/regenerate', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-OurHome-Request-Id': requestId,
    },
    body: JSON.stringify({ session_id: 22, model: 'model-a' }),
  });

  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    error: 'provider rejected request',
    userMessage: '模型站点暂时不可用',
  });
  assert.equal(relayCalls, 1);
});
