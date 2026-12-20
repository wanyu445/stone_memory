#!/usr/bin/env node
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { getMemoryRuntimeConfig, getMemoryContext } = require("../src/config");
const { resolveMiningPrompts, promptOverridePath, renderPrompt, templateSnapshot } = require("../src/services/prompt-resolver");

const { acquireProcessLock } = require('../src/lib/process-lock');
const { assertNoSymlinkInPath } = require('../src/security/local-data-permissions');
const { randomUUID } = require('node:crypto');

function execute(args,action,value,threadId,memoryDir) {
  if (path.join(getMemoryContext(threadId).root,'memory')!==memoryDir) throw Error('记忆体已变化');
  const entry = getMemoryRuntimeConfig(threadId);
  const resolved = resolveMiningPrompts(entry, { memoryDir });

  if (action === "show") {
    const defaults = resolveMiningPrompts(entry, { defaultsOnly: true });
    const task = value("--task");
    if (task) {
      if (!Object.hasOwn(resolved.tasks, task)) throw new Error(`未知挖掘任务：${task}`);
      return { scenario: resolved.scenario, ...resolved.tasks[task] };
    }
    return { scenario: resolved.scenario, summaryPrompt: resolved.tasks.feelings.template,
      featurePrompt: resolved.tasks.features.template, defaultSummary: defaults.tasks.feelings.template,
      defaultFeature: defaults.tasks.features.template, timeline: entry.relationshipTimeline || [],
      sources: { feelings: resolved.tasks.feelings.source, features: resolved.tasks.features.source }, hash: resolved.hash };
  }
  if (action !== "set") throw new Error("用法：stmem prompt show|set --thread <id> [--task feelings|features --file <path>] [--validate|--apply]");
  if (args.includes("--validate") && args.includes("--apply")) throw new Error("--validate 与 --apply 不能同时使用");
  const batch = value("--batch-file");
  let input = batch ? JSON.parse(fs.readFileSync(batch, "utf8"))
    : { [value("--task")]: fs.readFileSync(value("--file"), "utf8") };
  const conditional=args.includes('--conditional'), task=value('--task');
  const reset=conditional && input?.action==='reset';
  const invalid=error=>({valid:false,applied:false,status:422,error});
  if(conditional){
    if(!Object.hasOwn(resolved.tasks,task)||!['set','reset'].includes(input?.action))return invalid('提示词任务或操作无效');
    const current=templateSnapshot(threadId,task,entry,memoryDir);
    if(current.version!==input.version)return {valid:false,applied:false,status:412,error:'提示词版本已变化，请重新读取'};
    if(!reset){
      try{renderPrompt(input.text,entry)}catch(err){return invalid(err.message)}
    }
    input={[task]:reset?current.fallbackText:input.text};
  }
  if (!input || Array.isArray(input) || typeof input !== "object" || !Object.keys(input).length) throw new Error("提示词更新不能为空");
  const writes = Object.entries(input).map(([task, template]) => {
    const file = promptOverridePath(memoryDir, resolved.scenario, task);
    assertNoSymlinkInPath(file);
    renderPrompt(template, entry);
    return { file, template };
  });
  if (args.includes("--apply")) {
    for (const { file, template } of writes) {
      if(reset){fs.rmSync(file,{force:true});continue}
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      const temporary = `${file}.${randomUUID()}.tmp`;
      fs.writeFileSync(temporary, template, { mode: 0o600, flag:'wx' });
      try{fs.renameSync(temporary, file)}finally{fs.rmSync(temporary,{force:true})}
    }
  }
  if(conditional)return {memoryId:threadId,task,valid:true,applied:args.includes('--apply')};
  return { valid: true, applied: args.includes("--apply"), scenario: resolved.scenario, scope: "memory", tasks: Object.keys(input) };
}
function main(){
  const args=process.argv.slice(3),action=args[0]||'show';
  const value=flag=>{
    const i=args.indexOf(flag);
    if(i<0)return undefined;
    if(i!==args.lastIndexOf(flag)||!args[i+1]||args[i+1].startsWith('--'))throw Error('参数无效');
    return args[i+1];
  };
  const memory=value('--memory'),legacy=value('--thread'),id=memory||legacy;
  if(!id||(memory&&legacy&&memory!==legacy))throw Error('需要唯一有效的 --memory 或 --thread');
  const dir=path.join(getMemoryContext(id).root,'memory');
  const run=()=>execute(args,action,value,id,dir);
  if(action!=='set'||!args.includes('--apply'))return run();
  const lock=path.join(dir,'.prompt.lock');assertNoSymlinkInPath(lock);
  const lease=acquireProcessLock(lock,{marker:'stmem'});
  if(!lease.acquired){
    if(args.includes('--conditional'))return {status:409,valid:false,applied:false,error:'提示词正在被修改'};
    throw Error('提示词正在被修改');
  }
  try{return run()}finally{lease.release()}
}
try { console.log(JSON.stringify(main(), null, 2)); }
catch (error) { console.error(error.message); process.exitCode = 1; }
