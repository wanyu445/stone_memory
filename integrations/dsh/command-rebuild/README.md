# Stone Memory DSH 接入插件

这个插件同时提供两件事：

- 注册无参数 `/rebuild`，把当前 DSH session 和取消信号交给 Stone 的 DSH 重建后端。
- 订阅 DSH `session/event`，在每轮结束等边界通过官方 `sessionQuery.readSession()` 重读可信逻辑快照，并调用统一的 `stmem sync` 增量归档。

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

DSH Desktop 需要先启动一次以初始化 `desktop` profile，然后完全退出桌面应用，再使用桌面安装包自带的 `dsh` 安装本地插件：

```bash
dsh plugin --profile desktop add /home/eurus/stone_memory/integrations/dsh/command-rebuild
```

若 Desktop 启动时找不到 `stmem`，在 profile 的 `stone-memory-mcp` 条目中把 `command` 覆盖成 `stmem` 的绝对路径。MCP 工具会显示为 `mcp__stmem__stmem_memory_*`。宿主插件会把当前 DSH session ID 写入每个 Agent 的动态 system context；调用带 `thread` 的 Stone 工具时必须原样传入该 ID，首次绑定还要传 `provider: "dsh"`。DSH 上下文重建仍走 `/rebuild`，不走 MCP rebuild 工具。

重新打开 Desktop 后插件才会进入 Loader composition。也可以直接在桌面侧边栏的 **Plugins** 页面管理已安装 bundle。`desktop` 是 Electron 所有的受管 profile：普通 `dsh --profile desktop` 启动和 `--dump-config` 会被拒绝，但桌面包自带的 CLI 专门开放了上述 `dsh plugin --profile desktop add/list/remove` 操作。

如果桌面进程的 `PATH` 找不到 `stmem`，在 `stone-memory` 条目中配置绝对 `stmemBin`。本机通常是 `/home/eurus/.local/bin/stmem`。

## `/rebuild` 当前状态

`/rebuild` 会在 DSH Agent 的 maintenance 锁内，先用同一条 `stmem sync` 通路把当前 session 补齐到 archive/full，再读取 Stone 默认窗口和工具配对配置。计划无阻断且预算未超限时，通过官方 `Session.append(..., { surfaceOp: { op: "replace" } })` 写入 Stone checkpoint，并 flush 当前 session。

明确早于当前 DSH session 创建日的 retain 锚点属于来源 Binding：原始角色消息继续保存在 Stone archive / 原 Claude Binding，DSH checkpoint 注入对应摘要，不会谎称原消息已经复制进 DSH。无法证明早于当前 DSH session 的 retain 锚点仍然阻断，防止误删 DSH 本地原文。重复执行会替换现有 Stone checkpoint；被替换事件仍保留在 DSH append-only 日志中。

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

已安装桌面包 API 烟测（使用临时 Context，不读取用户 profile）：

```bash
ELECTRON_RUN_AS_NODE=1 '/opt/DeepSeek Harness/deepseek-harness' \
  integrations/dsh/command-rebuild/smoke.cjs \
  '/opt/DeepSeek Harness/resources/app.asar/dsh/node_modules'
```

`persistence-smoke.cjs` 和 `export-session.js` 仅保留为底层 SessionPersistence 兼容性诊断，不是实时归档入口。真实桌面 profile 的插件安装、重启后自动加载，以及聊天产生新事件后的 archive/full 落盘仍需单独做运行验收。
