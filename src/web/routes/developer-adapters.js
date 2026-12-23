const { json, readJson } = require('../http-io');
const { NOT_HANDLED } = require('../route-result');
const { listMemoryIds } = require('../../config');
const { runStmem, runStmemBatch } = require('../cli-client');
const runtime = require('../../services/developer-adapter-runtime');
async function handleDeveloperAdapters(req,res,url) {
  const gateway = url.pathname.match(/^\/api\/memories\/([^/]+)\/gateway\/(status|preview|apply|pack)$/u);
  const adapter = url.pathname.match(/^\/api\/developer-adapters\/(openai-memory-gateway)\/commands\/(status|preview|settings|retry|create|toggle|rotate)$/u);
  if (!gateway && !adapter) return NOT_HANDLED;
  res.setHeader('Cache-Control', 'no-store');
  const action = (gateway || adapter)[2];
  if (req.method !== (action === 'status' ? 'GET' : 'POST')) return json(res,405,{error:'请求方式不支持'});
  const memoryId = gateway ? decodeURIComponent(gateway[1]) : url.searchParams.get('memory');
  if (!memoryId || !listMemoryIds().includes(memoryId)) return json(res,404,{error:'请选择已配置的记忆体'});
  const args = gateway ? ['gateway',action === 'apply' ? 'settings' : action] : ['adapter',adapter[1],action];
  args.push('--memory',memoryId);
  if (!['status','preview','pack'].includes(action)) args.push('--apply');
  const result = action === 'status' ? JSON.parse(runStmem(args)) : runStmemBatch(args,await readJson(req));
  if (adapter && action === 'status') result.coreOrigin = `http://127.0.0.1:${req.socket.localPort}`;
  return json(res,200,{...result,memoryId});
}
async function handleAdapterGateway(req,res,url) {
  const match=url.pathname.match(/^\/adapter-gateway\/(openai-memory-gateway)\//u);
  if(!match)return false;
  try {
    const loaded=runtime.load(match[1]);
    if(!loaded.manifest.entry?.gateway)throw new Error('Gateway not registered');
    const handler=require(runtime.inside(loaded.dir,loaded.manifest.entry.gateway));
    await handler.handle(req,res,url,{id:match[1],runtime});
  } catch { if(!res.headersSent)json(res,503,{error:{message:'网关暂不可用'}});else res.end(); }
  return true;
}
module.exports={handleDeveloperAdapters,handleAdapterGateway};
