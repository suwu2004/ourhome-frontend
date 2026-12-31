import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { readFile } from 'node:fs/promises';

const originalFetch = globalThis.fetch;
const { default: handler } = await import('../api/download-latest-apk.js');

function createResponse() {
  const response = new PassThrough();
  response.headers = {};
  response.setHeader = (name, value) => {
    response.headers[name.toLowerCase()] = String(value);
  };
  return response;
}

test('Vercel APK download route streams the latest signed release as an attachment', async () => {
  const bytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x11, 0x22, 0x33, 0x44]);
  let requestedUrl = '';
  let requestedOptions = null;
  globalThis.fetch = async (url, options) => {
    requestedUrl = String(url);
    requestedOptions = options;
    return new Response(bytes, {
      status: 200,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(bytes.length),
      },
    });
  };

  const response = createResponse();
  const chunks = [];
  response.on('data', chunk => chunks.push(Buffer.from(chunk)));
  const finished = new Promise((resolve, reject) => {
    response.once('finish', resolve);
    response.once('error', reject);
  });

  await handler({ method: 'GET' }, response);
  await finished;

  assert.equal(requestedUrl, 'https://github.com/suwu2004/ourhome-frontend/releases/latest/download/OurHome-latest.apk');
  assert.equal(requestedOptions.redirect, 'follow');
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['content-type'], 'application/vnd.android.package-archive');
  assert.match(response.headers['content-disposition'], /attachment; filename="OurHome-latest\.apk"/);
  assert.equal(response.headers['content-length'], String(bytes.length));
  assert.deepEqual(Buffer.concat(chunks), bytes);
});

test('Vercel APK download route refuses an HTML response instead of serving a fake APK', async () => {
  globalThis.fetch = async () => new Response('<html>not an APK</html>', {
    status: 200,
    headers: { 'Content-Type': 'text/html' },
  });

  const response = createResponse();
  const chunks = [];
  response.on('data', chunk => chunks.push(Buffer.from(chunk)));
  const finished = new Promise((resolve, reject) => {
    response.once('finish', resolve);
    response.once('error', reject);
  });
  await handler({ method: 'GET' }, response);
  await finished;

  assert.equal(response.statusCode, 502);
  assert.ok(response.headers['content-type'].includes('application/json'));
  assert.deepEqual(
    JSON.parse(Buffer.concat(chunks).toString('utf8')),
    { error: 'APK download source did not return a binary file' },
  );
});

test('Vercel download rewrite targets the Render binary endpoint, not the SPA or a GitHub redirect', async () => {
  const config = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.deepEqual(config.rewrites[0], {
    source: '/download/OurHome-latest.apk',
    destination: 'https://ourhome-backend.onrender.com/download/OurHome-latest.apk',
  });
});

test.after(() => {
  globalThis.fetch = originalFetch;
});
