# 网关聊天模型

此模块随 Core 提供，按记忆体保存 OpenAI `chat/completions` 供应商和模型，并提供模型列表拉取、手动保存、真实连接测试、统一默认模型切换和删除。它管理**聊天生成模型**；记忆挖掘模型仍由 Stone Memory 原有设置管理。切换只影响后续网关请求，不修改对话、摘要或线程。

入口由开发者模块 manifest 自动注册到插件工坊。网关管理页的 proxy 入口可直接打开模型设置；未选默认模型时，模块处于停用状态。前端只使用 `/developer-kit/runtime.js` 和 `<stone-module-page>`，从设置进入后可以返回原设置页。

写入都通过 `stmem module gateway-chat-models <action> --memory <id> --batch-file <file>` 的正式模块 CLI。配置保存在当前记忆体的模块私有 `settings.json`，文件权限为 0600；任何 Web/CLI 列表响应都不返回 API Key。拉取模型和测试连接由服务端执行，测试只发送合成短句，不读取或写入记忆。正在使用的模型或供应商必须先切换或停用，再删除。

网关宿主需通过服务端只读集成读取所选模型：`backend/private-resolve.js` 的 `resolveForGateway(memoryId)` 返回 `{ model, baseUrl, apiKey }`，未选择时返回 `null`。该文件没有注册为模块命令，不能从 Web API 调用；宿主不可把结果写入日志或返回浏览器。模块不会自行启动聊天服务或修改 Stone Memory 记忆写入链。

作用域为 `memory`，声明 `generation:use`，用于用户主动发起的供应商连接测试。未选模型或清除选择后网关不发起聊天生成；供应商配置仍可管理。不注册 MCP 工具，不改动现有 MCP 权限。配置和密钥只保存在宿主分配的模块数据目录 `settings.json` 中；移除模块代码前可停用并备份该文件，正式记忆不受影响。

定向测试：`node --test developer-modules/gateway-chat-models/test/*.test.js`。完整交付还需运行 `npm run audit:developer-modules`、模块 CLI/HTTP 定向验证和前端桌面、手机尺寸路径验收。
