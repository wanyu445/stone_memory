'use strict';
function run(ctx,{action,payload,apply}){
 if(action==='export')return require('./export-converter').convert(ctx.runCore(['gateway','export','--memory',ctx.memoryId]));
 const batch=require('./import-converter').convert(payload);
 if(!apply)return {dryRun:true,...batch};
 return {...ctx.runCore(['gateway','sync','--memory',ctx.memoryId,'--apply'],batch),excluded:batch.excluded};
}
module.exports={run};
