// 快照没有场景模板。以下为自编示例，不代表实际挖掘配置。
function createSnapshotPromptPort({store, keyFor}) {
  const examples = {
    summary:'根据 {aiName} 与 {userName} 的对话，按时间概述重要事件和已确认的决定。\n关系背景仅供参考：{relationshipTimeline}',
    feature:'阅读摘要，列出 {userName} 明确表达的偏好，并注明依据。不要推测{subjectPronoun}未表达的意图。',
  };
  const variables = new Set(['aiName', 'userName', 'subjectPronoun', 'relationshipTimeline']);
  const nonempty = value => typeof value === 'string' && !!value.trim();
  function validate(id, task, text) {
    if (!nonempty(id) || typeof task !== 'string' || !Object.hasOwn(examples, task)) return '记忆体或任务无效';
    if (!nonempty(text)) return '提示词不能为空';
    if (text.length > 100000) return '提示词不能超过 100000 个字符';
    // 与 CLI 一致：只识别单层命中的变量，不把 JSON 等其他大括号当成占位符。
    for (const [, name] of text.matchAll(/\{([A-Za-z][A-Za-z0-9_]*)\}/g)) {
      if (!variables.has(name)) return `未知提示词变量：{${name}}`;
    }
    return '';
  }
  function load(id, task) {
    if (validate(id, task, examples[task])) throw Error('无效提示词目标');
    const key = keyFor(id, task);
    if (!nonempty(key)) throw Error('无效存储键');
    const raw = store.getItem(key);
    const version = JSON.stringify([id, task, raw]);
    if (raw === null) return {key, version, rev:0, text:examples[task]};
    const row = JSON.parse(raw);
    if (typeof raw !== 'string' || row?.id !== id || row.task !== task || Object.keys(row).length !== 4 ||
        !Number.isSafeInteger(row.rev) || row.rev < 1 || validate(id, task, row.text)) throw Error('提示词数据异常');
    return {key, version, rev:row.rev, text:row.text};
  }
  function read(id, task) {
    const {version, rev, text} = load(id, task);
    return {version, text, defaultText:examples[task], source:rev ? '本机模拟草稿' : '模拟示例'};
  }
  function write(id, task, text, version) {
    if (validate(id, task, text)) return 'rejected';
    try {
      const current = load(id, task);
      if (current.version !== version) return 'conflict';
      const rev = current.rev + 1;
      if (!Number.isSafeInteger(rev)) return 'rejected';
      const next = JSON.stringify({id, task, rev, text});
      store.setItem(current.key, next);
      try { return store.getItem(current.key) === next ? 'saved' : 'unknown'; }
      catch { return 'unknown'; }
    } catch { return 'rejected'; }
  }
  return {read, validate, write};
}
