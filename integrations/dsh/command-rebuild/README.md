# Stone Memory DSH 接入插件

当前本地插件包声明并验证兼容 DSH `0.2.2-rc.5`、Node `>=24.9.0`（Cordis `4.1.x`）。`engines.dsh` 会让 DSH 在导入插件代码前完成版本检查；升级 DSH 后，先用实际运行时运行 `smoke.cjs`，再启动 Web/Desktop profile 检查插件激活。不要用 `dsh plugin allow-version` 绕过不匹配的版本约束。

本机存在两个独立入口：日常使用的 `/home/eurus/.local/bin/dsh-rc5` 是 rc.5，并由 Node 24.21 驱动；系统 `/usr/bin/dsh` 来自旧的 Desktop rc.1。当前插件版本面向前者。Desktop 升级到 rc.5 之前，不要把这个版本安装到 `desktop` profile；加载器会按设计拒绝 rc.1。

这个插件同时提供三件事：

- 注册无参数 `/rebuild`，把当前 DSH session 和取消信号交给 Stone 的 DSH 重建后端。
- 订阅 DSH `session/event`，在每轮结束等边界通过官方 `sessionQuery.readSession()` 重读可信逻辑快照，并调用统一的 `stmem sync` 增量归档。
- 注册宿主工具 `stone_memory_deep_search`：由当前 DSH Host 通过官方 `spawn` provider 创建进程内子 Agent，继承当前账户认证与 Stone MCP，完成最多五轮只读检索后把第一人称叙事直接作为工具结果返回。

DSH 深搜不会调用 `src/services/subagent-runner.js`，也不会启动第二个 `dsh headless` 进程。Claude/Codex 继续使用原来的外部 Subagent 执行器；DSH system prompt 会把多轮深搜路由到宿主工具，MCP 的 `stmem_memory_deep_search` 仅为 Claude/Codex 保留。

## 实时归档边界

实现采用 `dsh-honcho` 的可靠性模型：事件只负责叫醒同步，实际写入前始终重读官方完整快照；Stone 自己保存已提交的 `seq` 游标。若已提交前缀发生变化，则执行一次全量幂等对账，不会静默跳过内容。

`dsh-whale-report` 的 baseline、事件缓冲和 seq 去重方案用于确认 DSH 实时事件的语义；当前 Stone 首版没有照搬它的常驻内存索引，先选择更简单、可恢复的完整快照方案。

数据分层是明确的：

- `memory/archive/full`：保存每个原始 DSH 逻辑事件，包括工具、turn、compaction 等事件。
- 规范化 `archive`/SQLite `messages`：只保存真实用户和助手的文本对话。
- 插件注入的 `user/message`、compact checkpoint、Stone 注入块、surface replacement 以及纯工具事件不会进入规范化 archive。

游标只会在 SQLite archive 和 `full` 都成功写完之后推进。同步失败时 session 保持 dirty，在下一事件、轮次结束、显式 flush 或插件卸载时重试。

首个 DSH Binding 和 Claude/Codex 一样会启用 Stone archive/miner 自动化。DSH 不由文件 watcher 解压或扫描；通用 watcher 只保留自动挖掘等记忆体级工作，实时来源由宿主插件负责。

参考项目：

- `https://github.com/plastic-labs/dsh-honcho`，调研版本 `22c6df79c2d95ced6a92f4a4b5c4ed6d2052eca5`
- `https://github.com/SenmuuuuW/dsh-whale-report`，调研版本 `a20003e6ddbd4352846bfbf6ad105127bfcc2ec4`

两者均为 MIT License。本实现复用的是架构思路，没有把对方的上传或统计业务带进 Stone。

## 安装到 DSH profile

包内的 `cordis.patch.yml` 会同时挂载宿主插件和 DSH 官方 `@deepseek-ai/dsh-mcp-client`，后者通过 `stmem mcp serve` 启动 Stone MCP。Stone 的 Binding、watcher 和重建策略仍由 Stone 配置管理。

DSH Web 设置页的 **Stone Memory** 区域管理 Core MCP 工具的全局允许列表。默认仅开放绑定、状态、普通搜索、关键词搜索和原文回溯；勾选变更经 `stmem dsh tools --apply` 保存到 DSH profile 的 `stone-tools.json`，MCP 会通知 DSH 刷新工具列表。可用 `stmem dsh tools` 查看当前列表。笔记和做梦工具不在这个全局列表中，仍按当前会话绑定的记忆体及 Stone Web 的模块 MCP 开关决定是否注册。

DSH Desktop 升级到 rc.5 后，需要先启动一次以初始化 `desktop` profile，然后完全退出桌面应用，再使用桌面安装包自带的 `dsh` 安装本地插件：

```bash
dsh plugin --profile desktop add /home/eurus/stone_memory/integrations/dsh/command-rebuild
```

若 Desktop 启动时找不到 `stmem`，在 profile 的 `stone-memory-mcp` 条目中把 `command` 覆盖成 `stmem` 的绝对路径。MCP 工具会显示为 `mcp__stmem__stmem_memory_*`。宿主插件会把当前 DSH session ID 写入每个 Agent 的动态 system context；调用带 `thread` 的 Stone 工具时必须原样传入该 ID，首次绑定还要传 `provider: "dsh"`。DSH 上下文重建仍走 `/rebuild`，不走 MCP rebuild 工具。

重新打开 Desktop 后插件才会进入 Loader composition。也可以直接在桌面侧边栏的 **Plugins** 页面管理已安装 bundle。`desktop` 是 Electron 所有的受管 profile：普通 `dsh --profile desktop` 启动和 `--dump-config` 会被拒绝，但桌面包自带的 CLI 专门开放了上述 `dsh plugin --profile desktop add/list/remove` 操作。

如果桌面进程的 `PATH` 找不到 `stmem`，在 `stone-memory` 条目中配置绝对 `stmemBin`。本机通常是 `/home/eurus/.local/bin/stmem`。

## `/rebuild` 当前状态

`/rebuild` 会在 DSH Agent 的 maintenance 锁内，先用同一条 `stmem sync` 通路把当前 session 补齐到 archive/full，再读取 Stone 默认窗口和工具配对配置。计划无阻断且预算未超限时，已有可裁剪区间或旧 Stone checkpoint 使用官方 `Session.append(..., { surfaceOp: { op: "replace" } })` 写回；空会话或同日原文全部保留时，通过正式 `stmem dsh context set` 保存当前会话的首次注入内容，并由 DSH `systemPrompt.context` 在下一轮提供给模型。

Surface 写回严格采用 replace-only：重复重建会把既有 Stone checkpoint 一并纳入替换范围。没有旧区间且没有 checkpoint 时，只原子覆盖该会话的 Stone 动态上下文文件，不追加 Surface 节点；需要替换但找不到安全连续范围时仍拒绝写入。可见 checkpoint 会抑制动态上下文，替换成功后清理旧文件，避免两条注入通道重复。

retainOriginal 与 Claude/Codex 使用同一套计划：锚点 feeling 不进入摘要块，改从 Stone archive 按锚点窗口恢复原始 user/assistant 文本、角色和时间戳。DSH 的单节点 Surface Replace 会把这些原始消息编码在 checkpoint 的 `stone_memory_retained_originals` 区段中；找不到原文时阻断重建，不降级成锚点摘要。重复执行会替换现有 Stone checkpoint；被替换事件仍保留在 DSH append-only 日志中。

活跃日之前的原始 DSH 对话由 Stone rebuild 内容替换；活跃窗口的普通对话保留。Surface Replace 成功后，`/rebuild` 调用 DSH 官方 `toolResultPruner.pruneSession()`，将活跃窗口中超过 500 个 Unicode 字符的工具结果缩成 300 字符头部、官方省略标记和 150 字符尾部。调用与结果的配对及其他结果字段由官方服务保留；完整原始结果仍在 append-only SessionLog 中。此处只挂载 pruner 服务供 `/rebuild` 调用，不从 `/rebuild` 启动 compaction 或 `/compact`。如琢预设的 compaction 组隔离该服务，避免自动 compaction 复用此设置。

`keepToolPairs` 仍不控制活跃窗口工具调用组的数量；本策略按单条工具结果的字符阈值裁短结果，不删除工具调用组。

## 验证

仓库内回归：

```bash
node --test --test-concurrency=1 \
  test/dsh-session-log.test.js \
  test/dsh-realtime-sync.test.js \
  test/dsh-archive-capture.test.js \
  test/dsh-command-rebuild.test.js \
  test/dsh-binding.test.js \
  test/watcher-bindings.test.js
```

本机 rc.5 CLI API 烟测（使用临时 Context，不读取用户 profile）：

```bash
NODE24=/home/eurus/.local/share/node-v24.21.0/bin/node
DSH_RC5_ROOT=/home/eurus/.dsh/cli-0.2.2-rc.5/node_modules

"$NODE24" integrations/dsh/command-rebuild/smoke.cjs "$DSH_RC5_ROOT"
"$NODE24" integrations/dsh/command-rebuild/persistence-smoke.cjs "$DSH_RC5_ROOT"
/home/eurus/.local/bin/dsh-rc5 --profile web --dump-config
/home/eurus/.local/bin/dsh-rc5 web --help
```

`persistence-smoke.cjs` 和 `export-session.js` 仅保留为底层 SessionPersistence 兼容性诊断，不是实时归档入口。`web --help` 是短生命周期装载检查，不应再在退出时报告 `sessions` 处于 inactive context。真实 profile 中聊天产生新事件后的 archive/full 落盘仍需单独做运行验收。
