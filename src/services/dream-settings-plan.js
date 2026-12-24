'use strict';
const {createHash,randomUUID}=require('node:crypto');
const {DREAM_TYPE_ORDER,MULTIPLIER_STEPS,isNsfwDreamType,planDreamDistribution}=require('./dream-policy');

// 指纹含一次牵引的令牌：即使方向相同，重新指定/已消费也要拒绝旧草稿。
function revision(prefs){return createHash('sha256').update(JSON.stringify(prefs)).digest('hex')}
function fail(code){throw Object.assign(Error(code),{code})}
function plan(current,input){
  if(!input||Object.keys(input).some(k=>!['revision','nsfwEnabled','multipliers','excludedTypes','oneShot'].includes(k)))fail('DREAM_POLICY_INVALID');
  if(input.revision!==revision(current))fail('DREAM_POLICY_CHANGED');
  const {multipliers,excludedTypes,nsfwEnabled,oneShot}=input;
  if(typeof nsfwEnabled!=='boolean'||!Array.isArray(excludedTypes)||!excludedTypes.every(t=>DREAM_TYPE_ORDER.includes(t))||
    !multipliers||Object.keys(multipliers).length!==DREAM_TYPE_ORDER.length||!DREAM_TYPE_ORDER.every(t=>MULTIPLIER_STEPS.includes(multipliers[t]))||
    !(oneShot===null||DREAM_TYPE_ORDER.includes(oneShot)))fail('DREAM_POLICY_INVALID');
  if(!nsfwEnabled&&isNsfwDreamType(oneShot))fail('DREAM_NSFW_DISABLED');
  const distribution=planDreamDistribution({multipliers,excludedTypes,nsfwEnabled});
  return {distribution,conflict:oneShot&&excludedTypes.includes(oneShot)?'PIN_OVERRIDES_GUARD':null};
}
function change(preferences,memoryId,input,apply){
  function perform(){
    const current=preferences.read(memoryId),{distribution,conflict}=plan(current,input);
    if(apply){
      const {nsfwEnabled,multipliers,excludedTypes,oneShot:type}=input;
      const oneShot=type===null?null:current.oneShot?.dreamType===type?current.oneShot:{dreamType:type,token:randomUUID(),requestedAt:new Date().toISOString()};
      preferences.write(memoryId,{nsfwEnabled,multipliers,excludedTypes,oneShot});
    }
    return {memoryId,threadId:memoryId,applied:apply,distribution,conflict};
  }
  return apply?preferences.withLock(memoryId,perform):perform();
}
module.exports={revision,plan,change};
