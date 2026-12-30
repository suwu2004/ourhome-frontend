import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
const settings = readFileSync(new URL('../src/SettingsRoom.jsx', import.meta.url), 'utf8');
const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('proactive messaging preference loads from settings and is persisted independently', () => {
  assert.match(app, /const \[proactiveMessagesEnabled, setProactiveMessagesEnabled\] = useState\(true\)/);
  assert.match(app, /typeof data\?\.proactive_messages_enabled === 'boolean'\) setProactiveMessagesEnabled/);
  assert.match(app, /JSON\.stringify\(\{ proactive_messages_enabled: value \}\)/);
  assert.match(app, /proactiveMessagesEnabled=\{proactiveMessagesEnabled\}/);
  assert.match(app, /saveProactiveMessagesEnabled=\{saveProactiveMessagesEnabled\}/);
});

test('settings exposes an accessible switch without quiet hours or a recent-chat cooldown', () => {
  assert.match(settings, /role="switch"/);
  assert.match(settings, /aria-label="陆泽主动敲门"/);
  assert.match(settings, /aria-checked=\{Boolean\(proactiveMessagesEnabled\)\}/);
  assert.match(settings, /saveProactiveMessagesEnabled\(!proactiveMessagesEnabled\)/);
  assert.match(settings, /不设夜间静默/);
  assert.match(settings, /不因你刚刚聊过而冷却/);
  assert.match(settings, /3–8 小时随机心跳/);
  assert.match(settings, /幸福日记和日程提醒不受影响/);
  assert.match(settings, /proactiveMessagesSaving/);
});

test('the frontend app regression suite includes this preference contract', () => {
  assert.match(packageJson.scripts['test:app'], /proactive-messages-settings-regression\.test\.mjs/);
});
