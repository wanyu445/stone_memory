'use strict';
const fs=require('node:fs');
const {readSchedule,changeSchedule,tickSchedule}=require('../src/services/mining-schedule');
async function main(){
  const [action,...args]=process.argv.slice(3);
  const value=key=>args.includes(key)?args[args.indexOf(key)+1]:undefined;
  const id=value('--memory'),apply=args.includes('--apply');
  if(!id||id.startsWith('--')||(apply&&args.includes('--validate')))throw Error('INVALID_INPUT');
  if(action==='show'||(action==='tick'&&!apply))return readSchedule(id);
  if(action==='tick'&&apply)return tickSchedule(id);
  if(action!=='change')throw Error('INVALID_ACTION');
  const input=JSON.parse(fs.readFileSync(value('--batch-file'),'utf8'));
  return changeSchedule(id,input,apply);
}
main().then(result=>console.log(JSON.stringify(result))).catch(()=>{
  console.error('无法执行计划，请使用 stmem schedule show --memory <id> 检查状态');process.exitCode=1;
});
