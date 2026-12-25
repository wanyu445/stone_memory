// 每次打开记忆体建立一个流程。只推进本流程已核对的版本，不能借批量成功绕过冲突。
function createSummaryWorkflow({memoryId, events, port}) {
  const targets = new Set(), blocked = new Set();
  for (const row of events) {
    if (row.kind !== 'summaries' || row.id == null) continue;
    const id = String(row.id);
    if (targets.has(id)) blocked.add(id);
    targets.add(id);
  }
  let changes;
  try { changes = port.read(memoryId); } catch { changes = null; }

  function rows() {
    return events.map(row => {
      if (row.kind !== 'summaries') return row;
      const patch = changes?.get(String(row.id))?.patch;
      return patch ? {...row, ...patch} : row;
    });
  }
  function intent({action, text, on, refs, importance}) {
    const validImportance = Number.isInteger(importance) && importance >= 1 && importance <= 5;
    switch (action) {
      case 'edit': return typeof text === 'string' && text.trim() &&
        (importance === undefined || validImportance) &&
        {text, manualProtected:true, ...(importance === undefined ? {} : {importance})};
      case 'importance': return validImportance && {importance, manualProtected:true};
      case 'hide': return {summaryMode:'hidden'};
      case 'restore': return {summaryMode:'daily'};
      case 'event': return typeof on === 'boolean' && {eventAnchor:on};
      case 'retain': {
        if (typeof on !== 'boolean' || (on && (!Array.isArray(refs) || !refs.length))) return null;
        const retainRefs = on ? refs.map(ref => ({date:ref?.date, index:ref?.index, fingerprint:ref?.fingerprint})) : [];
        return {retainAnchor:on, retainRefs, retainRange:null};
      }
    }
  }
  function submit(request = {}) {
    if (request.confirmed !== true) return {saved:[], failed:[], message:'已取消，未保存'};
    const ids = Array.isArray(request.ids) ? [...new Set(request.ids.map(String))] : [];
    const reject = message => ({saved:[], failed:ids, message});
    if (!changes) return reject('无法读取本机摘要，请重新加载页面');
    if (!ids.length) return reject('请选择摘要');
    const patch = intent(request);
    if (!patch || (['edit', 'importance'].includes(request.action) && ids.length !== 1)) return reject('请检查摘要正文或锚点选择');
    const expected = new Map();
    for (const id of ids) {
      if (targets.has(id) && !blocked.has(id)) expected.set(id, changes.get(id)?.rev ?? 0);
    }
    if (!expected.size) return reject('摘要不存在或版本冲突，请重新加载页面');
    let result;
    try { result = port.write(memoryId, expected, patch); }
    catch { return reject('本机模拟保存失败，请检查输入和本机存储'); }
    for (const id of result.conflicts) {
      blocked.add(id);
      // 展示另一窗口的新稿，但本页不能拿它的版本继续写。
      if (result.changes.has(id)) changes.set(id, result.changes.get(id));
      else changes.delete(id);
    }
    const verified = new Set();
    if (result.saved.length) {
      let current;
      try { current = port.read(memoryId); }
      catch {
        for (const id of result.saved) {
          changes.set(id, result.changes.get(id));
          blocked.add(id);
        }
        return {saved:result.saved, failed:ids.filter(id => !result.saved.includes(id)),
          message:'本机模拟已写入，但刷新失败，请重新加载页面核对'};
      }
      for (const id of result.saved) {
        if (JSON.stringify(current.get(id)) !== JSON.stringify(result.changes.get(id))) {
          blocked.add(id);
          continue;
        }
        changes.set(id, current.get(id));
        verified.add(id);
      }
    }
    const saved = [...verified], failed = ids.filter(id => !verified.has(id));
    const row = ids.length === 1 ? rows().find(item => String(item.id) === ids[0]) : undefined;
    const message = `本机模拟已保存 ${saved.length} 条` +
      (failed.length ? `，${failed.length} 条失败（版本冲突或摘要不可用），请重新加载页面` : '');
    return {saved, failed, row, message};
  }
  return {rows, submit, readable:changes!==null};
}
