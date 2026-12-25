// 只读兼容旧原型编辑，底稿签名不一致时不套用。新版差量优先，不改写旧键。
function legacySummaryBase(events,raw){
  if(!raw)return events;
  const saved=new Map(JSON.parse(raw));
  return events.map(e=>{
    if(e.kind!=='summaries')return e;
    const patch=saved.get(String(e.id));if(!patch)return e;
    let signature=0;
    for(const c of JSON.stringify([e.date,e.text,e.summaryMode,e.coarseSummary,e.coreTerms,e.eventAnchor,e.retainAnchor,e.retainRange]))signature=(Math.imul(31,signature)+c.charCodeAt(0))|0;
    if(patch._base!==signature)return e;
    const next={...e};
    for(const key of ['text','summaryMode','coarseSummary','coreTerms','retainRange','retainAnchor','eventAnchor'])if(Object.hasOwn(patch,key))next[key]=patch[key];
    if(patch.text!==undefined)next.manualProtected=true;
    // 旧版的删除仅隐藏于本机；在新版中保留恢复入口。
    if(patch.deleted)next.summaryMode='hidden';
    return next;
  });
}
// 仅用于本机模拟。每库一个独立键，每条摘要独立递增版本。
function createSnapshotSummaryPort({store, keyFor}) {
  const nonempty = value => typeof value === 'string' && !!value.trim();
  const fields = new Set(['text','manualProtected','importance','summaryMode','eventAnchor','retainAnchor','retainRefs','retainRange']);
  function check(ok) {
    if (!ok) throw Error('摘要模拟数据异常');
  }
  function validRef(ref) {
    if (!ref || Object.keys(ref).length !== 3 || !nonempty(ref.fingerprint) ||
        !Number.isSafeInteger(ref.index) || ref.index < 0 || typeof ref.date !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(ref.date)) return false;
    const time = Date.parse(ref.date);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0,10) === ref.date;
  }
  function validate(patch) {
    check(patch && Object.keys(patch).length && Object.keys(patch).every(k => fields.has(k)));
    if ('text' in patch) check(nonempty(patch.text) && patch.manualProtected === true);
    else if ('manualProtected' in patch) check(patch.manualProtected === true);
    if ('importance' in patch) check(Number.isInteger(patch.importance) && patch.importance >= 1 && patch.importance <= 5);
    if ('summaryMode' in patch) check(['daily','hidden'].includes(patch.summaryMode));
    if ('eventAnchor' in patch) check(typeof patch.eventAnchor === 'boolean');
    if ('retainAnchor' in patch || 'retainRefs' in patch || 'retainRange' in patch) {
      const refs = patch.retainRefs;
      check(patch.retainRange === null && Array.isArray(refs) && patch.retainAnchor === (refs.length > 0));
      for (const ref of refs) check(validRef(ref));
    }
  }
  function read(memoryId) {
    check(nonempty(memoryId));
    const key = keyFor(memoryId);
    check(nonempty(key));
    const raw = store.getItem(key);
    const data = raw == null ? {memoryId, changes:[]} : JSON.parse(raw);
    check(data?.memoryId === memoryId && Array.isArray(data.changes) && Object.keys(data).length === 2);
    const changes = new Map();
    for (const item of data.changes) {
      check(nonempty(item?.id) && !changes.has(item.id) && Object.keys(item).length === 3 &&
        Number.isSafeInteger(item.rev) && item.rev > 0);
      validate(item.patch);
      changes.set(item.id, item);
    }
    return changes;
  }
  function write(memoryId, expected, patch) {
    validate(patch);
    const changes = read(memoryId), saved = [], conflicts = [];
    for (const [id, rev] of expected) {
      const prior = changes.get(id);
      if ((prior?.rev ?? 0) !== rev) {
        conflicts.push(id);
        continue;
      }
      check(nonempty(id) && Number.isSafeInteger(rev + 1));
      changes.set(id, {id, rev:rev + 1, patch:{...prior?.patch, ...patch}});
      saved.push(id);
    }
    if (saved.length) {
      const next = JSON.stringify({memoryId, changes:[...changes.values()]});
      store.setItem(keyFor(memoryId), next);
    }
    return {saved, conflicts, changes};
  }
  return {read, write};
}
