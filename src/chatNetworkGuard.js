import { readStoredThinkingSummary } from './appHelpers.js';

const RETRYABLE_CHAT_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);
const RELAYABLE_CHAT_STATUS = new Set([502, 503, 504]);
const RECOVERY_WINDOW_MS = 5 * 60 * 1000;
// Keep an unfinished-send marker across long Android WebView pauses and process eviction.
// Recovery with an existing marker performs history GETs only; it never repeats the paid Chat POST.
const PERSISTED_SEND_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PERSISTED_SEND_STORAGE_KEY = 'ourhome_chat_pending_sends:v1';
const MAX_PERSISTED_SENDS = 6;
const DIRECT_BACKEND = String(import.meta.env?.VITE_DIRECT_BACKEND_URL || 'https://ourhome-backend.onrender.com').replace(/\/$/, '');
const CHAT_VERCEL_PROXY_ORIGIN = 'https://ourhome-frontend.vercel.app';
const CHAT_RELAY_ORIGIN = 'https://ourhome-network-relay.onrender.com';
const CHAT_VERCEL_PROXY_TIMEOUT_MS = 125_000;
const CHAT_RELAY_PROXY_TIMEOUT_MS = 305_000;
const DEFAULT_RELAY_COLD_START_RETRY_DELAYS_MS = [1500, 3000, 5000, 8000, 12000, 15000, 15000];
let relayColdStartRetryDelaysMs = [...DEFAULT_RELAY_COLD_START_RETRY_DELAYS_MS];
const RELAY_RETRYABLE_STATUS = new Set([502, 503, 504]);
// Begin the 120-second Vercel proxy hedge well before Netlify's fixed 26-second cutoff.
const CHAT_RELAY_HEDGE_DELAY_MS = 12_000;
let chatRelayHedgeDelayMs = CHAT_RELAY_HEDGE_DELAY_MS;
const CHAT_RENDER_RELAY_HEDGE_DELAY_MS = 20_000;
let chatRenderRelayHedgeDelayMs = CHAT_RENDER_RELAY_HEDGE_DELAY_MS;
const activeChatRequests = new Map();
const nativeFetch = globalThis.fetch?.bind(globalThis);

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function logicalFingerprint(value) {
  const text = String(value || '');
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= BigInt(text.charCodeAt(index));
    hash = BigInt.asUintN(64, hash * prime);
  }
  return hash.toString(16).padStart(16, '0');
}

function chatRequestInfo(input, init = {}) {
  const method = String(init.method || input?.method || 'GET').toUpperCase();
  if (method !== 'POST') return null;
  let url;
  try {
    const raw = typeof input === 'string' || input instanceof URL ? String(input) : String(input?.url || '');
    url = new URL(raw, globalThis.location?.origin || 'https://ourhome.local');
  } catch {
    return null;
  }
  if (!/(?:^|\/api)\/chat\/?$/.test(url.pathname)) return null;

  let body;
  try {
    body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
  } catch {
    return null;
  }
  if (!body?.session_id) return null;

  const logical = {
    session_id: String(body.session_id),
    message: String(body.message || ''),
    model: String(body.model || ''),
    attachment_url: String(body.attachment_url || ''),
    attachment_type: String(body.attachment_type || ''),
    attachment_name: String(body.attachment_name || ''),
  };
  const key = JSON.stringify(logical);
  return {
    url,
    body,
    logical,
    key,
    fingerprint: logicalFingerprint(key),
    startedAt: Date.now(),
  };
}

function requestHeaders(input, init = {}) {
  return new Headers(init.headers || input?.headers || undefined);
}

function safeRequestId(headers) {
  const current = String(headers.get('X-OurHome-Request-Id') || '').trim();
  if (/^[A-Za-z0-9._:-]{8,160}$/.test(current)) return current;
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `chat-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function browserStorage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

function validPersistedSend(entry, now = Date.now()) {
  return Boolean(
    entry
    && /^[a-f0-9]{16}$/.test(String(entry.fingerprint || ''))
    && /^[A-Za-z0-9._:-]{8,160}$/.test(String(entry.requestId || ''))
    && Number.isFinite(Number(entry.startedAt))
    && Number(entry.startedAt) > 0
    && Number.isFinite(Number(entry.expiresAt))
    && Number(entry.expiresAt) > now,
  );
}

function readPersistedSends(now = Date.now()) {
  const storage = browserStorage();
  if (!storage) return [];
  try {
    const parsed = JSON.parse(storage.getItem(PERSISTED_SEND_STORAGE_KEY) || '[]');
    const source = Array.isArray(parsed) ? parsed : [];
    const valid = source.filter(entry => validPersistedSend(entry, now)).slice(-MAX_PERSISTED_SENDS);
    if (valid.length !== source.length) {
      if (valid.length) storage.setItem(PERSISTED_SEND_STORAGE_KEY, JSON.stringify(valid));
      else storage.removeItem(PERSISTED_SEND_STORAGE_KEY);
    }
    return valid;
  } catch {
    try { storage.removeItem(PERSISTED_SEND_STORAGE_KEY); } catch { /* ignore local cleanup failures */ }
    return [];
  }
}

function pendingSendFor(info) {
  if (!info) return null;
  return readPersistedSends().find(entry => entry.fingerprint === info.fingerprint) || null;
}

function rememberPendingSend(info, requestId) {
  const storage = browserStorage();
  if (!storage || !info?.fingerprint || !requestId) return null;
  const startedAt = Number(info.startedAt) || Date.now();
  const entry = {
    fingerprint: info.fingerprint,
    requestId,
    startedAt,
    expiresAt: startedAt + PERSISTED_SEND_TTL_MS,
  };
  try {
    const next = readPersistedSends()
      .filter(item => item.fingerprint !== info.fingerprint)
      .concat(entry)
      .slice(-MAX_PERSISTED_SENDS);
    storage.setItem(PERSISTED_SEND_STORAGE_KEY, JSON.stringify(next));
    return entry;
  } catch {
    return null;
  }
}

function forgetPendingSend(info, requestId = '') {
  const storage = browserStorage();
  if (!storage || !info?.fingerprint) return;
  try {
    const next = readPersistedSends().filter(entry => (
      entry.fingerprint !== info.fingerprint
      || (requestId && entry.requestId !== requestId)
    ));
    if (next.length) storage.setItem(PERSISTED_SEND_STORAGE_KEY, JSON.stringify(next));
    else storage.removeItem(PERSISTED_SEND_STORAGE_KEY);
  } catch {
    // This is a best-effort transport marker only. Never break Chat for storage cleanup.
  }
}

function clearPersistedSendsForTest() {
  const storage = browserStorage();
  try { storage?.removeItem(PERSISTED_SEND_STORAGE_KEY); } catch { /* ignore */ }
}

function sameRouteHistoryUrl(info) {
  const path = info.url.pathname.startsWith('/api/')
    ? `/api/sessions/${encodeURIComponent(info.logical.session_id)}/messages`
    : `/sessions/${encodeURIComponent(info.logical.session_id)}/messages`;
  const url = new URL(path, info.url.origin);
  // Recovery only needs the newest messages around the interrupted turn.
  // Omitting this limit made the backend read the entire conversation (sometimes 14k+ rows).
  url.searchParams.set('limit', '500');
  return url.toString();
}

function directHistoryUrl(info) {
  const url = new URL(`${DIRECT_BACKEND}/sessions/${encodeURIComponent(info.logical.session_id)}/messages`);
  url.searchParams.set('limit', '500');
  return url.toString();
}

async function fetchJsonWithTimeout(url, headers) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await nativeFetch(url, {
      method: 'GET',
      headers,
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`history HTTP ${response.status}`);
    const payload = await response.json();
    // Current paged backend returns { messages, hasMore, nextBefore }.
    // Accept the legacy array shape too for rolling deployments.
    if (Array.isArray(payload)) return payload;
    return Array.isArray(payload?.messages) ? payload.messages : [];
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRecoveryHistory(info, headers) {
  const primary = sameRouteHistoryUrl(info);
  try {
    return await fetchJsonWithTimeout(primary, headers);
  } catch (primaryError) {
    const primaryUrl = new URL(primary);
    const direct = directHistoryUrl(info);
    if (!DIRECT_BACKEND || primaryUrl.origin === new URL(DIRECT_BACKEND).origin) throw primaryError;
    return fetchJsonWithTimeout(direct, headers);
  }
}

function matchingRecoveredTurn(rows, info) {
  if (!Array.isArray(rows)) return null;
  const expectedMessage = info.logical.message.trim();
  const expectedAttachment = info.logical.attachment_url;
  const earliest = info.startedAt - 20_000;

  let userIndex = -1;
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (row?.role !== 'user') continue;
    const createdAt = Date.parse(row.created_at || '');
    if (Number.isFinite(createdAt) && createdAt < earliest) continue;
    if (String(row.content || '').trim() !== expectedMessage) continue;
    if (String(row.attachment_url || '') !== expectedAttachment) continue;
    userIndex = index;
    break;
  }
  if (userIndex < 0) return null;

  const user = rows[userIndex];
  const assistant = rows.slice(userIndex + 1).find(row => row?.role === 'assistant');
  if (!assistant) return { pending: true, user };

  return {
    pending: false,
    payload: {
      reply: String(assistant.content || ''),
      thinking: readStoredThinkingSummary(assistant.reasoning_content),
      id: assistant.id,
      createdAt: assistant.created_at,
      userMessage: { id: user.id, createdAt: user.created_at },
      assistantMessage: { id: assistant.id, createdAt: assistant.created_at },
      inputTokens: assistant.input_tokens || 0,
      outputTokens: assistant.output_tokens || 0,
      actions: [],
      requestedModel: assistant.requested_model || info.logical.model,
      model: assistant.model_name || assistant.requested_model || info.logical.model,
      recoveredAfterNetworkLoss: true,
    },
  };
}

function recoveredResponse(payload, requestId) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-OurHome-Request-Id': requestId,
      'X-OurHome-Chat-Recovered': '1',
    },
  });
}

async function recoverChatResponse(info, headers, requestId, originalError = null) {
  const deadline = Date.now() + RECOVERY_WINDOW_MS;
  let delay = 700;
  let sawPersistedUser = false;

  while (Date.now() < deadline) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      await wait(1500);
      continue;
    }

    try {
      const rows = await fetchRecoveryHistory(info, headers);
      const recovered = matchingRecoveredTurn(rows, info);
      if (recovered?.payload) {
        forgetPendingSend(info, requestId);
        return recoveredResponse(recovered.payload, requestId);
      }
      if (recovered?.pending) sawPersistedUser = true;
    } catch {
      // A recovery read is intentionally cheap and retryable. Never POST Chat again here.
    }

    await wait(delay);
    delay = Math.min(7000, Math.round(delay * 1.55));
  }

  if (!sawPersistedUser) forgetPendingSend(info, requestId);
  const error = new Error(
    sawPersistedUser
      ? '这次消息已经送到 OurHome，但回复还没有确认回来。为了避免重复扣 API，我没有自动重发；网络稳定后重新打开这个对话就会从云端补回来。'
      : '这次发送没有确认送达。为了避免网络波动造成重复 API 调用，我没有自动重发。网络稳定后请手动再发送一次。',
  );
  error.code = sawPersistedUser ? 'chat_delivery_unconfirmed' : 'chat_not_confirmed';
  error.cause = originalError || undefined;
  throw error;
}

async function retryLongChatThroughVercel(info, init, headers, signal = null) {
  if (init?.signal || !info?.url || new URL(info.url).origin === CHAT_VERCEL_PROXY_ORIGIN) return null;
  const rawPath = `${info.url.pathname}${info.url.search}`;
  const path = rawPath.startsWith('/api/')
    ? rawPath
    : `/api${rawPath.startsWith('/') ? rawPath : `/${rawPath}`}`;
  const url = new URL(path, CHAT_VERCEL_PROXY_ORIGIN).toString();
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) return null;
  signal?.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, CHAT_VERCEL_PROXY_TIMEOUT_MS);
  try {
    // Vercel's external rewrite supports a 120-second proxy wait, versus
    // Netlify's fixed 26-second rewrite cutoff. Keep the exact request identity.
    return await nativeFetch(url, { ...init, headers, signal: controller.signal });
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

async function retryLongChatThroughRelay(info, init, headers, signal = null) {
  if (init?.signal || !info?.url) return null;
  const relayUrl = new URL(`${info.url.pathname}${info.url.search}`, CHAT_RELAY_ORIGIN).toString();
  let response = null;
  // The complete Render fallback has one bounded budget, not one 305-second
  // timeout per retry. A stalled mobile route must eventually fall back to
  // history recovery rather than keeping the send pending indefinitely.
  const deadline = Date.now() + CHAT_RELAY_PROXY_TIMEOUT_MS;

  // Render Free instances can be asleep or briefly unreachable while waking.
  // Keep retrying the exact same idempotent request for a bounded window instead
  // of abandoning the relay after one network error or one 503.
  for (let attempt = 0; attempt <= relayColdStartRetryDelaysMs.length; attempt += 1) {
    if (signal?.aborted) return null;
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) break;
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) return null;
    signal?.addEventListener('abort', abort, { once: true });
    const timeout = setTimeout(abort, remainingMs);
    try {
      response = await nativeFetch(relayUrl, { ...init, headers, signal: controller.signal });
    } catch {
      response = null;
      if (signal?.aborted || Date.now() >= deadline) return null;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
    }

    if (response) {
      if (!RELAY_RETRYABLE_STATUS.has(response.status)) return response;
      let payload = null;
      try { payload = await response.clone().json(); } catch { /* transient gateway body */ }
      // A structured backend error is final; do not hide it behind another relay attempt.
      if (payload?.userMessage) return response;
    }

    if (attempt >= relayColdStartRetryDelaysMs.length) break;
    if (signal?.aborted) return null;
    const delay = Math.min(relayColdStartRetryDelaysMs[attempt], Math.max(0, deadline - Date.now()));
    if (delay <= 0) break;
    await wait(delay);
  }

  return response;
}

function createRelayHedge(info, init, headers, delayMs = chatRelayHedgeDelayMs) {
  const inactive = {
    started: false,
    promise: Promise.resolve(null),
    startNow: () => Promise.resolve(null),
    cancel() {},
  };
  if (init?.signal || !info?.url || new URL(info.url).origin === CHAT_VERCEL_PROXY_ORIGIN) return inactive;

  let started = false;
  let settled = false;
  let timer = null;
  let controller = null;
  let finish = () => {};
  const promise = new Promise(resolve => {
    finish = value => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
  });

  const start = () => {
    if (started || settled) return promise;
    started = true;
    if (timer) clearTimeout(timer);
    controller = new AbortController();
    retryLongChatThroughVercel(info, init, headers, controller.signal)
      .then(finish)
      .catch(() => finish(null));
    return promise;
  };

  timer = setTimeout(start, Math.max(0, Number(delayMs) || 0));

  return {
    get started() { return started; },
    promise,
    startNow: start,
    cancel() {
      if (settled) return;
      if (timer) clearTimeout(timer);
      controller?.abort();
      finish(null);
    },
  };
}

function createRenderRelayHedge(info, init, headers, delayMs = chatRenderRelayHedgeDelayMs) {
  const inactive = {
    started: false,
    promise: Promise.resolve(null),
    startNow: () => Promise.resolve(null),
    cancel() {},
  };
  if (init?.signal || !info?.url) return inactive;

  let started = false;
  let settled = false;
  let timer = null;
  let controller = null;
  let finish = () => {};
  const promise = new Promise(resolve => {
    finish = value => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
  });

  const start = () => {
    if (started || settled) return promise;
    started = true;
    if (timer) clearTimeout(timer);
    controller = new AbortController();
    retryLongChatThroughRelay(info, init, headers, controller.signal)
      .then(finish)
      .catch(() => finish(null));
    return promise;
  };

  timer = setTimeout(start, Math.max(0, Number(delayMs) || 0));

  return {
    get started() { return started; },
    promise,
    startNow: start,
    cancel() {
      if (settled) return;
      if (timer) clearTimeout(timer);
      controller?.abort();
      finish(null);
    },
  };
}

function finalChatHedgePromise(hedge, source) {
  return hedge.promise.then(async response => {
    if (await isFinalRelayResponse(response)) return { source, response };
    return new Promise(() => {});
  }).catch(() => new Promise(() => {}));
}

async function waitForFinalChatHedge(vercelHedge, renderHedge) {
  vercelHedge.startNow();
  renderHedge.startNow();

  const vercelWinner = finalChatHedgePromise(vercelHedge, 'vercel');
  const renderWinner = finalChatHedgePromise(renderHedge, 'render-relay');
  const bothSettled = Promise.all([vercelHedge.promise, renderHedge.promise]).then(async responses => {
    for (const response of responses) {
      if (await isFinalRelayResponse(response)) return response;
    }
    return null;
  });

  const winner = await Promise.race([vercelWinner, renderWinner, bothSettled.then(response => (
    response ? { source: 'settled', response } : null
  ))]);
  if (!winner?.response) return null;

  vercelHedge.cancel();
  renderHedge.cancel();
  return winner.response;
}

async function isFinalRelayResponse(response) {
  if (!response) return false;
  if (response.ok) return true;
  try {
    const payload = await response.clone().json();
    return Boolean(payload?.userMessage);
  } catch {
    return false;
  }
}

async function guardedChatFetch(input, init, info, headers, requestId) {
  headers.set('X-OurHome-Request-Id', requestId);
  // Keep the Vercel hedge before Netlify's fixed timeout, and start Render Relay
  // independently at 20 seconds. All three deliveries carry the same idempotency
  // identity, so the backend joins one generation instead of charging twice.
  const vercelHedge = createRelayHedge(info, init, headers);
  const renderHedge = createRenderRelayHedge(info, init, headers);
  const primaryPromise = nativeFetch(input, { ...init, headers }).then(
    response => ({ source: 'primary', response }),
    error => ({ source: 'primary-error', error }),
  );
  const firstResult = await Promise.race([
    primaryPromise,
    finalChatHedgePromise(vercelHedge, 'vercel'),
    finalChatHedgePromise(renderHedge, 'render-relay'),
  ]);

  if (firstResult.source === 'vercel' || firstResult.source === 'render-relay') {
    vercelHedge.cancel();
    renderHedge.cancel();
    forgetPendingSend(info, requestId);
    return firstResult.response;
  }

  const cancelHedges = () => {
    vercelHedge.cancel();
    renderHedge.cancel();
  };

  if (firstResult.source === 'primary-error') {
    const relayed = await waitForFinalChatHedge(vercelHedge, renderHedge);
    if (relayed) {
      forgetPendingSend(info, requestId);
      return relayed;
    }
    cancelHedges();
    return recoverChatResponse(info, headers, requestId, firstResult.error);
  }

  const response = firstResult.response;
  // Successful Chat responses are consumed by the caller. Do not clone + parse
  // the full payload here a second time; large thinking responses pay that cost.
  if (response.ok) {
    cancelHedges();
    forgetPendingSend(info, requestId);
    return response;
  }

  let parsed = null;
  let jsonReadable = false;
  try {
    parsed = await response.clone().json();
    jsonReadable = true;
  } catch {
    jsonReadable = false;
  }

  // A structured backend generation error is final. It must not be hidden behind
  // a long delivery probe, and it must never trigger another model request.
  if (jsonReadable && parsed?.userMessage) {
    cancelHedges();
    forgetPendingSend(info, requestId);
    return response;
  }

  if (RELAYABLE_CHAT_STATUS.has(response.status)) {
    const relayed = await waitForFinalChatHedge(vercelHedge, renderHedge);
    if (relayed) {
      forgetPendingSend(info, requestId);
      return relayed;
    }
    cancelHedges();
    return recoverChatResponse(info, headers, requestId);
  }

  cancelHedges();
  forgetPendingSend(info, requestId);
  return response;
}

async function runTrackedPromise(info, requestId, promise) {
  activeChatRequests.set(info.key, { requestId, promise, startedAt: info.startedAt });
  try {
    const response = await promise;
    return response.clone();
  } finally {
    if (activeChatRequests.get(info.key)?.promise === promise) activeChatRequests.delete(info.key);
  }
}

if (nativeFetch) {
  globalThis.fetch = async function ourHomeSingleShotFetch(input, init = {}) {
    const info = chatRequestInfo(input, init);
    if (!info) return nativeFetch(input, init);

    const existing = activeChatRequests.get(info.key);
    if (existing) {
      const response = await existing.promise;
      return response.clone();
    }

    const headers = requestHeaders(input, init);
    const persisted = pendingSendFor(info);
    if (persisted) {
      const resumedInfo = { ...info, startedAt: persisted.startedAt };
      headers.set('X-OurHome-Request-Id', persisted.requestId);
      const promise = recoverChatResponse(resumedInfo, headers, persisted.requestId);
      return runTrackedPromise(resumedInfo, persisted.requestId, promise);
    }

    const requestId = safeRequestId(headers);
    rememberPendingSend(info, requestId);
    const promise = guardedChatFetch(input, init, info, headers, requestId);
    return runTrackedPromise(info, requestId, promise);
  };
}

export const __chatNetworkGuardTest = {
  PERSISTED_SEND_TTL_MS,
  chatRequestInfo,
  matchingRecoveredTurn,
  sameRouteHistoryUrl,
  logicalFingerprint,
  pendingSendFor,
  rememberPendingSend,
  forgetPendingSend,
  clearPersistedSendsForTest,
  createRelayHedge,
  retryLongChatThroughVercel,
  setRelayHedgeDelayForTest(value) {
    chatRelayHedgeDelayMs = Number.isFinite(Number(value))
      ? Math.max(0, Number(value))
      : CHAT_RELAY_HEDGE_DELAY_MS;
  },
  setRelayRetryDelaysForTest(value) {
    relayColdStartRetryDelaysMs = Array.isArray(value)
      ? value.map(Number).filter(delay => Number.isFinite(delay) && delay >= 0).slice(0, 10)
      : [...DEFAULT_RELAY_COLD_START_RETRY_DELAYS_MS];
  },
  setRenderRelayHedgeDelayForTest(value) {
    chatRenderRelayHedgeDelayMs = Number.isFinite(Number(value))
      ? Math.max(0, Number(value))
      : CHAT_RENDER_RELAY_HEDGE_DELAY_MS;
  },
};
