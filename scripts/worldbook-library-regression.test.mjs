import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const memory = fs.readFileSync(new URL('../src/MemoryRoom.jsx', import.meta.url), 'utf8');
const memoryCss = fs.readFileSync(new URL('../src/MemoryRoom.css', import.meta.url), 'utf8');
const root = fs.readFileSync(new URL('../src/Root.jsx', import.meta.url), 'utf8');
const theater = fs.readFileSync(new URL('../src/TheaterRoom.jsx', import.meta.url), 'utf8');
const worldbooks = fs.readFileSync(new URL('../src/WorldbookLibrary.jsx', import.meta.url), 'utf8');
const worldbookCss = fs.readFileSync(new URL('../src/WorldbookLibrary.css', import.meta.url), 'utf8');
const rules = fs.readFileSync(new URL('../src/TheaterRuleLibrary.jsx', import.meta.url), 'utf8');
const ruleCss = fs.readFileSync(new URL('../src/TheaterRuleLibrary.css', import.meta.url), 'utf8');
const mobilePolish = fs.readFileSync(new URL('../src/MobileUiPolish.css', import.meta.url), 'utf8');

test('memory room is the shared entry for persona, memory, rules, and lorebooks', () => {
  assert.match(memory, /陆泽的大脑/);
  assert.match(memory, /<TheaterRuleLibrary \/>/);
  assert.match(memory, /<WorldbookLibrary \/>/);
  assert.doesNotMatch(memory, /管表达与行动|管人物与背景|管真实经历/);
  assert.match(memory, /mountOnOpen/);
});

test('active memory stays separate while the three automatic layers share one overview card', () => {
  assert.match(memory, /title="主动记忆"/);
  assert.match(memory, /title="记忆总览"/);
  assert.match(memory, /核心、阶段和临时记忆放在同一个框里/);
  assert.match(memory, /className="memory-layer-tabs" role="tablist"/);
  assert.doesNotMatch(memory, /title="记忆分层"/);
});

test('memory refresh uses the same clean typographic glyph as API usage records', () => {
  assert.match(memory, /aria-label="刷新全部记忆"/);
  assert.match(memory, /fontFamily: 'Arial, sans-serif', fontSize: 20/);
  assert.match(memory, />↻<\/button>/);
  assert.doesNotMatch(memory, />🔄<\/button>/);
});

test('temporary memory includes current notes and archived history without duplicating diary summaries', () => {
  assert.match(memory, /setWorkingHistory\(Array\.isArray\(payload\?\.historyMarks\)/);
  assert.doesNotMatch(memory, /dailySummaries|setDailySummaries|每日摘要/);
  assert.match(memory, /历史临时记忆/);
  assert.match(memory, /TEMPORARY_MEMORY_WINDOW_MS = 72 \* 60 \* 60 \* 1000/);
  assert.match(memory, /待续事项 · 72小时内有效/);
  assert.match(memory, /历史临时记忆/);
  assert.match(memory, /memory\.should_continue \? '待续' : '近况'/);
  assert.match(memoryCss, /\.memory-history-disclosure/);
});

test('worldbook shelf keeps creation upload activation and scope simple', () => {
  assert.match(worldbooks, /手动创建/);
  assert.match(worldbooks, /上传文件/);
  assert.match(worldbooks, /type="file" hidden multiple/);
  assert.match(worldbooks, /lorebooks\/import-collection/);
  assert.match(worldbooks, /JSON \/ DOCX \/ TXT \/ MD，可多选/);
  assert.match(worldbooks, /已启用 · \$\{scopeLabel\(book\)\}/);
  assert.match(worldbooks, /未启用/);
  assert.match(worldbooks, /名称 \+ 正文，一次写完/);
  assert.match(worldbooks, />使用位置</);
  assert.match(worldbooks, />启用</);
  assert.match(worldbooks, /触发方式（可选）/);
  assert.doesNotMatch(worldbooks, /简介（可选）/);
  assert.doesNotMatch(worldbooks, />扫描深度</);
  assert.doesNotMatch(worldbooks, />单轮预算</);
  assert.doesNotMatch(worldbooks, /允许关联设定继续唤醒/);
  assert.doesNotMatch(worldbooks, /导出备份/);
});

test('worldbook housekeeping avoids redundant writes and exposes empty activation shells', () => {
  assert.match(worldbooks, /target_book_id: bookDraft\.target_book_id \|\| null/);
  assert.match(worldbooks, /form\.append\('enabled', String\(importEnabled\)\)/);
  assert.doesNotMatch(worldbooks, /if \(!importEnabled && data\.id\)/);
  assert.match(worldbooks, /entries: \[\{/);
  assert.doesNotMatch(worldbooks, /const entryResponse = await apiFetch/);
  assert.match(worldbooks, /enabled_entry_count/);
  assert.match(worldbooks, /暂无启用内容/);
  assert.match(worldbooks, /isBookEffectivelyEnabled/);
});

test('worldbook shelf shows guaranteed constant-context weight and warns only at the real compiled cap', () => {
  assert.match(worldbooks, /lorebooks\/context-budget/);
  assert.match(worldbooks, /constant_context_chars/);
  assert.match(worldbooks, /常驻上下文：Chat/);
  assert.match(worldbooks, /reached_cap/);
  assert.match(worldbooks, /已经达到本轮总上限/);
  assert.match(worldbooks, /Rolling deploy compatibility: budget visibility is optional/);
});

test('worldbook shelf waits for an explicit tap before loading one book body', () => {
  assert.match(worldbooks, /lorebooks\?summary=1/);
  assert.match(worldbooks, /apiFetch\(`\$\{BACKEND\}\/lorebooks\/\$\{bookId\}`\)/);
  assert.match(worldbooks, /detailLoading/);
  assert.match(worldbooks, /正在打开正文…/);
  assert.match(worldbooks, /Rolling deploy compatibility/);
  assert.doesNotMatch(worldbooks, /nextBooks\[0\]\?\.id/);
});

test('existing worldbook detail is not permanently an add-entry form', () => {
  assert.match(worldbooks, /entryEditorOpen &&/);
  assert.match(worldbooks, /openNewEntry/);
  assert.match(worldbooks, /openEntryEditor/);
  assert.match(worldbooks, /worldbook-entry-editor-title/);
  assert.match(worldbooks, /worldbook-detail-status/);
});

test('theater no longer duplicates the shared rule-library controls', () => {
  assert.doesNotMatch(root, /TheaterRuleLibrary/);
  assert.doesNotMatch(theater, /globalRulesOpen|loadGlobalRules|小剧场通用规则/);
  assert.doesNotMatch(rules, /createPortal|MutationObserver|placement = 'theater'/);
  assert.match(rules, /只进小剧场、只进 Chat/);
});

test('memory rules and worldbooks keep a one-hand mobile layout', () => {
  assert.match(memoryCss, /@media \(max-width: 560px\)[\s\S]*\.memory-knowledge-grid \{\s*grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(memoryCss, /\.memory-layer-tabs \{[\s\S]*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/);
  assert.match(worldbookCss, /@media \(max-width: 760px\)[\s\S]*\.worldbook-layer \{ align-items: flex-end/);
  assert.doesNotMatch(worldbooks, /worldbook-mobile-tabs/);
  assert.doesNotMatch(worldbooks, />详情<\/button>/);
  assert.match(worldbooks, /worldbook-mobile-back/);
  assert.match(worldbookCss, /\.worldbook-mobile-back \{ display: block/);
  assert.match(worldbookCss, /worldbook-sidebar\.is-mobile-hidden/);
  assert.doesNotMatch(worldbooks, /书本设置|知识条目/);
  assert.match(rules, /theater-rule-mobile-tabs/);
  assert.doesNotMatch(rules, />添加规则<\/button>/);
  assert.match(ruleCss, /theater-rule-list\.is-mobile-hidden/);
  assert.match(mobilePolish, /theater-rule-library-trigger:not\(\.is-memory\)/);
  assert.match(ruleCss, /@media \(max-width: 460px\)[\s\S]*\.theater-rule-editor-actions \{\s*grid-template-columns: 1fr/);
});
