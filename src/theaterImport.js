const IMPORT_SECTIONS = [
  ['title', /^(?:#+\s*)?(?:剧本名|剧场名|小剧场名|书名|标题|世界名|世界名称)\s*[：:]\s*(.*)$/i],
  ['premise', /^(?:#+\s*)?(?:世界观|背景|剧情设定|故事设定|世界设定|故事背景|设定)\s*[：:]?\s*(.*)$/i],
  ['characters', /^(?:#+\s*)?(?:人设(?:\s*[/／]\s*角色关系)?|人物设定|角色卡|角色|角色关系|关系|人物关系|cp|主角)\s*[：:]?\s*(.*)$/i],
  ['rules', /^(?:#+\s*)?(?:禁区(?:\s*[/／]\s*写作规则)?|避雷|规则|写作规则|注意事项|不能|不要|防ooc|防 OOC|ooc)\s*[：:]?\s*(.*)$/i],
  ['user_name', /^(?:#+\s*)?(?:我的名字|我的昵称|玩家名|用户名|主控名|女主名|我在这里叫)\s*[：:]\s*(.*)$/i],
  ['assistant_name', /^(?:#+\s*)?(?:对方名字|对方昵称|剧场称呼|小剧场称呼|男主名|对手戏名字|他在这里叫)\s*[：:]\s*(.*)$/i],
];

function appendSection(target, key, value) {
  const text = String(value || '').trim();
  if (!text) return;
  target[key] = [target[key], text].filter(Boolean).join('\n').trim();
}

export function parseTheaterImportSections(rawText) {
  const text = String(rawText || '').replace(/\r\n?/g, '\n').trim();
  const title = '导入的小世界';
  const settings = {
    worldbook_text: '',
    worldbook_only: false,
    premise: '',
    characters: '',
    rules: '',
    user_name: '',
    assistant_name: '',
  };
  if (!text) return { title, settings };

  const headingTitle = text.match(/^#\s+(.+)$/m)?.[1]?.trim() || '';
  const buckets = { premise: '', characters: '', rules: '', user_name: '', assistant_name: '' };
  let resolvedTitle = title;
  let currentSection = '';
  let hasStructuredContent = false;
  let skippedMarkdownTitle = false;
  const preamble = [];

  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    const matched = IMPORT_SECTIONS.find(([, pattern]) => pattern.test(trimmed));
    if (!matched) {
      if (currentSection && ['premise', 'characters', 'rules'].includes(currentSection)) {
        appendSection(buckets, currentSection, line);
      } else if (!skippedMarkdownTitle && headingTitle && trimmed === '# ' + headingTitle) {
        skippedMarkdownTitle = true;
      } else {
        preamble.push(line);
      }
      continue;
    }

    const [section, pattern] = matched;
    const inline = trimmed.match(pattern)?.[1]?.trim() || '';
    if (section === 'title') {
      if (inline) resolvedTitle = inline.slice(0, 80);
      currentSection = '';
    } else if (section === 'user_name' || section === 'assistant_name') {
      if (inline) buckets[section] = inline.slice(0, 40);
      currentSection = '';
    } else {
      currentSection = section;
      hasStructuredContent = true;
      appendSection(buckets, currentSection, inline);
    }
  }

  if (resolvedTitle === title && headingTitle) resolvedTitle = headingTitle.slice(0, 80);

  if (hasStructuredContent) {
    settings.premise = [preamble.join('\n').trim(), buckets.premise].filter(Boolean).join('\n\n');
    settings.characters = buckets.characters;
    settings.rules = buckets.rules;
    settings.user_name = buckets.user_name;
    settings.assistant_name = buckets.assistant_name;
    // Structured imports are represented once in their dedicated fields.
    settings.worldbook_text = '';
    settings.worldbook_only = false;
  } else {
    // Unstructured imports remain intact as one complete worldbook.
    settings.worldbook_text = text;
    settings.worldbook_only = true;
    settings.user_name = buckets.user_name;
    settings.assistant_name = buckets.assistant_name;
  }

  return { title: resolvedTitle, settings };
}
