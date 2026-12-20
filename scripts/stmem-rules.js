#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const {listMemoryIds} = require('../src/config');
const {snapshot,changeRule} = require('../src/services/rule-store');
const args=process.argv.slice(3);
function value(key){
  const index=args.indexOf(key);
  if(index<0)return undefined;
  if(index!==args.lastIndexOf(key)||!args[index+1]||args[index+1].startsWith('--'))throw Error(`参数无效：${key}`);
  return args[index+1];
}
const action=args[0]||'list',legacy=value('--thread'),memory=value('--memory');
if(legacy&&memory&&legacy!==memory)throw Error('--memory 与兼容参数 --thread 不能指向不同记忆体');
const configured=listMemoryIds();
if(!memory&&!legacy&&action!=='list')throw Error('规则写操作必须显式指定 --memory <id>');
if(!memory&&!legacy&&configured.length>1)throw Error('存在多个记忆体，请显式指定 --memory <id>');
const id=memory||legacy||(configured.length===1?configured[0]:null);
if(!id||!configured.includes(id))throw Error('请指定有效的记忆体 --memory');
if(action==='list'){
  const {rows,etag}=snapshot(id);
  console.log(JSON.stringify(args.includes('--versioned')?{rows,etag}:rows));
}else{
  const batch=value('--batch-file'),validate=args.includes('--validate');
  if(validate&&args.includes('--apply'))throw Error('请选择校验或应用');
  let input;
  if(batch){
    input=JSON.parse(fs.readFileSync(batch,'utf8'));
    if(typeof input?.expected!=='string')throw Error('缺少规则集合版本');
  }else{
    const source=value('--source');
    if(['import','update'].includes(action)&&!source)throw Error('请指定 --source');
    input={name:value('--name')||(source&&path.basename(source)),content:source&&fs.readFileSync(source,'utf8'),expected:value('--if-match')};
  }
  const result=changeRule(id,{...input,action},batch?args.includes('--apply'):!validate);
  if(!batch&&result.error)throw Error(result.error);
  console.log(JSON.stringify(result));
}
