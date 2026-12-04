const { normalizeRebuildRequest, rebuildRequestCliArgs } = require("./rebuild-request");
const { getRebuildStrategy } = require("./rebuild-strategy");

function buildMcpRebuildRequest(resolved, args = {}) {
  if (!resolved?.threadId) throw new Error("thread rebuild request requires a thread");
  const structured = args.summary || args.context || args.trim;
  return {
    threadId: resolved.threadId,
    ...normalizeRebuildRequest(structured ? {
      summary: args.summary,
      context: args.context,
      trim: args.trim,
      bindingId: args.bindingId ?? resolved.bindingId,
      trigger: "mcp",
    } : {
      summary: {
        mode: (Number(args.summaryLimit) || Number(args.minImportance)) ? "limited" : "default",
        limit: args.summaryLimit,
        minImportance: args.minImportance,
      },
      context: {
        mode: args.watermark === true ? "watermark" : "active_days",
        windowDays: args.window ?? resolved.windowDays,
        toolPairs: args.toolPairs ?? resolved.toolPairs,
      },
      trim: { excludedMessages: [], excludedTools: [] },
      bindingId: args.bindingId ?? resolved.bindingId,
      trigger: "mcp",
    }, { windowDays: resolved.windowDays || 1, toolPairs: resolved.toolPairs ?? 15, trigger: "mcp" }),
  };
}

function buildMcpRebuildPreviewArgs(cli, resolved, args = {}) {
  if (!cli || !resolved?.threadId) throw new Error("thread rebuild preview requires a CLI and thread");
  const strategy = getRebuildStrategy(resolved.runtime);
  if (strategy.hostManaged) throw new Error("DSH 重建必须从目标桌面会话内调用 /rebuild");
  const request = buildMcpRebuildRequest(resolved, args);
  const result = [
    cli,
    "rebuild",
    "--thread", resolved.threadId,
    "--runtime", strategy.runtime,
    ...rebuildRequestCliArgs(request),
  ];
  return result;
}

function buildMcpRebuildQueueArgs(cli, resolved, args = {}) {
  if (!getRebuildStrategy(resolved?.runtime).supportsQueue) throw new Error("该运行时不支持 rebuild queue");
  const result = buildMcpRebuildPreviewArgs(cli, resolved, args);
  result.push("--queue");
  return result;
}

function buildMcpRebuildExecuteArgs(cli, resolved, args = {}) {
  const strategy = getRebuildStrategy(resolved.runtime);
  if (!strategy.executionFlag) throw new Error("DSH 重建必须从目标桌面会话内调用 /rebuild");
  const result = buildMcpRebuildPreviewArgs(cli, resolved, args);
  result.push(strategy.executionFlag);
  return result;
}

module.exports = { buildMcpRebuildRequest, buildMcpRebuildPreviewArgs, buildMcpRebuildQueueArgs, buildMcpRebuildExecuteArgs };
