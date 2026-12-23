import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchLoginWithFallback } from '../src/loginRouteFallback.js';

function response(status, body = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('login falls back to the Netlify branch deploy when the primary cannot connect', async () => {
  const calls = [];
  const result = await fetchLoginWithFallback({
    primaryUrl: 'https://extraordinary-praline-7f5873.netlify.app/api/login',
    alternateUrl: 'https://main--extraordinary-praline-7f5873.netlify.app/api/login',
    password: 'not-logged',
    fetchImpl: async url => {
      calls.push(url);
      if (calls.length === 1) throw new TypeError('Failed to fetch');
      return response(200, { token: 'valid-token' });
    },
  });

  assert.equal(result.status, 200);
  assert.deepEqual(calls, [
    'https://extraordinary-praline-7f5873.netlify.app/api/login',
    'https://main--extraordinary-praline-7f5873.netlify.app/api/login',
  ]);
});

test('login falls back on gateway errors, but not application authentication errors', async () => {
  let calls = 0;
  const recovered = await fetchLoginWithFallback({
    primaryUrl: '/api/login',
    alternateUrl: 'https://main--extraordinary-praline-7f5873.netlify.app/api/login',
    password: 'secret',
    fetchImpl: async () => {
      calls += 1;
      return calls === 1 ? response(503, { error: 'upstream unavailable' }) : response(200, { token: 'ok' });
    },
  });
  assert.equal(recovered.status, 200);
  assert.equal(calls, 2);

  calls = 0;
  const denied = await fetchLoginWithFallback({
    primaryUrl: '/api/login',
    alternateUrl: 'https://main--extraordinary-praline-7f5873.netlify.app/api/login',
    password: 'wrong',
    fetchImpl: async () => {
      calls += 1;
      return response(401, { error: '密码错误' });
    },
  });
  assert.equal(denied.status, 401);
  assert.equal(calls, 1);
});

test('login never retries a rate limit on the alternate route', async () => {
  let calls = 0;
  const result = await fetchLoginWithFallback({
    primaryUrl: '/api/login',
    alternateUrl: 'https://main--extraordinary-praline-7f5873.netlify.app/api/login',
    password: 'secret',
    fetchImpl: async () => {
      calls += 1;
      return response(429, { error: '尝试次数太多' });
    },
  });
  assert.equal(result.status, 429);
  assert.equal(calls, 1);
});

test('login reports a clear connection error when both routes are unreachable', async () => {
  await assert.rejects(
    fetchLoginWithFallback({
      primaryUrl: '/api/login',
      alternateUrl: 'https://main--extraordinary-praline-7f5873.netlify.app/api/login',
      password: 'secret',
      fetchImpl: async () => { throw new TypeError('network unavailable'); },
    }),
    error => error.code === 'OURHOME_LOGIN_NETWORK_UNAVAILABLE' && /主线路和备用线路都无法连接/.test(error.message),
  );
});
