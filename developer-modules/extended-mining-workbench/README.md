# 拓展挖掘台

保留多日期批量挖掘，并把旧记忆审阅实验室的多模型比较、逐条编辑混选和同事件融合接入当前工作台。面向希望在正式入库前人工核对记忆的用户。旧审阅实验室贡献人：@小思飞刀、@少府卿凉；原拓展挖掘台贡献人见 manifest。

## 使用

从插件工坊绑定当前记忆体进入，网址仍为 `/developer-modules/extended-mining-workbench/`。

1. 原有批量挖掘流程保持可用。在“待审阅”中选择一天，比较这一天的原始候选。
2. 在上方配置 API 或本机 CLI 模型，点击“加入上方配置的模型”，最多加入四个配置；“为这一天生成多模型候选”依次运行这些配置。使用当前挖掘细则、额外要求和块大小；某个模型失败不删除其他模型已保存的候选。
3. 勾选需要的事件摘要与长期特征；编辑正文会自动勾选该条。生成混选候选时发送原候选 ID、条目位置和编辑正文，不改原候选。
4. 可选择“混选后融合同一事件”，由上方当前配置的模型执笔。先保存混选候选，再生成融合候选；融合失败仍可查看和采用混选候选。
5. 下方检查新候选，只有点击“正式采用”并确认，才调用既有正式采用流程：原文指纹复验、SQLite 备份与原子替换。不会自动 rebuild。

只能混选同一天、原文指纹相同且仍待审阅的原始候选；混选/融合结果显示在候选列表，不再当作原始模型候选嵌套混选。无候选、缺少模型、空正文和失败任务有明确提示。候选状态变化后会移除对应勾选；刷新列表保留仍有效的已选编辑。切换审阅日期或关闭页面会丢弃尚未保存的勾选；已生成的候选由后端保存。

## 接口、权限与数据

- SDK v1，记忆体作用域，沿用 `core:read`、`mining:review`，没有新增权限、MCP 工具、Watcher 或独立服务。
- 前端使用 `developer-kit/runtime.js`、`stone-module-page` 和共享主题变量，集中在本模块 `frontend/`。宿主自动发现 manifest；原网址不变，旧静态目录的注册与文件已移除。
- 复用 `/review-lab/api/batches`、`/candidates`、`/hybrid`、`/fusion`、`/preview-jobs` 和候选的 `/apply`、`/discard`。生成、混选、融合与正式采用沿用现有 `stmem mine-review` CLI；没有新增业务写入通道。既有后端历史位置仍在 `legacy` 中登记，本次不搬迁用户数据或升级数据库。
- 新模型列表、勾选与编辑仅在页面内存中。已有的 `profile`、`rules` 浏览器偏好和自定义细则存储保持原行为；不新增浏览器持久化，不存 API Key。模型凭据仍由正式设置管理。
- 移除本模块后宿主不再发现工坊入口；正式记忆和既有候选/备份不自动删除。升级只迁移源码，回退代码版本即可恢复旧页面，不需要反向数据迁移。

## 验证

受支持的 Node.js 下执行：

```sh
npm ci
npm run audit:developer-modules
node --test developer-modules/extended-mining-workbench/test/*.test.js test/mining-review.test.js test/review-fusion.test.js test/mining-review-batch.test.js test/mine-review-cli.test.js test/extended-mining-workbench-cli.test.js test/developer-module-kit.test.js test/developer-module-contract.test.js
```

`review-http.test.js` 使用临时 HOME/USERPROFILE 和合成记忆，通过真实 Web → CLI → SQLite 验证资源加载、编辑来源追溯、显式采用与备份、跨记忆体拒绝、过期候选拒绝及失败后正式记忆不变。

可选浏览器验收需要单独安装 Playwright 和 WebKit，不加入生产依赖：

```sh
STMEM_PLAYWRIGHT_MODULE=playwright node developer-modules/extended-mining-workbench/test/review-browser.cjs
```

也可将该变量设为外部 Playwright 包的绝对路径，并用 `STMEM_WEBKIT_EXECUTABLE` 指定已有 WebKit。未配置时完整测试会明确跳过浏览器验收。脚本验证编辑与刷新、混选与正式采用、模型部分失败、融合成功与失败恢复、过期来源拒绝、HTML 转义，以及 1440/390/320px 无横向溢出。模型响应为本地合成响应，融合使用真实 planner/store；这不是实际模型质量验收。实际模型的提取与融合质量仍取决于用户配置的模型。

本次本地环境为 macOS / Node 22；未声称验证 Windows/Linux 浏览器。完整 `npm test` 需在隔离 HOME 下执行；当前上游基线存在失败项，PR 应分别记录基线与改动后的结果，不将既有失败归为通过。
