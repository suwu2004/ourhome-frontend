import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const room = await readFile(new URL('../src/MemoryRoom.jsx', import.meta.url), 'utf8');

test('active temporary memories are bounded by 72 hours even when unfinished', () => {
  assert.match(room, /const TEMPORARY_MEMORY_WINDOW_MS = 72 \* 60 \* 60 \* 1000/);
  assert.match(room, /const activeWorkingMemories = useMemo\([\s\S]*workingMemories\.filter/);
  assert.match(room, /Date\.parse\(memory\.updated_at \|\| memory\.created_at \|\| ''\)/);
  assert.match(room, /lastTouchedAt >= cutoff/);
  assert.match(room, /expiresAt > now/);
  assert.doesNotMatch(room, /不会因72小时窗口自动到期/);
});
test('historical list is reserved for archived, expired, and explicitly resolved items', () => {
  assert.match(room, /\['archived', 'expired', 'resolved'\]\.includes\(memory\.status\)/);
  assert.match(room, /历史临时记忆/);
});


test('manual archive and restore controls are available for temporary memories', () => {
  assert.match(room, /updateWorkingMemory\(memory, \{ status: 'archived' \}\)/);
  assert.match(room, /status: 'active', should_continue: true, expires_at: null/);
  assert.match(room, /手动归档这条临时记忆/);
});


test('temporary memory cards can expand the complete event chain for current and historical versions', () => {
  assert.match(room, /function MemoryEventChain/);
  assert.match(room, /事件脉络 · 起因、经过与结果/);
  assert.match(room, /eventChain=\{memory\.metadata\?\.event_chain\}/);
  assert.match(room, /eventChain=\{version\.event_chain\}/);
  for (const key of ['trigger', 'context', 'user_action', 'assistant_action', 'outcome', 'next_step']) {
    assert.ok(room.includes("'" + key + "'"), key);
  }
});
