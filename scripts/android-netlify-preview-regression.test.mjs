import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('Netlify debug APK installs beside production without replacing its app data', async () => {
  const gradle = await readFile(new URL('../android/app/build.gradle', import.meta.url), 'utf8');
  const debugBlock = gradle.match(/debug\s*\{([^}]*)\}/)?.[1] || '';
  const releaseBlock = gradle.match(/release\s*\{([^}]*)\}/)?.[1] || '';

  assert.match(debugBlock, /applicationIdSuffix\s+"\.netlifytest"/);
  assert.match(debugBlock, /versionNameSuffix\s+"-netlify-test"/);
  assert.doesNotMatch(releaseBlock, /applicationIdSuffix/);
  assert.doesNotMatch(releaseBlock, /versionNameSuffix/);
});
