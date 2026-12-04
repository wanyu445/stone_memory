// Rebuild-only runtime registry. Callers supply the target Binding's runtime;
// this layer never guesses a platform from the current process or log contents.
const strategies = Object.freeze({
  claude: Object.freeze({
    runtime: "claude", script: "rebuild-thread.js", executionFlag: "--queue",
    supportsQueue: true, requiresInteractiveQueue: true, deferAtMcpStartup: false,
    discardQueueBeforeApply: false, activeSessionGuard: true,
    previewNextStep: "确认结果无误后，可调用 stmem_memory_rebuild 将这组原样参数写入 Claude Code 安全队列。",
    completionMessage: id => `已将线程 ${id} 的 rebuild 写入安全队列。不会在当前活动会话中改写线程；下一次 Claude Code 主 MCP 重新载入时将通过 stmem CLI 自动应用。`,
    inspect: (...args) => require("./rebuild-workbench").inspectClaude(...args),
    check: (...args) => require("./rebuild-workbench").checkClaude(...args),
    message: row => ({ role: row.type, content: row.message?.content, types: ["text", "thinking"] }),
    messageKey: row => require("./rebuild-workbench").claudeMessageKey(row),
    repair: (...args) => require("./rebuild-workbench").repairClaudeRows(...args),
    trimToolRow(row, excluded) {
      if (!["user", "assistant"].includes(row.type) || !Array.isArray(row.message?.content)) return { row, removed: 0 };
      let removed = 0;
      const content = row.message.content.filter(block => {
        const id = block.type === "tool_use" ? block.id : block.type === "tool_result" ? block.tool_use_id : null;
        if (id && excluded.has(id)) { removed++; return false; }
        return true;
      });
      return { row: content.length ? { ...row, message: { ...row.message, content } } : null, removed };
    },
  }),
  codex: Object.freeze({
    runtime: "codex", script: "rebuild-codex-thread.js", executionFlag: "--apply",
    supportsQueue: false, requiresInteractiveQueue: false, deferAtMcpStartup: true,
    discardQueueBeforeApply: true, activeSessionGuard: false,
    previewNextStep: "确认结果无误后，可调用 stmem_memory_rebuild 立即 apply；完成后必须立刻完全重启 Codex/app-server。",
    completionMessage: id => `线程 ${id} 已完成 rebuild apply。请不要继续发送消息，立即完全重启 Codex/app-server；重启前继续对话可能写入旧文件描述符并丢失。`,
    inspect: (...args) => require("./rebuild-workbench").inspectCodex(...args),
    check: (...args) => require("./rebuild-workbench").checkCodex(...args),
    message: row => row.type === "response_item" && row.payload?.type === "message"
      ? { role: row.payload.role, content: row.payload.content, types: ["input_text", "output_text"] } : {},
    messageKey: row => require("./rebuild-workbench").codexMessageKey(row),
    repair: (...args) => require("./rebuild-workbench").repairCodexRows(...args),
    trimToolRow(row, excluded) {
      const remove = row.type === "response_item" && ["function_call", "function_call_output"].includes(row.payload?.type) && excluded.has(row.payload?.call_id);
      return { row: remove ? null : row, removed: remove ? 1 : 0 };
    },
  }),
  dsh: Object.freeze({
    runtime: "dsh", script: null, executionFlag: null, hostManaged: true,
    supportsQueue: false, requiresInteractiveQueue: false, deferAtMcpStartup: false,
    discardQueueBeforeApply: false, activeSessionGuard: false,
    previewNextStep: "DSH 重建必须从目标桌面会话内调用 /rebuild，由宿主 Session API 提交。",
    completionMessage: () => "DSH 重建结果由目标桌面会话直接返回。",
    inspect() { throw new Error("DSH 上下文预览尚未接通；不能把物理 session generation 当作普通 JSONL 读取"); },
    check() { throw new Error("DSH 完整性检查由宿主 SessionPersistence/Surface API 负责，Stone 文件检查不适用"); },
    message() { return {}; },
    messageKey() { return null; },
    repair() { throw new Error("DSH 不支持 Stone 文件修复；禁止改写宿主持久化 generation"); },
    trimToolRow() { throw new Error("DSH 不支持永久裁剪原始日志"); },
  }),
});

function getRebuildStrategy(runtime) {
  if (typeof runtime !== "string" || !Object.hasOwn(strategies, runtime)) {
    const error = new Error(`不支持的重建运行时：${runtime || "未指定"}；当前支持 claude、codex、dsh`);
    error.code = "UNSUPPORTED_REBUILD_RUNTIME";
    throw error;
  }
  return strategies[runtime];
}

// Resolve at the boundary only. An explicit argument is an assertion, not a
// way to override the actual target Binding and reinterpret its file format.
function resolveRebuildRuntime({ runtime, binding, configuredRuntime } = {}) {
  const target = binding ? binding.provider : configuredRuntime;
  const selected = runtime ?? target;
  const strategy = getRebuildStrategy(selected);
  if (target !== undefined && target !== null && target !== selected) {
    throw new Error(`重建 runtime ${selected} 与目标运行时 ${target} 不一致`);
  }
  if (binding && !binding.provider) throw new Error("目标 Binding 缺少 provider");
  return strategy.runtime;
}

module.exports = { getRebuildStrategy, resolveRebuildRuntime };
