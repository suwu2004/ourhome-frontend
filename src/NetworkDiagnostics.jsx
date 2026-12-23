import { useState } from 'react';
import { BACKEND, DIRECT_BACKEND } from './api.js';
import { Capacitor, CapacitorHttp } from '@capacitor/core';

// Probe the exact routes used by the app and label them from their configured hosts.
// Android uses the verified Netlify site first; the branch deploy is the safe-read failover.
function backendProviderLabel(value) {
  try {
    const url = new URL(value, globalThis.location?.href || 'https://ourhome.local');
    if (url.hostname.endsWith('netlify.app')) return 'Netlify';
    if (url.hostname.endsWith('onrender.com')) return 'Render';
    if (url.hostname.endsWith('vercel.app')) return 'Vercel';
  } catch {
    // Keep a neutral label for relative or custom backend URLs.
  }
  return '当前配置';
}

const TARGETS = [
  { id: 'primary', label: `${backendProviderLabel(BACKEND)} 主线路`, url: `${BACKEND.replace(/\/$/, '')}/health` },
  { id: 'backup', label: `${backendProviderLabel(DIRECT_BACKEND)} 备用线路`, url: `${DIRECT_BACKEND.replace(/\/$/, '')}/health` },
];
const FALLBACK_HEALTH_TARGET = {
  id: 'fallback-transport',
  label: backendProviderLabel(DIRECT_BACKEND),
  url: `${DIRECT_BACKEND.replace(/\/$/, '')}/health`,
};

function safeTargetUrl(value) {
  try {
    const url = new URL(value, globalThis.location?.href);
    return `${url.origin}${url.pathname}`;
  } catch {
    return String(value || '').split('?')[0];
  }
}

async function probe(target) {
  const startedAt = performance.now();
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(target.url, {
      method: 'GET', cache: 'no-store', credentials: 'omit',
      headers: { Accept: 'application/json' }, signal: controller.signal,
    });
    const elapsedMs = Math.round(performance.now() - startedAt);
    const contentType = response.headers.get('content-type') || '未提供';
    const rawBody = await response.text().catch(() => '');
    let body = null;
    try { body = rawBody ? JSON.parse(rawBody) : null; } catch { /* Do not expose response content. */ }
    const bodyKeys = body && typeof body === 'object' && !Array.isArray(body)
      ? Object.keys(body).slice(0, 12)
      : [];
    const healthOk = body?.ok === true;
    const httpOk = response.ok;
    let state = 'unreachable';
    let error = '';
    if (httpOk && healthOk) {
      state = 'healthy';
    } else if (httpOk) {
      state = 'http-reachable';
      error = body === null
        ? 'HTTP 已响应，但响应不是可识别的 JSON 健康数据'
        : 'HTTP 已响应，但 JSON 中没有 ok:true';
    } else {
      state = 'http-error';
      error = '服务器已响应，但返回 HTTP ' + response.status;
    }
    return {
      id: target.id, label: target.label, targetUrl: safeTargetUrl(target.url), state, status: response.status,
      elapsedMs, contentType, bodyOk: typeof body?.ok === 'boolean' ? body.ok : null,
      bodyKeys, error,
    };
  } catch (error) {
    return {
      id: target.id, label: target.label, targetUrl: safeTargetUrl(target.url), state: 'unreachable', status: null,
      elapsedMs: Math.round(performance.now() - startedAt), contentType: '',
      bodyOk: null, bodyKeys: [],
      error: error?.name === 'AbortError' ? '请求超时（8 秒）' : String(error?.message || error || '网络请求失败').slice(0, 120),
    };
  } finally {
    window.clearTimeout(timeout);
  }
}


async function probeOpaqueTransport(target) {
  const startedAt = performance.now();
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(target.url, {
      method: 'GET', mode: 'no-cors', cache: 'no-store',
      credentials: 'omit', signal: controller.signal,
    });
    return { state: 'transport-reached', responseType: response.type, elapsedMs: Math.round(performance.now() - startedAt), errorName: '', error: '' };
  } catch (error) {
    return {
      state: 'transport-failed', responseType: '',
      elapsedMs: Math.round(performance.now() - startedAt),
      errorName: String(error?.name || 'Error').slice(0, 40),
      error: error?.name === 'AbortError' ? '请求超时（8 秒）' : String(error?.message || error || '网络请求失败').slice(0, 120),
    };
  } finally {
    window.clearTimeout(timeout);
  }
}


async function probeNativeTransport(target) {
  if (!Capacitor.isNativePlatform()) return null;
  const startedAt = performance.now();
  try {
    const separator = target.url.includes('?') ? '&' : '?';
    const response = await CapacitorHttp.get({
      url: target.url + separator + 'ourhome_probe=' + Date.now(),
      headers: { Accept: 'application/json' },
      connectTimeout: 8000,
      readTimeout: 8000,
    });
    let body = response?.data ?? null;
    if (typeof body === 'string') {
      try { body = body ? JSON.parse(body) : null; } catch { body = null; }
    }
    const status = Number(response?.status) || 0;
    return {
      state: status >= 200 && status < 300 ? 'native-reached' : 'native-http-error',
      status,
      bodyOk: typeof body?.ok === 'boolean' ? body.ok : null,
      elapsedMs: Math.round(performance.now() - startedAt),
      errorName: '',
      error: status >= 200 && status < 300 ? '' : '原生 HTTP 返回状态 ' + status,
    };
  } catch (error) {
    return {
      state: 'native-failed',
      status: null,
      bodyOk: null,
      elapsedMs: Math.round(performance.now() - startedAt),
      errorName: String(error?.code || error?.name || 'Error').slice(0, 60),
      error: String(error?.message || error || '原生 HTTP 请求失败').slice(0, 120),
    };
  }
}

function stateLabel(item) {
  if (item.state === 'healthy') return '健康接口正常';
  if (item.state === 'http-reachable') return 'HTTP 可达，健康响应异常';
  if (item.state === 'http-error') return 'HTTP 已响应，状态异常';
  return '网络未连通';
}

export default function NetworkDiagnostics({ theme: C }) {
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState([]);
  const [transportResult, setTransportResult] = useState(null);
  const [nativeResult, setNativeResult] = useState(null);
  const [checkedAt, setCheckedAt] = useState('');
  const [copyNotice, setCopyNotice] = useState('');
  const run = async () => {
    if (busy) return;
    setBusy(true); setCopyNotice('');
    const [next, transport, native] = await Promise.all([
      Promise.all(TARGETS.map(probe)),
      probeOpaqueTransport(FALLBACK_HEALTH_TARGET),
      probeNativeTransport(FALLBACK_HEALTH_TARGET),
    ]);
    setResults(next);
    setTransportResult(transport);
    setNativeResult(native);
    setCheckedAt(new Date().toLocaleString()); setBusy(false);
  };
  const report = [
    'OurHome 网络诊断',
    '时间：' + checkedAt,
    'navigator.onLine：' + navigator.onLine,
    '平台：' + (/Android/i.test(navigator.userAgent) ? 'Android WebView' : 'Browser'),
    ...results.map(item => [
      item.label + '：' + stateLabel(item),
      '目标：' + item.targetUrl,
      'HTTP ' + (item.status ?? '-'),
      item.elapsedMs + 'ms',
      'Content-Type：' + (item.contentType || '-'),
      'JSON ok：' + (item.bodyOk === null ? '未识别' : String(item.bodyOk)),
      'JSON keys：' + (item.bodyKeys.join(',') || '-'),
      item.error,
    ].filter(Boolean).join('；')),
    ...(transportResult ? [FALLBACK_HEALTH_TARGET.label + ' 无 CORS 传输探测：' + (transportResult.state === 'transport-reached' ? '请求已完成（opaque response）' : '传输未完成'), '响应类型：' + (transportResult.responseType || '-'), transportResult.elapsedMs + 'ms', transportResult.errorName ? '错误类型：' + transportResult.errorName : '', transportResult.error].filter(Boolean) : []),
    ...(nativeResult ? [FALLBACK_HEALTH_TARGET.label + ' 原生 HTTP 探测：' + (nativeResult.state === 'native-reached' ? '原生网络请求成功' : nativeResult.state === 'native-http-error' ? '原生网络已连通但 HTTP 状态异常' : '原生网络请求失败'), 'HTTP ' + (nativeResult.status ?? '-'), 'JSON ok：' + (nativeResult.bodyOk === null ? '未识别' : String(nativeResult.bodyOk)), nativeResult.elapsedMs + 'ms', nativeResult.errorName ? '错误类型：' + nativeResult.errorName : '', nativeResult.error].filter(Boolean) : []),
  ].join('\n');
  const copy = async () => {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(report);
      else {
        const area = document.createElement('textarea');
        area.value = report; area.style.position = 'fixed'; area.style.opacity = '0';
        document.body.appendChild(area); area.select(); document.execCommand('copy'); area.remove();
      }
      setCopyNotice('诊断结果已复制');
    } catch { setCopyNotice('复制失败，请截图保存结果'); }
  };
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div style={{ color: C.muted, fontSize: 11, lineHeight: 1.6 }}>
        只检测两个服务的公开健康接口，记录 HTTP 状态、响应类型和 JSON 字段名；不显示响应正文，不携带登录令牌、聊天内容或模型 API，不会修改数据，也不会调用模型。
      </div>
      <button type='button' onClick={run} disabled={busy} style={{ width: '100%', padding: '11px 14px', border: 0, borderRadius: 12, color: C.white, background: C.honey, fontSize: 12.5, cursor: busy ? 'default' : 'pointer', opacity: busy ? .65 : 1 }}>
        {busy ? '正在分别检测…' : '开始网络诊断'}
      </button>
      {results.map(item => (
        <div key={item.id} style={{ padding: 10, border: '1px solid ' + C.border, borderRadius: 11, background: C.cream }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, color: C.text, fontSize: 12, fontWeight: 650 }}>
            <span>{item.label}</span>
            <span style={{ color: item.state === 'healthy' ? C.honeyDeep : C.blushDeep }}>{stateLabel(item)}</span>
          </div>
          <div style={{ marginTop: 5, color: C.muted, fontSize: 10.5 }}>
            目标：{item.targetUrl} · HTTP {item.status ?? '-'} · {item.elapsedMs} ms · {item.contentType || item.error}
          </div>
          {item.state !== 'unreachable' && (
            <div style={{ marginTop: 4, color: C.muted, fontSize: 10 }}>
              JSON ok：{item.bodyOk === null ? '未识别' : String(item.bodyOk)} · 字段：{item.bodyKeys.join(', ') || '无'}
            </div>
          )}
          {item.error && <div style={{ marginTop: 4, color: C.blushDeep, fontSize: 10 }}>{item.error}</div>}
        </div>
      ))}
      {transportResult && (
        <div style={{ padding: 10, border: '1px solid ' + C.border, borderRadius: 11, background: C.cream }}>
          <div style={{ color: C.text, fontSize: 12, fontWeight: 650 }}>{FALLBACK_HEALTH_TARGET.label} 传输层探测（no-cors）</div>
          <div style={{ marginTop: 5, color: C.muted, fontSize: 10.5 }}>{transportResult.state === 'transport-reached' ? '请求已完成；opaque response 不暴露 HTTP 状态或响应正文' : '请求未完成'} · {transportResult.elapsedMs} ms</div>
          {transportResult.error && <div style={{ marginTop: 4, color: C.blushDeep, fontSize: 10 }}>{transportResult.errorName}: {transportResult.error}</div>}
        </div>
      )}
      {nativeResult && (
        <div style={{ padding: 10, border: '1px solid ' + C.border, borderRadius: 11, background: C.cream }}>
          <div style={{ color: C.text, fontSize: 12, fontWeight: 650 }}>{FALLBACK_HEALTH_TARGET.label} 原生 HTTP 探测（绕过 WebView fetch）</div>
          <div style={{ marginTop: 5, color: C.muted, fontSize: 10.5 }}>
            {nativeResult.state === 'native-reached' ? 'Android 原生网络请求成功' : nativeResult.state === 'native-http-error' ? '原生网络已连通，但 HTTP 状态异常' : 'Android 原生网络请求失败'}
            {' · HTTP ' + (nativeResult.status ?? '-') + ' · ' + nativeResult.elapsedMs + ' ms'}
          </div>
          {nativeResult.error && <div style={{ marginTop: 4, color: C.blushDeep, fontSize: 10 }}>{nativeResult.errorName}: {nativeResult.error}</div>}
        </div>
      )}
      {checkedAt && <>
        <div style={{ color: C.mutedLight, fontSize: 9.5 }}>检测时间：{checkedAt} · 网络在线标记：{String(navigator.onLine)}</div>
        <button type='button' onClick={copy} style={{ padding: '9px 12px', border: '1px solid ' + C.border, borderRadius: 10, color: C.honeyDeep, background: C.white, fontSize: 11.5 }}>复制诊断结果</button>
        {copyNotice && <div role='status' style={{ color: C.honeyDeep, fontSize: 10.5 }}>{copyNotice}</div>}
      </>}
    </div>
  );
}
