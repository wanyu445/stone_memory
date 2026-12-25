// 页面传记忆体描述符；只有快照适配器解释 dataUrl 和每日相对路径。
const MemoryAPI = (() => {
  async function request(path, options = {}) {
    const response = await fetch(path, {cache: 'no-store', ...options});
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${path}`);
    return response;
  }
  const json = async (path, options) => (await request(path, options)).json();
  const empty = ({label} = {}) => ({label: label || '', events: [], features: [], rules: [],
    notebooks: [], notes: [], dreams: [], conversations: []});

  // 预览代理会重写相对请求，不能把它拼成站点根路径。
  function relativePath(url) {
    const base = new URL('.', document.baseURI);
    if (url.origin !== base.origin) throw new Error('快照地址必须同源');
    const from = base.pathname.split('/').filter(Boolean);
    const to = url.pathname.split('/').filter(Boolean);
    let i = 0;
    while (i < from.length && from[i] === to[i]) i++;
    return (i === from.length ? './' : '../'.repeat(from.length - i)) + to.slice(i).join('/') + url.search;
  }

  function snapshotAdapter({maxAge = 60000} = {}) {
    const cache = new Map();
    const invalidate = id => id == null ? cache.clear() : cache.delete(id);
    async function listMemories(options) {
      const result = await json('memories.json', options);
      invalidate();
      return result;
    }
    async function snapshot(memory, {signal} = {}) {
      signal?.throwIfAborted();
      if (!memory?.dataUrl) return empty(memory);
      const {id, dataUrl, snapshotAt} = memory;
      const current = cache.get(id);
      if (current?.path === dataUrl && current.version === snapshotAt && current.until > Date.now()) {
        if (current.value) return current.value;
        // 带取消信号的消费者不能互相中止。
        if (!signal && !current.signal) return current.pending;
      }
      const entry = {path: dataUrl, version: snapshotAt, signal, until: Date.now() + maxAge};
      cache.set(id, entry);
      try {
        entry.pending = json(relativePath(new URL(dataUrl, document.baseURI)), {signal});
        entry.value = await entry.pending;
        return entry.value;
      } catch (error) {
        if (cache.get(id) === entry) invalidate(id);
        throw error;
      }
    }
    async function getDay(memory, date, {signal} = {}) {
      const data = await snapshot(memory, {signal});
      const day = data.conversations.find(row => row.date === date);
      if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('每日对话索引异常');
      const base = new URL(memory.dataUrl, document.baseURI);
      const url = new URL(day.url || `strata-conversations/${date}.json`, base);
      const rows = await json(relativePath(url), {signal});
      if (!Array.isArray(rows)) throw new Error('每日对话格式异常');
      return rows;
    }
    async function getLatestActivity(memory, options) {
      const data = await snapshot(memory, options);
      const summaryDate = data.events.reduce((d, e) => e.kind === 'summaries' && e.date > d ? e.date : d, '');
      const chatDate = data.conversations.reduce((d, e) => e.date > d ? e.date : d, '');
      let chatTime = '';
      if (chatDate) {
        try {
          const rows = await getDay(memory, chatDate, options);
          chatTime = rows.reduce((a, b) => !a || a.timestamp < b.timestamp ? b : a, null)?.time || '';
        } catch (error) {
          if (error.name === 'AbortError') throw error;
          // 时间不可用时保留索引中的日期。
        }
      }
      return {summaryDate, chatDate, chatTime};
    }
    return {
      listMemories, invalidate, getDay, getLatestActivity,
      // 编辑、归一化与本机补丁不能污染其他消费者的原始快照。
      getMemoryData: async (...args) => structuredClone(await snapshot(...args)),
      exportMemory: (...args) => SnapshotBackup.exportMemory(...args),
      async readBackupFile(path) {
        return new Uint8Array(await (await request(path, {redirect: 'error'})).arrayBuffer());
      },
    };
  }

  // 正式路由由接入方提供，不猜测 CLI 写入接口。导出端点直接返回 ZIP。
  function httpAdapter(routes) {
    const endpoint = (key, ...args) => {
      if (typeof routes[key] !== 'function') throw Error('该功能尚未接入正式服务');
      return routes[key](...args);
    };
    // 旧接入方提供 URL；正式适配器可以直接完成请求并返回结构化结果。
    async function read(key, options, ...args) {
      const value = endpoint(key, ...args);
      return typeof value === 'string' ? json(value, options) : value;
    }
    return {
      listMemories: routes.readManifest || (options => json(routes.listMemories(), options)),
      getMemoryData: async (m, options) => m.local ? empty(m) : read('getMemoryData', options, m.id, options),
      pin:routes.pin&&((m,input)=>routes.pin(m.id,input)),
      revise:routes.revise&&((m,items)=>routes.revise(m.id,items)),
      readPage:(m,params,options)=>read('readPage',options,m.id,params,options),
      readSection:(m,key,options)=>read('readSection',options,m.id,key,options),
      getDay: async (m, date, options) => read('getDay', options, m.id, date, options),
      getLatestActivity: async (m, options) => m.local ? {} : read('getLatestActivity', options, m.id, options),
      async exportMemory(m, {signal} = {}) {
        return (await request(endpoint('exportMemory',m.id), {signal})).blob();
      },
      invalidate(id) { routes.invalidate?.(id); },
    };
  }
  return window.MemoryHTTPRoutes ? httpAdapter(window.MemoryHTTPRoutes) : snapshotAdapter();
})();
