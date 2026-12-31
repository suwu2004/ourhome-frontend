import { Readable } from 'node:stream';

const RELEASE_ASSET_URL =
  'https://github.com/suwu2004/ourhome-frontend/releases/latest/download/OurHome-latest.apk';

function sendError(res, statusCode, message) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify({ error: message }));
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return sendError(res, 405, 'Method not allowed');
  }

  let upstream;
  try {
    // Follow GitHub's signed asset redirect on the server. The browser stays
    // on our Vercel host and receives the APK bytes as an attachment.
    upstream = await fetch(RELEASE_ASSET_URL, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        Accept: 'application/octet-stream',
        'User-Agent': 'OurHome-APK-Download-Proxy',
      },
    });
  } catch (error) {
    console.error('OurHome APK upstream request failed:', error?.message || error);
    return sendError(res, 502, 'APK download source is temporarily unavailable');
  }

  if (!upstream.ok || !upstream.body) {
    try { await upstream.body?.cancel(); } catch {}
    console.error('OurHome APK upstream returned:', upstream.status);
    return sendError(res, 502, 'APK download source returned an invalid response');
  }

  const upstreamType = String(upstream.headers.get('content-type') || '').toLowerCase();
  if (upstreamType.includes('text/html') || upstreamType.includes('application/json')) {
    try { await upstream.body.cancel(); } catch {}
    console.error('OurHome APK upstream returned a non-binary content type:', upstreamType);
    return sendError(res, 502, 'APK download source did not return a binary file');
  }

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.setHeader('Content-Disposition', 'attachment; filename="OurHome-latest.apk"');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=60, stale-while-revalidate=300');

  const contentLength = upstream.headers.get('content-length');
  if (contentLength && /^\d+$/.test(contentLength)) {
    res.setHeader('Content-Length', contentLength);
  }

  const stream = Readable.fromWeb(upstream.body);
  stream.on('error', error => {
    console.error('OurHome APK response stream failed:', error?.message || error);
    if (!res.headersSent) sendError(res, 502, 'APK download stream was interrupted');
    else res.destroy(error);
  });
  stream.pipe(res);
}
