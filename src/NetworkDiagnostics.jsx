import { useState } from 'react';

const TARGETS = [
  { id: 'vercel', label: 'Vercel 主线路', url: '/api/health' },
  { id: 'render', label: 'Render 备用线路', url: 'https://ourhome-backend.onrender.com/health' },
];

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
    const body = await response.json().catch(() => null);
    return { id: target.id, label: target.label, ok: response.ok && body?.ok === true, status: response.status, elapsedMs, error: response.ok ? '' : 'HTTP ' + response.status };
  } catch (error) {
    return { id: target.id, label: target.label, ok: false, status: null, elapsedMs: Math.round(performance.now() - startedAt), error: error?.name === 'AbortError' ? '请求超时（8 秒）' : String(error?.message || error || '网络请求失败').slice(0, 120) };
  } finally { window.clearTimeout(timeout); }
}

export default function NetworkDiagnostics({ theme: C }) {
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState([]);
  const [checkedAt, setCheckedAt] = useState('');
  const [copyNotice, setCopyNotice] = useState('');
  const run = async () => {
    if (busy) return;
    setBusy(true); setCopyNotice('');
    const next = await Promise.all(TARGETS.map(probe));
    setResults(next); setCheckedAt(new Date().toLocaleString()); setBusy(false);
  };
  const report = ['OurHome 网络诊断', '时间：' + checkedAt, 'navigator.onLine：' + navigator.onLine, '平台：' + (/Android/i.test(navigator.userAgent) ? 'Android WebView' : 'Browser'), ...results.map(item => item.label + '：' + (item.ok ? '可达' : '失败') + '；HTTP ' + (item.status ?? '-') + '；' + item.elapsedMs + 'ms；' + item.error)].join('\n');
  const copy = async () => {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(report);
      else { const area = document.createElement('textarea'); area.value = report; area.style.position = 'fixed'; area.style.opacity = '0'; document.body.appendChild(area); area.select(); document.execCommand('copy'); area.remove(); }
      setCopyNotice('诊断结果已复制');
    } catch { setCopyNotice('复制失败，请截图保存结果'); }
  };
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div style={{ color: C.muted, fontSize: 11, lineHeight: 1.6 }}>只检测两个服务的公开健康接口，不携带登录令牌、聊天内容或模型 API，不会修改数据，也不会调用模型。</div>
      <button type='button' onClick={run} disabled={busy} style={{ width: '100%', padding: '11px 14px', border: 0, borderRadius: 12, color: C.white, background: C.honey, fontSize: 12.5, cursor: busy ? 'default' : 'pointer', opacity: busy ? .65 : 1 }}>{busy ? '正在分别检测…' : '开始网络诊断'}</button>
      {results.map(item => (
        <div key={item.id} style={{ padding: 10, border: '1px solid ' + C.border, borderRadius: 11, background: C.cream }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, color: C.text, fontSize: 12, fontWeight: 650 }}><span>{item.label}</span><span style={{ color: item.ok ? C.honeyDeep : C.blushDeep }}>{item.ok ? '可达' : '未连通'}</span></div>
          <div style={{ marginTop: 5, color: C.muted, fontSize: 10.5 }}>{item.status ? 'HTTP ' + item.status : item.error} · {item.elapsedMs} ms</div>
        </div>
      ))}
      {checkedAt && <><div style={{ color: C.mutedLight, fontSize: 9.5 }}>检测时间：{checkedAt} · 网络在线标记：{String(navigator.onLine)}</div><button type='button' onClick={copy} style={{ padding: '9px 12px', border: '1px solid ' + C.border, borderRadius: 10, color: C.honeyDeep, background: C.white, fontSize: 11.5 }}>复制诊断结果</button>{copyNotice && <div role='status' style={{ color: C.honeyDeep, fontSize: 10.5 }}>{copyNotice}</div>}</>}
    </div>
  );
}
