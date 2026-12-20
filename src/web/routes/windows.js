'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// 不接受 CLI 参数、来源文件或目录；命令始终以路由中的库为准。
module.exports = async function windows(req,res,memoryId,phase,{json,readJson,runStmemAsync}) {
  const reject = (status,code) => json(res,status,{code});
  if (req.method !== (phase ? 'POST' : 'GET')) return reject(405,'WINDOW_INPUT');
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9_.:-]*$/.test(memoryId)) return reject(422,'WINDOW_INPUT');
  let dir;
  try {
    const args = ['binding','windows','--memory',memoryId];
    if (phase) {
      const input = await readJson(req);
      if (!input || !['primary','enable','disable','remove','rebuild','import','revert'].includes(input.action)
        || Object.keys(input).some(k=>!['action','bindingId','batchId','token'].includes(k))
        || !input.bindingId || Object.values(input).some(v=>typeof v!=='string'||v.length>2048)
        || (input.action==='revert')!==!!input.batchId || (phase==='apply')!==!!input.token) return reject(422,'WINDOW_INPUT');
      dir = fs.mkdtempSync(path.join(os.tmpdir(),'stmem-window-'));
      const file = path.join(dir,'request.json');
      fs.writeFileSync(file,JSON.stringify(input),{flag:'wx',mode:0o600});
      args.push('--batch-file',file);
      if (phase==='apply') args.push('--apply');
    }
    const output = JSON.parse(await runStmemAsync(args,{maxOutput:4*1024*1024}));
    if (output.memoryId !== memoryId) throw Error();
    return json(res,200,output);
  } catch (error) {
    const code = /^(?:error: )?(WINDOW_[A-Z_]+)$/.exec(error.message)?.[1];
    if (!code || code==='WINDOW_FAILED') return reject(502,'WINDOW_FAILED');
    return reject(code==='WINDOW_STALE'?409:422,code);
  } finally {
    if (dir) fs.rmSync(dir,{recursive:true,force:true});
  }
};
