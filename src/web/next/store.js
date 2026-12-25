// 键名与旧草稿兼容。持久化模式每次读原值，保留跨标签页冲突检测和配额错误。
const MemoryStore = (() => {
  const settingsPrefix = 'sm-settings202:';
  function keys(id) {
    const mid = encodeURIComponent(id);
    return Object.freeze({
      settings: settingsPrefix + mid,
      injection: 'sm-injection-v1:' + mid,
      dream: 'sm-dream206:' + mid,
      rules: 'sm-rules206:' + mid,
      prompts: 'sm-mock-prompts-v1:' + mid + ':',
      simulatedDreams: 'sm-mock-dreams-v1:' + mid,
      simulatedRules: 'sm-mock-rules-v1:' + mid,
      imports: 'sm-local-import-v1:' + mid,
      feelings: 'sm-draft-feelings-v1:' + id,
      simulatedSummaries: 'sm-mock-summaries-v1:' + mid,
      covers: 'sm-book-settings-v1:' + mid + ':',
      books: 'sm-book191:' + mid + ':',
      scratch: 'sm-scratch-demo:' + id,
    });
  }
  function volatile() {
    const state = new Map();
    return {
      get length() { return state.size; },
      key: index => Array.from(state.keys())[index] ?? null,
      getItem: key => state.get(key) ?? null,
      setItem: (key, value) => state.set(key, String(value)),
      removeItem: key => state.delete(key),
    };
  }
  // 延迟访问，浏览器禁用存储时仍能启动；不要把写入失败伪装成本机已保存。
  function create(storage = volatile()) {
    return {
      keys, shellKey: 'sm-prototype-shell-v1',
      providersKey: 'sm-providers202', calendarKey: 'sm-prototype-cal-mode',
      *settingsKeys() {
        for (let i = 0; i < storage.length; i++) {
          const key = storage.key(i);
          if (key?.startsWith(settingsPrefix)) yield key;
        }
      },
      get length() { return storage.length; },
      key: index => storage.key(index),
      getItem: key => storage.getItem(key),
      setItem: (key, value) => storage.setItem(key, value),
      removeItem: key => storage.removeItem(key),
    };
  }
  function browser(name) {
    return create({
      get length() { return window[name].length; },
      key: i => window[name].key(i),
      getItem: k => window[name].getItem(k),
      setItem: (k, v) => window[name].setItem(k, v),
      removeItem: k => window[name].removeItem(k),
    });
  }
  return Object.assign(browser('localStorage'), { session: browser('sessionStorage'), create });
})();
