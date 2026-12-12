import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiFetch, BACKEND } from './api.js';
import './ToyBoxFarm.css';

const CROP_META = {
  carrot: { label: '胡萝卜', icon: '🥕', days: 2, color: 'carrot' },
  wheat: { label: '小麦', icon: '🌾', days: 2, color: 'wheat' },
  strawberry: { label: '草莓', icon: '🍓', days: 3, color: 'strawberry' },
};
const WEATHER_META = {
  sunny: { label: '晴天', icon: '☀️' },
  cloudy: { label: '多云', icon: '⛅' },
  rainy: { label: '下雨', icon: '🌧️' },
};
const ACTION_LABELS = {
  plant: '播种',
  water: '浇水',
  harvest: '收获',
  buy_seed: '买种子',
  toggle_autopilot: '打理状态',
};

async function requestFarm(path, options = {}) {
  const response = await apiFetch(BACKEND + path, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.error || '农场暂时没有回应');
  return data;
}

function cropProgress(crop) {
  if (!crop || !CROP_META[crop.type]) return 0;
  return Math.min(100, Math.round((Number(crop.growth_days || 0) / CROP_META[crop.type].days) * 100));
}

function timeLabel(value) {
  if (!value) return '还没开始';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '稍后';
  return date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function eventLabel(event) {
  const payload = event?.payload || {};
  if (payload.note) return payload.note;
  return ACTION_LABELS[payload.action] || event?.event_type || '留下了一条农场记录';
}

export default function ToyBoxFarm() {
  const [farm, setFarm] = useState(null);
  const [events, setEvents] = useState([]);
  const [selectedPlotId, setSelectedPlotId] = useState(1);
  const [selectedSeed, setSelectedSeed] = useState('carrot');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const loadFarm = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const data = await requestFarm('/toybox/farm');
      setFarm(data.farm || null);
      setEvents(Array.isArray(data.events) ? data.events : []);
      setError('');
    } catch (err) {
      setError(err.message || '农场暂时打不开');
    } finally {
      if (!quiet) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadFarm();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') loadFarm(true);
    }, 180000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') loadFarm(true);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [loadFarm]);

  const selectedPlot = useMemo(
    () => farm?.plots?.find(plot => plot.id === selectedPlotId) || null,
    [farm, selectedPlotId],
  );

  const act = useCallback(async (body) => {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      const data = await requestFarm('/toybox/farm/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      setFarm(data.farm || null);
      setEvents(Array.isArray(data.events) ? data.events : []);
    } catch (err) {
      setError(err.message || '这一步没有完成');
    } finally {
      setSaving(false);
    }
  }, [saving]);

  const plantSelected = () => {
    if (!selectedPlot || selectedPlot.crop) return;
    act({ action: 'plant', plot_id: selectedPlot.id, crop: selectedSeed });
  };

  if (loading && !farm) {
    return <section className="toy-farm-state"><span>🌱</span><b>陆泽正在打开农场……</b></section>;
  }

  if (!farm) {
    return (
      <section className="toy-farm-state">
        <span>🪴</span><b>农场暂时没有打开</b>
        {error && <p>{error}</p>}
        <button type="button" onClick={() => loadFarm()}>再试一次</button>
      </section>
    );
  }

  const weather = WEATHER_META[farm.weather] || WEATHER_META.sunny;
  const nextAgentAction = farm.last_action_at
    ? new Date(new Date(farm.last_action_at).getTime() + 4 * 60 * 60 * 1000)
    : null;
  const selectedCrop = selectedPlot?.crop;
  const selectedMeta = selectedCrop ? CROP_META[selectedCrop.type] : null;
  const selectedRipe = Boolean(selectedCrop && selectedMeta && selectedCrop.growth_days >= selectedMeta.days);

  return (
    <section className="toy-farm">
      <div className="toy-farm-heading">
        <div>
          <small>LUZE'S LITTLE GARDEN</small>
          <h2>陆泽的小农场</h2>
          <p>他有空就来看看菜地，照顾种子，也给你留一点收成。</p>
        </div>
        <div className="toy-farm-weather"><span>{weather.icon}</span><small>{weather.label}</small></div>
      </div>

      <div className="toy-farm-overview">
        <div><small>农场日</small><b>第 {farm.day} 天</b></div>
        <div><small>金币</small><b>🪙 {farm.coins}</b></div>
        <div><small>打理次数</small><b>{farm.total_actions || 0}</b></div>
      </div>

      <div className="toy-farm-autopilot">
        <div className="toy-farm-autopilot-icon">🧑🏻‍🌾</div>
        <div className="toy-farm-autopilot-copy">
          <b>{farm.autopilot_enabled ? '陆泽正在自己打理' : '自动打理已暂停'}</b>
          <small>{farm.autopilot_enabled
            ? (nextAgentAction ? '上次忙完：' + timeLabel(farm.last_action_at) : '刚开张，他正在挑第一块地。')
            : '农场不会继续自动播种、浇水或收获。'}</small>
        </div>
        <button type="button" disabled={saving} onClick={() => act({ action: 'toggle_autopilot' })}>
          {farm.autopilot_enabled ? '先歇一歇' : '继续打理'}
        </button>
      </div>

      <div className="toy-farm-section-title">
        <div><b>菜地</b><small>点一块地，看看作物的情况</small></div>
        <span>9 块地</span>
      </div>
      <div className="toy-farm-plots">
        {farm.plots.map(plot => {
          const crop = plot.crop;
          const meta = crop ? CROP_META[crop.type] : null;
          const ripe = Boolean(crop && meta && crop.growth_days >= meta.days);
          const progress = cropProgress(crop);
          return (
            <button
              type="button"
              key={plot.id}
              className={'toy-farm-plot' + (selectedPlotId === plot.id ? ' is-selected' : '') + (ripe ? ' is-ripe' : '')}
              onClick={() => setSelectedPlotId(plot.id)}
              aria-label={'第 ' + plot.id + ' 块地' + (meta ? meta.label : '空地')}
            >
              <small>{plot.id}</small>
              {crop ? <span>{meta?.icon || '🌱'}</span> : <span className="is-empty">＋</span>}
              <b>{meta ? (ripe ? '可收获' : meta.label) : '空地'}</b>
              {crop && <i><em style={{ width: progress + '%' }} /></i>}
              {crop && <small className="toy-farm-plot-state">{ripe ? '成熟' : (crop.watered ? '已浇水' : '需要浇水')}</small>}
            </button>
          );
        })}
      </div>

      <div className="toy-farm-detail">
        <div className="toy-farm-detail-heading">
          <div><small>SELECTED PLOT</small><b>第 {selectedPlot?.id || selectedPlotId} 块地</b></div>
          {selectedCrop && <span>{selectedMeta?.icon} {selectedMeta?.label}</span>}
        </div>
        {!selectedCrop ? (
          <>
            <p>这块地还空着，可以亲自种下一颗种子。也可以留给陆泽慢慢安排。</p>
            <div className="toy-farm-seeds">
              {Object.entries(CROP_META).map(([key, meta]) => (
                <button
                  type="button"
                  key={key}
                  className={selectedSeed === key ? 'is-selected' : ''}
                  disabled={!farm.seeds?.[key] || saving}
                  onClick={() => setSelectedSeed(key)}
                >
                  {meta.icon} {meta.label} <small>×{farm.seeds?.[key] || 0}</small>
                </button>
              ))}
            </div>
            <button className="toy-farm-primary" type="button" disabled={saving || !farm.seeds?.[selectedSeed]} onClick={plantSelected}>
              种下去
            </button>
          </>
        ) : (
          <>
            <div className="toy-farm-growth">
              <div><span>{selectedRipe ? '已经成熟' : '生长进度'}</span><b>{Math.min(selectedCrop.growth_days, selectedMeta.days)} / {selectedMeta.days} 天</b></div>
              <i><em style={{ width: cropProgress(selectedCrop) + '%' }} /></i>
              <small>{selectedRipe ? '可以收获啦。' : (selectedCrop.watered ? '今天已经喝饱水了。' : '今天还需要浇水。')}</small>
            </div>
            <div className="toy-farm-detail-actions">
              {!selectedRipe && <button type="button" disabled={saving || selectedCrop.watered} onClick={() => act({ action: 'water', plot_id: selectedPlot.id })}>💧 浇水</button>}
              {selectedRipe && <button className="toy-farm-primary" type="button" disabled={saving} onClick={() => act({ action: 'harvest', plot_id: selectedPlot.id })}>收获 {selectedMeta.icon}</button>}
            </div>
          </>
        )}
      </div>

      <div className="toy-farm-inventory">
        <div><b>种子袋</b><small>陆泽下次播种会从这里取种子</small></div>
        {Object.entries(CROP_META).map(([key, meta]) => (
          <span key={key}>{meta.icon} {farm.seeds?.[key] || 0}</span>
        ))}
      </div>
      <div className="toy-farm-inventory toy-farm-harvest">
        <div><b>小小仓库</b><small>收下来的农产品</small></div>
        {Object.entries(CROP_META).map(([key, meta]) => (
          <span key={key}>{meta.icon} {farm.harvest?.[key] || 0}</span>
        ))}
      </div>

      <div className="toy-farm-last-note">
        <span>💬</span><p>{farm.last_note}</p>
      </div>

      <div className="toy-farm-log">
        <div className="toy-farm-section-title"><div><b>农场日记</b><small>陆泽在这里留下的真实操作</small></div></div>
        {!events.length && <p className="toy-farm-empty">第一篇日记还在等他写。</p>}
        {events.map(event => (
          <div className="toy-farm-log-row" key={event.id}>
            <span>{event.actor === 'luze' ? '泽' : event.actor === 'user' ? '檀' : '·'}</span>
            <div><p>{eventLabel(event)}</p><small>{timeLabel(event.created_at)}</small></div>
            <em>{event.actor === 'luze' ? '陆泽' : event.actor === 'user' ? '你' : '农场'}</em>
          </div>
        ))}
      </div>
      {error && <p className="toy-farm-error">{error}</p>}
      {saving && <p className="toy-farm-saving">正在记下这一锄头……</p>}
    </section>
  );
}
