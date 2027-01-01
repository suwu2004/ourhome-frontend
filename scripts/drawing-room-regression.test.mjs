import test from 'node:test';
import assert from 'node:assert/strict';

const read = async path => (await import('node:fs/promises')).readFile(new URL(path, import.meta.url), 'utf8');

const [root, home, drawing, grid] = await Promise.all([
  read('../src/Root.jsx'),
  read('../src/HomeHub.jsx'),
  read('../src/DrawingRoom.jsx'),
  read('../src/HomeRoomGrid.css'),
]);

test('drawing room is a first-class OurHome room with a home entry', () => {
  assert.match(root, /DrawingRoom/);
  assert.match(root, /'drawing'/);
  assert.match(home, /home-room-app--drawing/);
  assert.match(home, />画画<\/strong>/);
  assert.match(grid, /grid-area:\s*drawing/);
});

test('drawing room keeps one-sentence generation with private cloud mini-album controls', () => {
  assert.match(drawing, /\/drawing\/generate/);
  assert.match(drawing, /\/drawing\/history\?limit=/);
  assert.match(drawing, /X-OurHome-Request-Id/);
  assert.match(drawing, /想画什么，就告诉我/);
  assert.match(drawing, /小画册/);
  assert.match(drawing, /保存到本地/);
  assert.match(drawing, /method: 'DELETE'/);
  assert.match(drawing, /和光影相册各自安静保存/);
  assert.doesNotMatch(drawing, /ourhome:drawing-history:v1/);
  assert.doesNotMatch(drawing, /之后再接进光影相册/);
  assert.match(drawing, /画笔暂时没有接上生图接口/);
});

test('drawing history uses the API gateway for safe GET failover while mutations stay on direct Render', () => {
  assert.ok(drawing.includes('const drawingHistoryUrl = path => `${BACKEND}${path}`;'));
  assert.ok(drawing.includes('apiFetch(drawingHistoryUrl(`/drawing/history?limit=${HISTORY_LIMIT}`))'));
  assert.ok(drawing.includes("apiFetch(drawingUrl('/drawing/generate')"));
  assert.ok(drawing.includes("apiFetch(drawingUrl(`/drawing/history/${encodeURIComponent(item.id)}`), { method: 'DELETE' })"));
  assert.ok(drawing.includes('DIRECT_BACKEND'));
  assert.ok(drawing.includes('DRAWING_BACKEND'));
});

test('history request failures are not presented as an empty album and can be retried', () => {
  assert.ok(drawing.includes("const [historyError, setHistoryError] = useState('')"));
  assert.ok(drawing.includes('小画册暂时没连上'));
  assert.ok(drawing.includes('重新加载'));
  assert.ok(drawing.includes("historyError ? '连接异常'"));
  assert.ok(drawing.includes('小画册返回的数据格式不正确'));
});

test('drawing room explains upstream image usage-limit errors instead of reporting an invalid image format', () => {
  assert.ok(drawing.includes('payload?.error?.type'));
  assert.ok(drawing.includes('使用额度已经达到上限'));
  assert.ok(drawing.includes('这次没有保存新画'));
});
