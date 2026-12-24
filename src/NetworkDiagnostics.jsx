import { useState } from 'react';
import { BACKEND, DIRECT_BACKEND } from './api.js';

const PROBE_TIMEOUT_MS = 8000;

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

const PROBE_TIMEOUT_MS = 8000;
const RELAY_PROBE_TIMEOUT_MS = 20_000;
const RENDER_BACKEND_ORIGIN = 'https://ourhome-backend.onrender.com';
const NETWORK_RELAY_ORIGIN = 'https://ourhome-network-relay.onrender.com';

function backendProviderLabel(value) {ort { BACKEND, DIRECT_BACKEND } from './api.js';

const PROBE_TIMEOUT_MS = 8000;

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

// The first two targets are the routes used by the app. The next two deliberately
// bypass those edge proxies: one checks Render directly, while /api/health on the
// relay checks both the relay ingress and its connection to the authoritative backend.
const TARGETS = [
  {
    id: 'primary',
    label: `${backendProviderLabel(BACKEND)} 主入口`,
    url: `${BACKEND.replace(/\/$/, '')}/health`,
    timeoutMs: PROBE_TIMEOUT_MS,
  },
  {
    id: 'backup',
    label: `${backendProviderLabel(DIRECT_BACKEND)} 备用入口`,
    url: `${DIRECT_BACKEND.replace(/\/$/, '')}/health`,
    timeoutMs: PROBE_TIMEOUT_MS,
  },
  {
    id: 'render-direct',
    label: 'Render 后端直连',
    url: `${RENDER_BACKEND_ORIGIN}/health`,
    timeoutMs: PROBE_TIMEOUT_MS,
  },
  {
    id: 'relay-upstream',
    label: 'Render Relay 中转（含后端）',
    url: `${NETWORK_RELAY_ORIGIN}/api/health`,
    timeoutMs: RELAY_PROBE_TIMEOUT_MS,
  },
].filter((target, index, targets) => (
  targets.findIndex(candidate => candidate.url === target.url) === index
));

function safeTargetUrl(value) {
  try {
    const url = new URL(value, globalThis.location?.href);
    return `${url.origin}${url.pathname}`;
  } catch {
    return String(value || '').split('?')[0];
  }
}

function withProbeNonce(value) {
  const url = new URL(value, globalThis.location?.href);
  url.searchParams.set('ourhome_probe', String(Date.now()));
  return url.toString();
}

async function probe(target) {
  const startedAt = performance.now();
  const controller = new AbortController();
  const timeoutMs = Number(target.timeoutMs) || PROBE_TIMEOUT_MS;
  let timedOut = false;
  const timeout = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetch(withProbeNonce(target.url), {
      method: 'GET',
      cache: 'no-store',
      credentials: 'omit',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    const contentType = response.headers.get('content-type') || '未提供';
    const rawBody = await response.text().catch(() => '');
    let body = null;
    try {
      body = rawBody ? JSON.parse(rawBody) : null;
    } catch {
      // Do not expose or persist response content.
    }
    const bodyKeys = body && typeof body === 'object' && !Array.isArray(body)
      ? Object.keys(body).slice(0, 12)
      : [];
    const elapsedMs = Math.round(performance.now() - startedAt);

    if (response.ok && body?.ok === true) {
      return {
        id: target.id, label: target.label, targetUrl: safeTargetUrl(target.url),
        state: 'healthy', status: response.status, elapsedMs, contentType,
        bodyOk: true, bodyKeys, error: '',
      };
    }
    if (response.ok) {
      return {
        id: target.id, label: target.label, targetUrl: safeTargetUrl(target.url),
        state: 'http-reachable', status: response.status, elapsedMs, contentType,
        bodyOk: typeof body?.ok === 'boolean' ? body.ok : null, bodyKeys,
        error: body === null
          ? 'HTTP 已响应，但响应不是可识别的 JSON 健康数据'
          : 'HTTP 已响应，但 JSON 中没有 ok:true',
      };
    }
    return {
      id: target.id, label: target.label, targetUrl: safeTargetUrl(target.url),
      state: 'http-error', status: response.status, elapsedMs, contentType,
      bodyOk: typeof body?.ok === 'boolean' ? body.ok : null, bodyKeys,
      error: `服务器已响应，但返回 HTTP ${response.status}`,
    };
  } catch (error) {
    return {
      id: target.id, label: target.label, targetUrl: safeTargetUrl(target.url),
      state: 'unreachable', status: null,
      elapsedMs: Math.round(performance.now() - startedAt),
      contentType: '', bodyOk: null, bodyKeys: [],
      error: timedOut || error?.name === 'AbortError'
        ? `请求超时（${timeoutMs / 1000} 秒）`
        : String(error?.message || error || '网络请求失败').slice(0, 120),
    };
  } finally {
    globalThis.clearTimeout(timeout);
  }
}

function stateLabel(item) {
  if (item.state === 'healthy') return '健康接口正常';
  if (item.state === 'http-reachable') return 'HTTP 可达，健康响应异常';
  if (item.state === 'http-error') return 'HTTP 已响应，状态异常';
  return '本次探测未完成';
}

export default function NetworkDiagnostics({ theme: C }) {
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState([]);
  const [checkedAt, setCheckedAt] = useState('');
  const [copyNotice, setCopyNotice] = useState('');

  const run = async () => {
    if (busy) return;
    setBusy(true);
    setCopyNotice('');
    try {
      // Probe one route at a time. Four concurrent fetch/native probes previously
      // competed with the app's own startup requests and made the report misleading.
      const next = [];
      for (const target of TARGETS) {
        next.push(await probe(target));
      }
      setResults(next);
      setCheckedAt(new Date().toLocaleString());
    } finally {
      setBusy(false);
    }
  };

  const report = [
    'OurHome 网络诊断',
    '时间：' + checkedAt,
    'navigator.onLine：' + navigator.onLine,
    '平台：' + (/Android/i.test(navigator.userAgent) ? 'Android WebView' : 'Browser'),
    '探测方式：顺序检测配置主/备用入口、Render 后端直连和 Relay 上游；普通入口最多 8 秒，Relay 最多 20 秒',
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
  ].join('\n');

  const copy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(report);
      } else {
        const area = document.createElement('textarea');
        area.value = report;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        area.remove();
      }
      setCopyNotice('诊断结果已复制');
    } catch {
      setCopyNotice('复制失败，请截图保存结果');
    }
  };

  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div style={{ color: C.muted, fontSize: 11, lineHeight: 1.6 }}>
        按顺序检测应用配置的主/备用入口、Render 后端直连，以及经 Relay 转发到后端的健康接口。普通入口最多等待 8 秒，Relay 最多等待 20 秒以容纳冷启动；只记录 HTTP 状态和 JSON 字段名，不读取聊天、设置或模型数据，也不携带登录令牌。健康检查未完成只代表本次探测失败，不等于应用的所有 API 都不可达。
      </div>
      <button
        type='button'
        onClick={run}
        disabled={busy}
        style={{
          width: '100%', padding: '11px 14px', border: 0, borderRadius: 12,
          color: C.white, background: C.honey, fontSize: 12.5,
          cursor: busy ? 'default' : 'pointer', opacity: busy ? .65 : 1,
        }}
      >
        {busy ? '正在依次检测…' : '开始网络诊断'}
      </button>
      {results.map(item => (
        <div
          key={item.id}
          style={{ padding: 10, border: '1px solid ' + C.border, borderRadius: 11, background: C.cream }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, color: C.text, fontSize: 12, fontWeight: 650 }}>
            <span>{item.label}</span>
            <span style={{ color: item.state === 'healthy' ? C.honeyDeep : C.blushDeep }}>
              {stateLabel(item)}
            </span>
          </div>
          <div style={{ marginTop: 5, color: C.muted, fontSize: 10.5 }}>
            目标：{item.targetUrl} · HTTP {item.status ?? '-'} · {item.elapsedMs} ms · {item.contentType || item.error}
          </div>
          {item.state !== 'unreachable' && (
            <div style={{ marginTop: 4, color: C.muted, fontSize: 10 }}>
              JSON ok：{item.bodyOk === null ? '未识别' : String(item.bodyOk)} · 字段：{item.bodyKeys.join(', ') || '无'}
            </div>
          )}
          {item.error && (
            <div style={{ marginTop: 4, color: C.blushDeep, fontSize: 10 }}>{item.error}</div>
          )}
        </div>
      ))}
      {checkedAt && (
        <>
          <div style={{ color: C.mutedLight, fontSize: 9.5 }}>
            检测时间：{checkedAt} · 网络在线标记：{String(navigator.onLine)}
          </div>
          <button
            type='button'
            onClick={copy}
            style={{ padding: '9px 12px', border: '1px solid ' + C.border, borderRadius: 10, color: C.honeyDeep, background: C.white, fontSize: 11.5 }}
          >
            复制诊断结果
          </button>
          {copyNotice && <div role='status' style={{ color: C.honeyDeep, fontSize: 10.5 }}>{copyNotice}</div>}
        </>
      )}
    </div>
  );
}
