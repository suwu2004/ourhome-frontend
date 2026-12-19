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


test('manual archive and restore controls are available for temporary memories', () => {
  assert.match(room, /updateWorkingMemory\(memory, \{ status: 'archived' \}\)/);
  assert.match(room, /status: 'active', should_continue: true, expires_at: null/);
  assert.match(room, /手动归档这条临时记忆/);
});


test('daily summaries returned by memory-log are visible separately from working memory marks', () => {
  assert.match(room, /setWorkingSummaries\(Array\.isArray\(payload\?\.summaries\) \? payload\.summaries : \[\]\)/);
  assert.match(room, /const recentDailySummaries = useMemo\(\(\) => workingSummaries\.slice\(0, 7\)/);
  assert.match(room, /const olderDailySummaries = useMemo\(\(\) => workingSummaries\.slice\(7\)/);
  assert.match(room, /每日摘要/);
  assert.match(room, /summary\?\.summary/);
  assert.match(room, /summary\?\.highlights/);
  assert.match(room, /summary\?\.open_threads/);
});
