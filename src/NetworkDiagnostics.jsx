import { useState } from 'react';
import { BACKEND, DIRECT_BACKEND } from './api.js';

// Use the same configured origins as real API traffic. A relative /api URL
// inside Capacitor can resolve against the local WebView origin and return the
// cached app shell with HTTP 200 instead of ever reaching Vercel.
const TARGETS = [
  { id: 'vercel', label: 'Vercel 主线路', url: `${BACKEND.replace(/\/$/, '')}/health` },
  { id: 'render', label: 'Render 备用线路', url: `${DIRECT_BACKEND.replace(/\/$/, '')}/health` },
];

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

function stateLabel(item) {
  if (item.state === 'healthy') return '健康接口正常';
  if (item.state === 'http-reachable') return 'HTTP 可达，健康响应异常';
  if (item.state === 'http-error') return 'HTTP 已响应，状态异常';
  return '网络未连通';
}

export default function NetworkDiagnostics({ theme: C }) {
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState([]);\n  const [transportResult, setTransportResult] = useState(null);
  const [checkedAt, setCheckedAt] = useState('');
  const [copyNotice, setCopyNotice] = useState('');
  const run = async () => {
    if (busy) return;
    setBusy(true); setCopyNotice('');
    const [next, transport] = await Promise.all([
      Promise.all(TARGETS.map(probe)),
      probeOpaqueTransport(TARGETS.find(item => item.id === 'render')),
    ]);
    setResults(next);
    setTransportResult(transport); setCheckedAt(new Date().toLocaleString()); setBusy(false);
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
    ...(transportResult ? ['Render 无 CORS 传输探测：' + (transportResult.state === 'transport-reached' ? '请求已完成（opaque response）' : '传输未完成'), '响应类型：' + (transportResult.responseType || '-'), transportResult.elapsedMs + 'ms', transportResult.errorName ? '错误类型：' + transportResult.errorName : '', transportResult.error].filter(Boolean) : []),\n  ].join('\n');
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
          <div style={{ color: C.text, fontSize: 12, fontWeight: 650 }}>Render 传输层探测（no-cors）</div>
          <div style={{ marginTop: 5, color: C.muted, fontSize: 10.5 }}>{transportResult.state === 'transport-reached' ? '请求已完成；opaque response 不暴露 HTTP 状态或响应正文' : '请求未完成'} · {transportResult.elapsedMs} ms</div>
          {transportResult.error && <div style={{ marginTop: 4, color: C.blushDeep, fontSize: 10 }}>{transportResult.errorName}: {transportResult.error}</div>}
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
