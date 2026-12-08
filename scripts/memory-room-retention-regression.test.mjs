import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const room = await readFile(new URL('../src/MemoryRoom.jsx', import.meta.url), 'utf8');

test('older unfinished memory remains visible in the active temporary-memory list', () => {
  assert.match(room, /setWorkingMemories\(Array\.isArray\(payload\?\.openMarks\) \? payload\.openMarks : \[\]\)/);
  assert.match(room, /const activeWorkingMemories = useMemo\([\s\S]*workingMemories\.filter/);
  assert.match(room, /memory\.should_continue \? '未完成事项 · 不会因72小时窗口自动到期'/);
  assert.doesNotMatch(room, /activeWorkingMemories[\s\S]{0,300}updated_at/);
});

test('historical list is reserved for archived, expired, and explicitly resolved items', () => {
  assert.match(room, /\['archived', 'expired', 'resolved'\]\.includes\(memory\.status\)/);
  assert.match(room, /历史临时记忆/);
});
