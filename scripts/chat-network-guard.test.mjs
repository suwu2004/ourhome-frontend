import test from 'node:test';
import assert from 'node:assert/strict';

const originalFetch = globalThis.fetch;
const originalLocation = globalThis.location;
const originalNavigator = globalThis.navigator;
const originalLocalStorage = globalThis.localStorage;

let mode = 'dedupe';
let historyMessage = 'recover me';
let historyReasoning = 'native thought';
let postCalls = 0;
let historyCalls = 0;
let relayCalls = 0;
let vercelCalls = 0;
let lastRelayRequest = null;
let seenChatRequests = [];
let primarySignal = null;
let vercelSignal = null;
const storageValues = new Map();

Object.defineProperty(globalThis, 'location', {
  configurable: true,
  value: { origin: 'https://ourhome.example' },
});
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { onLine: true },
});
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem(key) { return storageValues.has(key) ? storageValues.get(key) : null; },
    setItem(key, value) { storageValues.set(key, String(value)); },
    removeItem(key) { storageValues.delete(key); },
    clear() { storageValues.clear(); },
  },
});

globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input), 'https://ourhome.example');
  const method = String(init.method || 'GET').toUpperCase();
  if (method === 'POST' && /\/api\/chat\/?$/.test(url.pathname)) {
    postCalls += 1;
    if (mode === 'recover') throw new TypeError('simulated mobile network drop');
    if (mode === 'render-proactive') {
      const requestHeaders = new Headers(init.headers || undefined);
      seenChatRequests.push({
        url: url.toString(),
        requestId: requestHeaders.get('X-OurHome-Request-Id'),
        authorization: requestHeaders.get('Authorization'),
        body: init.body,
      });
      if (url.hostname === 'ourhome.example') {
        primarySignal = init.signal;
        return new Promise((resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new Error('primary waiter aborted')), { once: true });
        });
      }
      if (url.hostname === 'ourhome-frontend.vercel.app') {
        vercelCalls += 1;
        vercelSignal = init.signal;
        return new Promise((resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new Error('Vercel waiter aborted')), { once: true });
        });
      }
      if (url.hostname === 'ourhome-network-relay.onrender.com') {
        relayCalls += 1;
        return new Response(JSON.stringify({ reply: 'recovered through proactive Render Relay', id: 92 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`unexpected proactive hedge host ${url.hostname}`);
    }
    if (mode === 'render-primary-vercel') {
      const requestHeaders = new Headers(init.headers || undefined);
      seenChatRequests.push({
        url: url.toString(),
        requestId: requestHeaders.get('X-OurHome-Request-Id'),
        authorization: requestHeaders.get('Authorization'),
        body: init.body,
      });
      if (url.hostname === 'ourhome-frontend.vercel.app') {
        primarySignal = init.signal;
        return new Promise((resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new Error('Vercel primary aborted')), { once: true });
        });
      }
      if (url.hostname === 'ourhome-network-relay.onrender.com') {
        relayCalls += 1;
        return new Response(JSON.stringify({ reply: 'rescued through Render Relay', id: 93 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`unexpected Vercel-primary hedge host ${url.hostname}`);
    }
    if (mode === 'hedge') {
      if (url.hostname === 'ourhome.example') {
        await new Promise(resolve => setTimeout(resolve, 80));
        return new Response('upstream timed out', { status: 504 });
      }
      if (url.hostname === 'ourhome-frontend.vercel.app') {
        vercelCalls += 1;
        const proxyHeaders = new Headers(init.headers || undefined);
        lastRelayRequest = {
          requestId: proxyHeaders.get('X-OurHome-Request-Id'),
          authorization: proxyHeaders.get('Authorization'),
          body: init.body,
        };
        return new Response(JSON.stringify({ reply: 'hedged through Vercel proxy', id: 90 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`unexpected Chat POST host ${url.hostname}`);
    }
    if (mode === 'network-relay' || mode === 'status-relay') {
      if (url.hostname === 'ourhome.example') {
        if (mode === 'network-relay') throw new TypeError('simulated mobile network drop');
        return new Response('{"error":"bad gateway"}', { status: 502, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.hostname === 'ourhome-frontend.vercel.app') {
        vercelCalls += 1;
        return new Response('{"error":"vercel proxy unavailable"}', { status: 504, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.hostname === 'ourhome-network-relay.onrender.com') {
        relayCalls += 1;
        const relayHeaders = new Headers(init.headers || undefined);
        lastRelayRequest = {
          requestId: relayHeaders.get('X-OurHome-Request-Id'),
          authorization: relayHeaders.get('Authorization'),
          body: init.body,
        };
        return new Response(JSON.stringify({ reply: 'relayed after route failure', id: 89 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`unexpected Chat POST host ${url.hostname}`);
    }
    if (mode === 'relay-cold-long') {
      if (url.hostname === 'ourhome.example') {
        return new Response('{"error":"gateway timeout"}', { status: 504, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.hostname === 'ourhome-frontend.vercel.app') {
        vercelCalls += 1;
        return new Response('{"error":"vercel proxy unavailable"}', { status: 504, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.hostname === 'ourhome-network-relay.onrender.com') {
        relayCalls += 1;
        const relayHeaders = new Headers(init.headers || undefined);
        lastRelayRequest = {
          requestId: relayHeaders.get('X-OurHome-Request-Id'),
          authorization: relayHeaders.get('Authorization'),
          body: init.body,
        };
        if (relayCalls <= 2) throw new TypeError('simulated relay cold-start transport failure');
        if (relayCalls <= 4) {
          return new Response('{"error":"waking"}', { status: 503, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response(JSON.stringify({ reply: 'relay recovered after cold start', id: 91 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`unexpected Chat POST host ${url.hostname}`);
    }
    if (mode === 'relay' || mode === 'relay-cold') {
      if (url.hostname === 'ourhome.example') {
        return new Response('{"error":"gateway timeout"}', { status: 504, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.hostname === 'ourhome-frontend.vercel.app') {
        vercelCalls += 1;
        return new Response('{"error":"vercel proxy unavailable"}', { status: 504, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.hostname === 'ourhome-network-relay.onrender.com') {
        relayCalls += 1;
        if (mode === 'relay-cold' && relayCalls === 1) {
          return new Response('{"error":"waking"}', { status: 503, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response(JSON.stringify({ reply: 'relayed once', id: 88 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`unexpected Chat POST host ${url.hostname}`);
    }
    await new Promise(resolve => setTimeout(resolve, 60));
    return new Response(JSON.stringify({ reply: 'only once', id: 88 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  if (method === 'GET' && /\/api\/sessions\/22\/messages$/.test(url.pathname)) {
    historyCalls += 1;
    const rows = [
      { id: 77, session_id: 22, role: 'user', content: historyMessage, attachment_url: null, created_at: new Date().toISOString() },
      { id: 78, session_id: 22, role: 'assistant', content: 'recovered reply', reasoning_content: historyReasoning, requested_model: 'model-a', model_name: 'model-a', input_tokens: 10, output_tokens: 20, created_at: new Date(Date.now() + 10).toISOString() },
    ];
    return new Response(JSON.stringify({ messages: rows, hasMore: true, nextBefore: 'older-page' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  throw new Error(`unexpected fetch ${method} ${url}`);
};

const { __chatNetworkGuardTest: guardTest } = await import(`../src/chatNetworkGuard.js?test=${Date.now()}`);

test.afterEach(() => {
  mode = 'dedupe';
  historyMessage = 'recover me';
  historyReasoning = 'native thought';
  postCalls = 0;
  historyCalls = 0;
  relayCalls = 0;
  vercelCalls = 0;
  lastRelayRequest = null;
  seenChatRequests = [];
  primarySignal = null;
  vercelSignal = null;
  guardTest.setRelayHedgeDelayForTest(12_000);
  guardTest.setRenderRelayHedgeDelayForTest(20_000);
  guardTest.setRelayRetryDelaysForTest();
  guardTest.clearPersistedSendsForTest();
});

test.after(() => {
  globalThis.fetch = originalFetch;
  if (originalLocation === undefined) delete globalThis.location;
  else Object.defineProperty(globalThis, 'location', { configurable: true, value: originalLocation });
  if (originalNavigator === undefined) delete globalThis.navigator;
  else Object.defineProperty(globalThis, 'navigator', { configurable: true, value: originalNavigator });
  if (originalLocalStorage === undefined) delete globalThis.localStorage;
  else Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: originalLocalStorage });
});

test('two concurrent copies of one Chat send produce one POST', async () => {
  mode = 'dedupe';
  postCalls = 0;
  const makeOptions = requestId => ({
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer test',
      'X-OurHome-Request-Id': requestId,
    },
    body: JSON.stringify({ session_id: 22, message: 'same turn', model: 'model-a' }),
  });
  const [left, right] = await Promise.all([
    globalThis.fetch('https://ourhome.example/api/chat', makeOptions('chat-first-12345678')),
    globalThis.fetch('https://ourhome.example/api/chat', makeOptions('chat-second-87654321')),
  ]);
  const [leftBody, rightBody] = await Promise.all([left.json(), right.json()]);
  assert.equal(postCalls, 1);
  assert.deepEqual(leftBody, rightBody);
  assert.equal(leftBody.reply, 'only once');
});

test('recovery history requests are bounded to the newest 500 messages', () => {
  const info = guardTest.chatRequestInfo('https://ourhome.example/api/chat', {
    method: 'POST',
    body: JSON.stringify({ session_id: 22, message: 'bounded recovery', model: 'model-a' }),
  });
  const sameRoute = new URL(guardTest.sameRouteHistoryUrl(info));
  assert.equal(sameRoute.pathname, '/api/sessions/22/messages');
  assert.equal(sameRoute.searchParams.get('limit'), '500');
});

test('Chat falls back to history recovery when both primary and relay transport attempts fail', async () => {
  mode = 'recover';
  // This test isolates the one-relay-failure recovery path. Repeated wake-up
  // failures are covered by the dedicated cold-start retry test below.
  guardTest.setRelayRetryDelaysForTest([]);
  // Keep this recovery test fast; separate cold-start tests cover the full retry window.
  guardTest.setRelayRetryDelaysForTest([1]);
  historyReasoning = '【OurHome可见思考摘要v1】: 我先核对这条消息的重点，再补回回复。';
  historyMessage = 'recover me';
  postCalls = 0;
  historyCalls = 0;
  const response = await globalThis.fetch('https://ourhome.example/api/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer test',
      'X-OurHome-Request-Id': 'chat-recover-12345678',
    },
    body: JSON.stringify({ session_id: 22, message: 'recover me', model: 'model-a' }),
  });
  const data = await response.json();
  assert.equal(postCalls, 4, 'one primary, one Vercel proxy, and two same-id Render relay attempts before history recovery');
  assert.equal(historyCalls, 1);
  assert.equal(data.reply, 'recovered reply');
  assert.equal(data.thinking, '我先核对这条消息的重点，再补回回复。');
  assert.equal(data.recoveredAfterNetworkLoss, true);
  assert.equal(response.headers.get('X-OurHome-Chat-Recovered'), '1');
});

test('an unfinished Chat send survives a page refresh and the rebuilt page performs zero new POSTs', async () => {
  mode = 'recover';
  historyMessage = 'survive refresh';
  postCalls = 0;
  historyCalls = 0;

  const options = {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer test',
      'X-OurHome-Request-Id': 'chat-new-page-87654321',
    },
    body: JSON.stringify({ session_id: 22, message: 'survive refresh', model: 'model-a' }),
  };
  const info = guardTest.chatRequestInfo('https://ourhome.example/api/chat', options);
  // Simulate Android suspending or evicting the WebView for several hours.
  info.startedAt = Date.now() - 6 * 60 * 60 * 1000;
  guardTest.rememberPendingSend(info, 'chat-before-refresh-12345678');

  const response = await globalThis.fetch('https://ourhome.example/api/chat', options);
  const data = await response.json();

  assert.equal(postCalls, 0);
  assert.equal(historyCalls, 1);
  assert.equal(data.reply, 'recovered reply');
  assert.equal(data.recoveredAfterNetworkLoss, true);
  assert.equal(response.headers.get('X-OurHome-Request-Id'), 'chat-before-refresh-12345678');
  assert.equal(guardTest.pendingSendFor(info), null);
});

test('an uncertain mobile send remains reserved for seven days across long offline gaps', () => {
  const options = {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer test',
    },
    body: JSON.stringify({ session_id: 22, message: 'late retry', model: 'model-a' }),
  };
  const info = guardTest.chatRequestInfo('https://ourhome.example/api/chat', options);
  info.startedAt = Date.now() - 6 * 60 * 60 * 1000;
  guardTest.rememberPendingSend(info, 'chat-offline-12345678');

  const pending = guardTest.pendingSendFor(info);
  assert.equal(guardTest.PERSISTED_SEND_TTL_MS, 7 * 24 * 60 * 60 * 1000);
  assert.equal(pending?.requestId, 'chat-offline-12345678');
  assert.equal(pending?.expiresAt, info.startedAt + 7 * 24 * 60 * 60 * 1000);
});

test('after a completed turn clears its refresh marker, the same text can be intentionally sent again', async () => {
  mode = 'dedupe';
  postCalls = 0;
  historyCalls = 0;
  const options = {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer test',
      'X-OurHome-Request-Id': 'chat-repeat-intent-12345678',
    },
    body: JSON.stringify({ session_id: 22, message: 'same words on purpose', model: 'model-a' }),
  };

  const response = await globalThis.fetch('https://ourhome.example/api/chat', options);
  await response.json();

  assert.equal(postCalls, 1);
  assert.equal(historyCalls, 0);
  assert.equal(guardTest.pendingSendFor(guardTest.chatRequestInfo('https://ourhome.example/api/chat', options)), null);
});

test('a slow primary is rescued by the same idempotent request through the relay before Netlify times out', async () => {
  mode = 'hedge';
  postCalls = 0;
  relayCalls = 0;
  vercelCalls = 0;
  historyCalls = 0;
  lastRelayRequest = null;
  guardTest.setRelayHedgeDelayForTest(10);
  const requestId = 'chat-hedge-early-12345678';
  const body = JSON.stringify({ session_id: 22, message: 'finish before the edge timeout', model: 'model-a' });
  const startedAt = Date.now();
  const response = await globalThis.fetch('https://ourhome.example/api/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer test',
      'X-OurHome-Request-Id': requestId,
    },
    body,
  });
  const elapsed = Date.now() - startedAt;
  const data = await response.json();

  assert.equal(response.status, 200);
  assert.equal(data.reply, 'hedged through Vercel proxy');
  assert.ok(elapsed < 70, `Vercel proxy should win before the simulated 80ms Netlify timeout (elapsed ${elapsed}ms)`);
  assert.equal(postCalls, 2, 'one Netlify attempt and one idempotent Vercel proxy attempt');
  assert.equal(vercelCalls, 1);
  assert.equal(relayCalls, 0);
  assert.equal(historyCalls, 0);
  assert.deepEqual(lastRelayRequest, {
    requestId,
    authorization: 'Bearer test',
    body,
  });
});

test('a stalled Netlify Chat starts Render Relay proactively before the edge timeout', async () => {
  mode = 'render-proactive';
  postCalls = 0;
  relayCalls = 0;
  vercelCalls = 0;
  historyCalls = 0;
  guardTest.setRelayHedgeDelayForTest(10);
  guardTest.setRenderRelayHedgeDelayForTest(20);

  const requestId = 'chat-render-proactive-123456';
  const body = JSON.stringify({ session_id: 22, message: 'finish before the edge timeout', model: 'model-a' });
  const response = await globalThis.fetch('https://ourhome.example/api/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer test',
      'X-OurHome-Request-Id': requestId,
    },
    body,
  });
  const data = await response.json();

  assert.equal(response.status, 200);
  assert.equal(data.reply, 'recovered through proactive Render Relay');
  assert.deepEqual(seenChatRequests.map(item => item.url), [
    'https://ourhome.example/api/chat',
    'https://ourhome-frontend.vercel.app/api/chat',
    'https://ourhome-network-relay.onrender.com/api/chat',
  ]);
  assert.ok(seenChatRequests.every(item => item.requestId === requestId));
  assert.ok(seenChatRequests.every(item => item.authorization === 'Bearer test'));
  assert.ok(seenChatRequests.every(item => item.body === body));
  assert.equal(primarySignal?.aborted, true);
  assert.equal(vercelSignal?.aborted, true);
});

test('a Vercel-primary Chat skips a duplicate Vercel request and is rescued by Render Relay', async () => {
  mode = 'render-primary-vercel';
  postCalls = 0;
  relayCalls = 0;
  vercelCalls = 0;
  historyCalls = 0;
  guardTest.setRenderRelayHedgeDelayForTest(10);

  const requestId = 'chat-vercel-primary-123456';
  const body = JSON.stringify({ session_id: 22, message: 'rescue the Vercel primary', model: 'model-a' });
  const response = await globalThis.fetch('https://ourhome-frontend.vercel.app/api/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer test',
      'X-OurHome-Request-Id': requestId,
    },
    body,
  });
  const data = await response.json();

  assert.equal(response.status, 200);
  assert.equal(data.reply, 'rescued through Render Relay');
  assert.equal(vercelCalls, 0, 'do not send the same request twice through the Vercel origin');
  assert.equal(relayCalls, 1);
  assert.equal(postCalls, 2);
});

test('a fast successful primary cancels the scheduled relay hedge', async () => {
  mode = 'dedupe';
  postCalls = 0;
  relayCalls = 0;
  historyCalls = 0;
  guardTest.setRelayHedgeDelayForTest(100);
  const response = await globalThis.fetch('https://ourhome.example/api/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer test',
      'X-OurHome-Request-Id': 'chat-primary-wins-12345678',
    },
    body: JSON.stringify({ session_id: 22, message: 'primary is healthy', model: 'model-a' }),
  });
  const data = await response.json();

  await new Promise(resolve => setTimeout(resolve, 120));
  assert.equal(data.reply, 'only once');
  assert.equal(postCalls, 1);
  assert.equal(relayCalls, 0);
  assert.equal(historyCalls, 0);
});

test('a primary transport exception retries the same Chat request once through the idempotent relay', async () => {
  mode = 'network-relay';
  postCalls = 0;
  relayCalls = 0;
  historyCalls = 0;
  lastRelayRequest = null;
  const requestId = 'chat-network-relay-12345678';
  const body = JSON.stringify({ session_id: 22, message: 'recover by relay', model: 'model-a' });
  const response = await globalThis.fetch('https://ourhome.example/api/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer test',
      'X-OurHome-Request-Id': requestId,
    },
    body,
  });
  const data = await response.json();

  assert.equal(response.status, 200);
  assert.equal(data.reply, 'relayed after route failure');
  assert.equal(postCalls, 3, 'one primary attempt, one Vercel proxy fallback, and one Render relay attempt');
  assert.equal(vercelCalls, 1);
  assert.equal(relayCalls, 1);
  assert.equal(historyCalls, 0);
  assert.deepEqual(lastRelayRequest, {
    requestId,
    authorization: 'Bearer test',
    body,
  });
});

test('a transient 502 response retries Chat through the relay without changing the request id', async () => {
  mode = 'status-relay';
  postCalls = 0;
  relayCalls = 0;
  historyCalls = 0;
  lastRelayRequest = null;
  const requestId = 'chat-status-relay-12345678';
  const body = JSON.stringify({ session_id: 22, message: 'recover from gateway 502', model: 'model-a' });
  const response = await globalThis.fetch('https://ourhome.example/api/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer test',
      'X-OurHome-Request-Id': requestId,
    },
    body,
  });
  const data = await response.json();

  assert.equal(response.status, 200);
  assert.equal(data.reply, 'relayed after route failure');
  assert.equal(postCalls, 3);
  assert.equal(vercelCalls, 1);
  assert.equal(relayCalls, 1);
  assert.equal(historyCalls, 0);
  assert.equal(lastRelayRequest?.requestId, requestId);
});

test('a cold relay is retried through transport failures and transient 503s without changing request identity', async () => {
  mode = 'relay-cold-long';
  postCalls = 0;
  relayCalls = 0;
  historyCalls = 0;
  lastRelayRequest = null;
  guardTest.setRelayRetryDelaysForTest([1, 1, 1, 1]);
  const requestId = 'chat-relay-cold-retry-12345678';
  const body = JSON.stringify({ session_id: 22, message: 'wait for the relay to wake', model: 'model-a' });
  const response = await globalThis.fetch('https://ourhome.example/api/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer test',
      'X-OurHome-Request-Id': requestId,
    },
    body,
  });
  const data = await response.json();

  assert.equal(response.status, 200);
  assert.equal(data.reply, 'relay recovered after cold start');
  assert.equal(relayCalls, 5, 'two connection errors and two 503s must be retried');
  assert.equal(vercelCalls, 1, 'the Vercel proxy is tried once before the Render cold-start retries');
  assert.equal(postCalls, 7, 'one primary, one Vercel, and five same-id Render relay attempts');
  assert.equal(historyCalls, 0);
  assert.deepEqual(lastRelayRequest, {
    requestId,
    authorization: 'Bearer test',
    body,
  });
});

for (const relayMode of ['relay', 'relay-cold']) {
  test(`Netlify Chat 504 retries through the idempotent relay (${relayMode})`, async () => {
    mode = relayMode;
    postCalls = 0;
    relayCalls = 0;
    const requestId = `chat-relay-${relayMode}-12345678`;
    const body = JSON.stringify({ session_id: 22, message: 'long generation', model: 'model-a' });
    const response = await globalThis.fetch('https://ourhome.example/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer test',
        'X-OurHome-Request-Id': requestId,
      },
      body,
    });
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.equal(data.reply, 'relayed once');
    assert.equal(postCalls, relayMode === 'relay' ? 3 : 4);
    assert.equal(vercelCalls, 1);
    assert.equal(relayCalls, relayMode === 'relay' ? 1 : 2);
    assert.equal(guardTest.pendingSendFor(guardTest.chatRequestInfo('https://ourhome.example/api/chat', {
      method: 'POST', body,
    })), null);
  });
}
