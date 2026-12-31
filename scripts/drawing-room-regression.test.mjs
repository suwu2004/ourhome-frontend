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
  assert.match(drawing, /const drawingHistoryUrl = path => \`\$\{BACKEND\}\$\{path\}\`/);
  assert.match(drawing, /apiFetch\(drawingHistoryUrl\(\`\/drawing\/history\?limit=/);
  assert.match(drawing, /DIRECT_BACKEND/);
  assert.match(drawing, /DRAWING_BACKEND/);
  assert.match(drawing, /drawingUrl\('\/drawing\/generate'\)/);
  assert.match(drawing, /drawingUrl\(\`\/drawing\/history/);
  assert.doesNotMatch(drawing, /apiFetch\(drawingUrl\('\/drawing\/generate'\)/);
});

test('history request failures are not presented as an empty album and can be retried', () => {
  assert.match(drawing, /const \[historyError, setHistoryError\] = useState\(''\)/);
  assert.match(drawing, /小画册暂时没连上/);
  assert.match(drawing, /重新加载/);
  assert.match(drawing, /小画册返回的数据格式不正确/);
  assert.match(drawing, /historyError \? '连接异常'/);
});
