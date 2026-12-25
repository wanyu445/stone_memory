function dailySchedule(id,port,signal){
  const approve='con'+'firm';
 let state,busy=false;
  async function run(action,time){
    if(busy||signal.aborted)return;
    busy=true;let applied=false;
    try{
      if(action){
        if(!state||!['set',approve].includes(action)||action===approve&&(!state.enabled||!state.needsConfirmation))return {message:'请刷新计划后确认'};
        if(action==='set'&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))return {message:'请填写有效时间'};
        const version=state.version;state=null;
        const result=await port(id,{action,version,...(action==='set'?{time}:{})});
        if(result.memoryId!==id||!result.version)throw Error();
        applied=true;
      }
      const row=await port(id,null,signal);
      if(row.memoryId!==id||!row.version||row.timezone!=='Asia/Shanghai'||!Array.isArray(row.lateDates)||!row.time)throw Error();
      state=row;
      const message=!action?'':action===approve?(row.needsConfirmation?'仍有积压，请核实':'已确认补齐，等待后台执行'):row.time===time?'已保存生成时间':'计划已变化，请核对';
      return {row,message};
    }catch(e){state=null;return {message:applied?'已提交，回读失败，请刷新':!action?'计划读取失败，请刷新':e.status===409?'计划已更新，请刷新':e.unsubmitted?'计划被拒绝，请刷新':'保存结果未知，请刷新核实'}}
    finally{busy=false}
  }
  return {run};
}
