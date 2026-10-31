# DSH /rebuild 命令插件

当前仅完成注册层，基于已安装 DSH `0.2.1-rc.4` 的 commands API。
尚未安装到真实桌面 profile，尚未实现重建后端，不代表可实际重建。

插件在 DSH commands 服务中注册无参数 `/rebuild`。它将当前 agent、取消信号、命令身份以及明确的 runtime=dsh 传给 Stone 自有的 `stoneRebuild.rebuildDefault` 服务。该服务不是 DSH 原生 API。

当前服务已经能按当前 session ID 解析 DSH Binding，通过 DSH SessionPersistence API 导出逻辑事件，并调用正式 `stmem binding import --apply` 完成幂等归档。Surface Replace/CompactionEngine 写回仍未实现，因此命令会明确返回错误并说明本次没有重建模型上下文。

真实包烟测（只使用临时 Context/临时持久化根，不读取用户 profile）：

```bash
ELECTRON_RUN_AS_NODE=1 '/opt/DeepSeek Harness/deepseek-harness' smoke.cjs '/opt/DeepSeek Harness/resources/app.asar/dsh/node_modules'
ELECTRON_RUN_AS_NODE=1 '/opt/DeepSeek Harness/deepseek-harness' persistence-smoke.cjs '/opt/DeepSeek Harness/resources/app.asar/dsh/node_modules'
```

后续后端需从当前 agent.session 解析真实 session 身份，查找对应 Binding，通过正式 stmem 路径读取默认配置、生成计划、校验并提交。禁止退回 ctx.compaction.compactNow，因为那可能调用 basic 默认策略。

缺少后端返回明确错误。卸载时先撤销命令，再等待已开始调用结束，沿用 DSH command-compact 的生命周期形式。

开发验证：仓库根目录运行 `node --test test/dsh-command-rebuild.test.js`。测试验证注册及转交协议；真实桌面加载、命令列表可见和关闭重开属于待完成验收。

## 已完成的接入基础

`export-session.js` 经 `sessions.flush` 后调用 `sessionPersistence.open(id, 'read')`、`handle.read()`，最后关闭 handle，获取当前逻辑日志；压缩与格式升级继续由宿主负责。Stone 的正式 import reader 现可识别 v4 逻辑导出，过滤内部事件与 checkpoint，并保留压缩前真实对话。严格检查连续 seq，损坏行拒绝整个导入。

隔离数据下，正式 CLI 的 preview、apply、重复 apply 已通过，SQLite 不重复入库，full 保存原始事件。此阶段尚无 Binding 自动同步、稳定事件 ID 冲突检测或会话重建写回。

本机实际命令注册验证（使用桌面包的真实服务，独立 Context，无用户 profile）：

```bash
ELECTRON_RUN_AS_NODE=1 '/opt/DeepSeek Harness/deepseek-harness' \
  integrations/dsh/command-rebuild/smoke.cjs \
  '/opt/DeepSeek Harness/resources/app.asar/dsh/node_modules'
```

输出 `DSH_REAL_COMMAND_REGISTRY_OK`：注册、发现、处理和卸载成功。此检查不代表桌面聊天框或持久化重建已经验收。
