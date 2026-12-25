// 同一会话只发起一次解锁。迟到的拒绝响应不再要求用户重复登录。
function createSessionWorkflow({port, askToken}) {
  let generation = 0, pending;
  async function unlock() {
    const status = await port.status();
    if (status.bootstrapPending) throw Error('请先在主机领取初始访问令牌');
    if (!status.enabled) throw Error('服务尚未配置访问令牌');
    let message = '';
    for (;;) {
      const token = await askToken(message);
      if (!token) throw Error('已取消登录');
      try {
        await port.unlock(token);
        generation++;
        return;
      } catch (error) {
        if (error.status !== 401) throw error;
        message = '访问令牌无效，请重新输入';
      }
    }
  }
  async function run(operation, {write = false, signal} = {}) {
    signal?.throwIfAborted();
    const started = generation;
    try { return await operation(); } catch (error) {
      if (error.status !== 401) throw error;
      signal?.throwIfAborted();
      if (generation === started) {
        pending ??= unlock().finally(() => { pending = null; });
        await pending;
      }
      if (write) throw Error('登录已恢复，原操作未提交，请核对后重新操作');
      signal?.throwIfAborted();
      return operation();
    }
  }
  return {run};
}
