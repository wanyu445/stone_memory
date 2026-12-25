// 本机规则差量。底稿已包含旧偏好，版本只在内存比较，不写入存储。
function createSnapshotRulePort({readBase, store, keyFor}) {
  const nonempty = s => typeof s === 'string' && !!s.trim();
  const filename = s => nonempty(s) && /^[\w.()\-\u4e00-\u9fff]+\.md$/.test(s);
  const stem = s => s.trim().replace(/\.md$/i, '').trim().toLowerCase();
  const check = ok => { if (!ok) throw Error('规则数据异常'); };

  function load(id, base) {
    const key = keyFor(id);
    check(nonempty(key) && Array.isArray(base));
    const rows = new Map();
    for (const r of base) {
      check(nonempty(r?.id) && !rows.has(r.id) && typeof r.title === 'string' &&
        typeof r.text === 'string' && typeof r.enabled === 'boolean' &&
        (r.redacted === undefined || typeof r.redacted === 'boolean'));
      rows.set(r.id, {...r});
    }
    const raw = store.getItem(key);
    const data = raw == null ? {rev:0, changes:[]} : JSON.parse(raw);
    check(Number.isSafeInteger(data?.rev) && data.rev >= 0 && Array.isArray(data.changes) &&
      Object.keys(data).length === 2);
    const changes = new Map();
    for (const patch of data.changes) {
      const name = patch?.id, row = rows.get(name);
      check(nonempty(name) && !changes.has(name));
      changes.set(name, patch);
      if (patch.deleted === true) {
        check(Object.keys(patch).length === 2 && !row?.redacted);
        rows.delete(name);
      } else {
        check(Object.keys(patch).length > 1 && Object.keys(patch).every(k => ['id','text','enabled','added'].includes(k)));
        check(patch.enabled === undefined || typeof patch.enabled === 'boolean');
        check(patch.text === undefined || (nonempty(patch.text) && !row?.redacted));
        if (patch.added !== undefined) {
          check(patch.added === true && filename(name) && nonempty(patch.text) && typeof patch.enabled === 'boolean');
          rows.set(name, {id:name, title:name, text:patch.text, enabled:patch.enabled});
        } else if (row) Object.assign(row, patch);
      }
    }
    return {key, rows, changes, rev:data.rev, version:JSON.stringify([id, base, raw])};
  }

  async function list(id) {
    check(nonempty(id));
    const {version, rows} = load(id, await readBase(id));
    return {version, rows:[...rows.values()]};
  }

  async function write(id, {action, name, content, version}) {
    if (!nonempty(id) || !nonempty(name) || !nonempty(version)) return 'rejected';
    try {
      const base = await readBase(id);
      // 从重读差量到写入之间不让出执行权，避免同一页面多个实例互相覆盖。
      const state = load(id, base);
      if (version !== state.version) return 'conflict';
      const {key, rows, changes, rev} = state;
      const row = rows.get(name), original = base.find(r => r.id === name);
      const patch = changes.get(name) || {id:name};
      if (action === 'import') {
        if (!filename(name) || !nonempty(content)) return 'rejected';
        for (const r of rows.values()) {
          if (stem(r.title) === stem(name) || stem(r.id) === stem(name)) return 'rejected';
        }
        changes.set(name, {id:name, added:true, text:content, enabled:true});
      } else if (!row) return 'rejected';
      else if (action === 'delete') {
        if (row.redacted) return 'rejected';
        if (original) changes.set(name, {id:name, deleted:true});
        else changes.delete(name);
      } else {
        if (action === 'update' && !row.redacted && nonempty(content)) patch.text = content;
        else if (action === 'enable' || action === 'disable') patch.enabled = action === 'enable';
        else return 'rejected';
        if (!patch.added) {
          if (patch.text === original.text) delete patch.text;
          if (patch.enabled === original.enabled) delete patch.enabled;
        }
        if (Object.keys(patch).length === 1) changes.delete(name);
        else changes.set(name, patch);
      }
      check(Number.isSafeInteger(rev + 1));
      const next = JSON.stringify({rev:rev + 1, changes:[...changes.values()]});
      store.setItem(key, next);
      return store.getItem(key) === next ? 'saved' : 'rejected';
    } catch { return 'rejected'; }
  }
  return {list, write};
}
