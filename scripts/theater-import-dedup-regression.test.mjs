import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTheaterImportSections } from '../src/theaterImport.js';

test('structured theater imports populate dedicated fields without retaining a duplicate full copy', () => {
  const raw = [
    '剧本名：雨夜书店',
    '',
    '世界观：一座靠海的旧城，街道尽头有一间只在雨天营业的书店。',
    '这间书店每晚只点一盏灯。',
    '',
    '人设 / 角色关系：',
    '陆泽是书店的守夜人，记得每一位来客的名字。',
    '叶檀是偶然闯入的访客。',
    '',
    '禁区 / 写作规则：',
    '不要替叶檀决定未说出口的感受。',
    '',
    '我的名字：檀檀',
    '对方名字：陆泽',
  ].join('\n');
  const parsed = parseTheaterImportSections(raw);

  assert.equal(parsed.title, '雨夜书店');
  assert.match(parsed.settings.premise, /只在雨天营业/);
  assert.match(parsed.settings.premise, /每晚只点一盏灯/);
  assert.match(parsed.settings.characters, /守夜人/);
  assert.match(parsed.settings.rules, /不要替叶檀决定/);
  assert.equal(parsed.settings.user_name, '檀檀');
  assert.equal(parsed.settings.assistant_name, '陆泽');
  assert.equal(parsed.settings.worldbook_text, '');
  assert.equal(parsed.settings.worldbook_only, false);
});

test('plain text and markdown worldbooks are kept intact as one source', () => {
  const raw = ['# 北极光小屋', '', '一座藏在雪山里的玻璃屋。', '窗外每晚都有极光。'].join('\n');
  const parsed = parseTheaterImportSections(raw);
  assert.equal(parsed.title, '北极光小屋');
  assert.equal(parsed.settings.worldbook_text, raw);
  assert.equal(parsed.settings.premise, '');
  assert.equal(parsed.settings.characters, '');
  assert.equal(parsed.settings.rules, '');
  assert.equal(parsed.settings.worldbook_only, true);
});

test('title and name-only headers do not accidentally become structured worldbook sections', () => {
  const raw = ['剧本名：海边', '我的名字：檀檀', '对方名字：陆泽', '这是完整的自由设定。'].join('\n');
  const parsed = parseTheaterImportSections(raw);
  assert.equal(parsed.title, '海边');
  assert.equal(parsed.settings.worldbook_text, raw);
  assert.equal(parsed.settings.user_name, '檀檀');
  assert.equal(parsed.settings.assistant_name, '陆泽');
});
