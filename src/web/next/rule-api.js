// 端口：只有明确支持集合条件写的服务才交给正式流程。旧服务只读。
function createRuleHTTP(route, send = fetch) {
  function endpoint(id) {
    if (!id || id === '.' || id === '..') throw Error('无效的目标库');
    const target=route(id);
    const url = new URL(target, document.baseURI);
    if (url.origin !== location.origin || url.search || url.hash) throw Error('无效的规则地址');
    // 保留站点根路径交给同源 fetch；DSH 预览代理会负责前缀重写，绝对 URL 会被再包一层。
    return target.replace(/\/$/, '');
  }
  const options = {redirect:'error', cache:'no-store', credentials:'same-origin'};
  return {
    async list(id) {
      const res = await send(endpoint(id), options);
      if (!res.ok) throw Error('读取规则失败');
      const {rows,version:bodyVersion} = await res.json();
      if (!Array.isArray(rows) || rows.some(r => !r || typeof r.name !== 'string' ||
          typeof r.content !== 'string' || typeof r.injected !== 'boolean') ||
          new Set(rows.map(r=>r.name)).size !== rows.length) throw Error('规则格式异常');
      // 预览代理会过滤 ETag 等响应头；正文版本同样可作为条件写依据。
      const tag = res.headers.get('etag');
      const headerVersion = res.headers.get('X-Rule-Preconditions') === 'collection-v1' ? tag : null;
      const version = [headerVersion, bodyVersion].find(v => /^"[^"\r\n]+"$/.test(v || '')) || null;
      return {version, rows:rows.map(r => ({id:r.name,title:r.name,text:r.content,enabled:r.injected}))};
    },
    async write(id, {action,name,content,version}) {
      if (!/^[\w.()\-\u4e00-\u9fff]+\.md$/.test(name)) return 'rejected';
      const path = endpoint(id), target = path + '/' + encodeURIComponent(name);
      const headers = {'If-Match':version};
      let url = path, method = 'POST', body;
      if (action === 'import' || action === 'update') {
        if (action === 'update') method = 'PUT';
        headers['Content-Type']='application/json';
        body=JSON.stringify({name,content});
      } else if (action === 'delete') { method = 'DELETE'; url = target; }
      else if (['enable','disable'].includes(action)) url = target + '/' + action;
      else return 'rejected';
      const res = await send(url, {...options,method,headers,body});
      if ([409,412].includes(res.status)) return 'conflict';
      if ([401,403,422].includes(res.status)) return 'rejected';
      if (res.status !== 200) return 'unknown';
      return (await res.json()).success === true ? 'saved' : 'unknown';
    }
  };
}
