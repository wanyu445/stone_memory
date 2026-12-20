"use strict";
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

// 只传递明确的动作；密钥、模型名和地址都不进入 argv 或 URL。
module.exports = async function profiles(req, res, action, {json, readJson, runStmemAsync}) {
  const reject = (status, code) => json(res, status, {code});
  const read = !action && req.method === 'GET';
  if (!read && (req.method !== 'POST' || !['models','test','set','delete','assign'].includes(action))) return reject(405,'METHOD');
  let dir;
  try {
    const args = ['api-profile', read ? 'list' : action];
    if (!read) {
      const input = await readJson(req);
      if (!input || typeof input !== 'object' || Array.isArray(input) || JSON.stringify(input).length > 128*1024) return reject(422,'INPUT');
      if (['set','assign','delete'].includes(action)) {
        if (!Object.hasOwn(input,'revision') && !(action === 'assign' && input.id === null)) return reject(422,'REVISION');
        if (action === 'set' && !Array.isArray(input.models)) return reject(422,'INPUT');
        args.push('--apply');
      }
      dir = fs.mkdtempSync(path.join(os.tmpdir(),'stmem-profile-'));
      const file = path.join(dir,'request.json');
      fs.writeFileSync(file, JSON.stringify(input), {mode:0o600,flag:'wx'});
      args.push('--batch-file',file);
    }
    const result = JSON.parse(await runStmemAsync(args,{maxOutput:4*1024*1024}));
    return json(res,200,result);
  } catch (cause) {
    const code = /^error: (PROBE_[A-Z]+)$/.exec(cause.message)?.[1];
    if (code) return reject(422,code);
    if (/^error: .*?(版本|已变化|冲突|重新读取|引用|正在使用)/.test(cause.message)) return reject(409,'CONFLICT');
    if (/^error: /.test(cause.message)) return reject(422,'INPUT');
    return reject(502,'UNKNOWN');
  } finally {
    if (dir) fs.rmSync(dir,{recursive:true,force:true});
  }
};
