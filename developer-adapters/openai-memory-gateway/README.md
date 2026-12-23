# 通用记忆网关适配器

随 Core 一同提供，无需安装独立适配器、模型插件或另起服务。基于 stmem_core #217（0489595ef3b28cc3a4c486c1c96d7000004cca2c），不改变客户端的对话窗口。

## 两种入口

- **聊天端管理模型（host）**：自建聊天端继续选择、调用模型；通过 `memory/prepare` 获取记忆，在收到完整回复后提交 `memory/complete`。失败提交 `memory/fail`。本模式不依赖模型插件。
- **网关管理模型（proxy）**：提供 OpenAI 兼容的 `/v1/models`、`/v1/chat/completions`。客户端模型使用 `sm-claude`，实际供应商和模型使用当前记忆体的可选 `gateway-chat-models` 插件。未配置模型时明确失败，不使用另一条线路兜底。

两者共用 Core 的记忆选择、规则与锚点保护、正式对话导入、回执和失败恢复。每轮成功后只录入新的用户消息与完整助手回复；客户端传入的旧上下文和系统提示词不被再次录入。挖掘默认手动，不启动 watcher，不自动调用付费挖掘。

## 打开和预览

`stmem gateway preview --memory <id>` 生成实际网关注入块，`stmem gateway pack --memory <id>` 用同一筛选器生成仅含启用规则和可注入摘要的记忆包，不查询原文、也不输出原文锚点对话。两者都支持 `--batch-file` 传入 `{"settings":{"summaryLimit":0,"minImportance":0,"characterBudget":0}}`（0 不限制）。只有 preview 的 planHash 能与同一 settings 一起交给 `stmem gateway settings --memory <id> --batch-file <file> --apply`；pack 仅供预览和前端 Markdown 导出。

1. 打开 `/developer-adapters/openai-memory-gateway/?memoryId=<当前记忆体ID>`。
2. 创建入口，保存这次显示的 API Key。密钥只在创建或轮换时返回，服务器只保存 SHA-256 摘要。地址和密钥固定绑定该记忆体，不接受客户端指定另一份记忆体。
3. proxy 模式在“网关模型设置”中配置供应商和默认模型，将管理页给出的 Base URL、API Key 填入客户端。

公开部署需要现有反向代理将 `/adapter-gateway/` 交给 SM Web，并保留 Authorization 请求头。管理 API 仍受 SM Web 自身认证与同源检查保护；不能将整个管理 API 公开绕过认证。生产服务变更前备份并安排重启，本适配器不会替用户自动改反向代理。

## 客户端请求身份

所有聊天/宿主记忆请求必须携带 `X-Conversation-Id`，值为该窗口固定且独立的英文标识，支持 `A-Za-z0-9._:-`，最长 80 字符。不同窗口不能共用一个标识；它不是人物名称，也不是用于选择记忆体的字段。

支持 `X-Request-Id`：同一轮重试沿用同一值，下一轮或主动重新生成使用新值。提供它才能严格区分“网络重试”和“再次发送完全相同的问题”。

没有请求 ID 的普通 App 默认将同一窗口、完全相同上下文在 60 秒内视为重试；完成后超过该窗口会生成新回复。可通过 create CLI 的 `replayWindowSeconds` 设置 0–600 秒，0 表示不复用已完成的无 ID 请求。这个退化策略无法区分 60 秒内的两次有意相同输入，不宣称与原生消息 ID 等价。已收到回复但未完成录入的请求不会因超时丢弃；结果未知的上游调用不会自动再次付费调用。

## 正式协议与命令

管理页、公共网关和同步命令都复用正式 CLI：

```text
stmem adapter openai-memory-gateway status --memory <id>
stmem adapter openai-memory-gateway create --memory <id> --batch-file <config.json> --apply
stmem adapter openai-memory-gateway preview --memory <id> --batch-file <selection.json>
stmem adapter openai-memory-gateway settings --memory <id> --batch-file <confirmed-preview.json> --apply
stmem adapter openai-memory-gateway sync --memory <id> --batch-file <ingress.json>
stmem adapter openai-memory-gateway sync --memory <id> --batch-file <ingress.json> --apply
stmem adapter openai-memory-gateway export --memory <id>
stmem adapter openai-memory-gateway retry --memory <id> --apply
stmem adapter openai-memory-gateway cleanup --memory <id> --apply
```

create 输入：`label`、`mode`（host/proxy）、`expectedRevision`、可选 `replayWindowSeconds`。toggle 输入：`endpointId`、`enabled`、`expectedRevision`。rotate 输入：`endpointId`、`expectedRevision`。所有设置写入检查版本，记忆范围保存检查预览 planHash。

host prepare 输入包括 `requestId`、`userFingerprint`、可选模型标识；完整响应即 Core `stone-memory-block`。complete 输入包括相同 `requestId`、`rows`，每行包含 role/content/带时区 timestamp，允许一条 assistant 或一组 user+assistant。宿主负责保持请求身份和原始时间。宿主生成失败后不可提交 complete。

批量同步接受 `protocol/ingress.schema.json`，最多 100 组完整文本轮次，稳定 externalId 与 conversationId 决定轮次身份。系统消息和标记 `origin: stone-memory` 的旧注入被排除；未知角色、工具、附件、缺时间、半轮和重复 ID 被拒绝。无 `--apply` 为 dry-run。只有全部导入成功后才返回可提交游标；宿主拥有游标与调度，可每天调用 1–2 次。挖掘由宿主或用户通过 `stmem mine` 显式调用，本版本不编排定时挖掘。

egress 从正式 Core 只读导出获得清洗后对话。新同步消息保留源 ID、会话、时间、正文和元数据引用；历史消息缺源引用时使用稳定 Core ID。顶层会话是记忆体范围，逐行保留来源会话；合并记录的其他来源身份在 `sourceIdentities` 中。工具和附件不支持，导出明确报告限制，不伪造原始 ID。

## 状态、恢复与数据

管理配置、令牌摘要和响应 outbox 存放在 Core 分配的适配器私有目录。写入经过 `stmem adapter`，临时文件 0600，原子替换；管理写使用锁与版本检查。残留 management.lock/outbox.lock 可在确认没有该记忆体的相关命令运行后删除，再执行 cleanup 重建索引；不得盲删整个数据目录。

记忆选择和回执由 `stmem gateway` 维护；纯对话通过其调用 `stmem import` 正式落库。已收到完整回复会先保存 outbox，再确认导入。导入失败可点“恢复待录入对话”，不再调用供应商。准备、失败和预览不能冒充成功发送。规则、摘要、锚点仍由 SM 正式功能管理。

### 临时数据保留（v0.1.2）

- 正式导入确认成功后立即从适配器 outbox 清除 rows、完整模型 response、流式事件和工具参数，仅保留请求身份、状态、时间和响应外壳（ID/数字 usage 等）。这些是临时回执，不是聊天历史。
- 成功回复的重试通过 `stmem gateway replay` 从 SM 正式原文恢复可见正文，不长期另存完整响应。恢复后的正文不含思考包装；如正式原文已改动、移除或只有思考没有可见正文，返回 409，不自动再次调用模型。
- 工具中间回复缓存 10 分钟，以便短期 JSON/SSE 重试；过期移除完整回复及工具参数，旧请求返回 409。中间轮次的 Core 准备回执通过 `gateway release` 释放记忆块，不伪装为成功录入。
- 终态元数据最长保留 30 天；总量上限 1000 条，达到上限时优先淘汰最旧终态。外部请求 ID 在回执被淘汰后不再保证重放/去重，客户端不得无限期重试已完成的请求。
- 未成功录入的 outbox 保留恢复所需的 rows/response；结果未知的 calling 只保留最少状态，不按年龄丢弃。若保护记录已占满 1000 条，拒绝新的上游调用，先恢复/人工核对；旧版本积压可能暂时超过上限，不为达标删除未处理数据。
- 清理在下次 proxy 聊天请求、管理 retry 或显式 cleanup 命令执行；没有后台清理进程，空闲期间不保证到点删除。升级后先执行 cleanup，清掉旧版成功记录中的正文并建立元数据索引。
- 管理状态只读取 outbox 元数据索引，不再逐个解析完整回复文件。`status.outbox.needsCleanup` 为 true 表示旧数据尚需执行 cleanup。

正常聊天历史、SM 原文/摘要/锚点及 full 原始归档不属于此清理范围。未录入数据不会被清理命令静默丢弃；没有增加自动付费调用或自动挖掘。

### 思考内容与正文

共享录入层排除结构化 thinking/reasoning 块，并提取助手文字开头明确的 think/thinking/analysis/reasoning 包装和带明确思考标题的 details。嵌套与连续包装均可处理；工具轮次先分别提取每段可见助手文字，再拼接正式回复，防止中间思考进入最终原文。

只清洗助手消息。用户文字、普通折叠块、代码/引用中的例子与无明确标记的普通文字不会按语义猜删。清洗后的正文指纹用于源 ID 导出和录入确认；原请求指纹继续用于重试身份校验。Core 通用导入仍保留原始 full 证据；本适配器的纯文字投影不冒充完整工具链/附件备份。升级不会自动改写已导入的旧消息，也不重新挖掘旧摘要。

### 工具与图片

proxy 支持 OpenAI Chat Completions 的 function tools、tool_choice、parallel_tool_calls、助手 tool_calls 与 tool 结果往返。工具由聊天端执行，网关不自动获得宿主的 MCP 工具或执行权限。工具中间回复只交给客户端，不作为一轮完成录入；最终 stop 回复到达后，将本轮用户文字、工具调用前后的助手可见文字通过正式 CLI 录入。系统提示词、工具参数、工具结果、thinking 不进入纯对话库。重试工具中间回复不会提前入库或再次调用模型。工具链缺失或不匹配会明确拒绝。

用户 content 支持 text 和 image_url 数组（HTTP(S) 图片地址，或 PNG/JPEG/GIF/WebP data URL），原样传给所选模型；看图能力仍取决于上游供应商和模型。请求体上限为 32 MiB。图片原件、图片 URL/base64 不写入 SM 对话库；有配文时保存配文，无配文的图片消息不伪造用户文字，仍保存最终助手文字。文本提取复用 SM 线程消息规范化函数，保持纯对话入库语义一致。

TXT/Markdown 等文件若聊天端先转换为 text，按普通文字支持；PDF、Word、音频、视频和 file/input_file 块不提供通用解析。它们必须由聊天端或其工具转换，不将文件名称当作已读到正文。批量 sync/export 协议仍面向清洗后的文本对话，不用于备份或还原完整工具链、图片和附件。线程 full 原始备份与本适配器的文本导出不是等价能力。

为保证完整回复校验，暂用非流式上游请求，客户端 stream 接口发送等待心跳，完整工具响应到达后返回 SSE tool_calls；最终文字在录入确认后返回 SSE 与 usage。尚不支持逐字上游转发、宿主系统提示词文件投递或自动定时挖掘。这些能力不以“模拟完成”替代。

## 测试与卸载

```text
node --test test/gateway-memory.test.js developer-adapters/openai-memory-gateway/test/*.test.js developer-modules/gateway-chat-models/test/*.test.js
npm test
npm run audit:developer-modules
```

fixture 与测试全部是合成内容，完整链路测试用本机假供应商和临时 HOME，通过真实 CLI 与 SM Web 路由完成注入、录入、重试、失败、身份隔离及撤销，不需要真实 API Key。

卸载前停用入口，保存 adapter 私有配置和响应 outbox 备份，再移出本代码目录并重载 Web。已正式导入的对话、摘要、锚点保留在 Core，SM 线程功能继续运行。Core 通用补丁可以退回原 Git 基线，已导入的正式记忆不依赖适配器存在。可选模型插件与适配器分别卸载；卸载模型插件不会自动改写宿主模式或切换供应商。
