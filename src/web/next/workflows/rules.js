// 纯应用流程。一个实例只处理一个记忆体，不依赖页面或传输协议。
function createRuleWorkflow(memoryId, port, invalidate = () => {}) {
  if (!memoryId) throw Error('缺少记忆体');
  let snapshot, busy = false, revision = 0, pending = false;
  const result = (phase, message = '') => ({phase, message, rows:snapshot?.rows || [],
    writable:!!snapshot?.version && !pending, revision});
  async function read() {
    const next = await port.list(memoryId);
    // 预览也会读取集合；只有版本改变或核对写入后才作废当前编辑意图。
    if (!snapshot || pending || next.version !== snapshot.version) revision++;
    snapshot = next;
    pending = false;
    return result('ready', snapshot.version ? '' : '服务端尚未支持版本保护，仅可查看。');
  }
  async function refresh() {
    if (busy) return result('busy');
    busy = true;
    try { return await read(); }
    catch { return result('readFailed', '无法读取规则，请重新读取。'); }
    finally { busy = false; }
  }
  async function submit(intent) {
    if (busy) return result('busy');
    const {action, name, content, confirmed} = intent;
    if (action === 'delete' && !confirmed) return result('cancelled');
    if (pending || !snapshot?.version || intent.revision !== revision)
      return result('blocked', '请先重新读取并核对规则。');
    if (!['import','update','enable','disable','delete'].includes(action) ||
        typeof name !== 'string' || !name || (action==='import' && !/^[\w.()\-\u4e00-\u9fff]+\.md$/.test(name)))
      return result('rejected', '请使用有效的 Markdown 文件名。');
    if (['import','update'].includes(action) && !content?.trim())
      return result('rejected', '请填写指令内容。');
    const exists = snapshot.rows.some(r => r.id === name);
    if (action === 'import' ? exists : !exists)
      return result('rejected', exists ? '名称已存在，请换个名字。' : '规则已不存在。');
    busy = true;
    try {
      const outcome = await port.write(memoryId, {action, name, content, version:snapshot.version});
      if (outcome === 'rejected') return result('rejected', '未保存，请检查内容与权限。');
      pending = true;
      invalidate(memoryId);
      if (outcome === 'conflict') return result('conflict', '规则已有变化，请先核对新版本。');
      if (outcome !== 'saved') return result('unknown', '写入结果未知，请重新读取核对。');
      try { return await read(); }
      catch { return result('stale', '已保存，刷新失败。请重新读取，不要重复提交。'); }
    } catch {
      pending = true;
      invalidate(memoryId);
      return result('unknown', '写入结果未知，请重新读取核对。');
    } finally { busy = false; }
  }
  return {refresh, submit};
}
