import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createStoneArchiveBackend } from "./archive-capture.js";
import { buildDefaultSurfacePlan } from "./surface-plan.js";

function parseJsonOutput(stdout, subject) {
  try { return JSON.parse(stdout); }
  catch (error) { throw new Error(`${subject} 返回了无法解析的结果`, { cause: error }); }
}

function cliFailure(error) {
  const detail = String(error?.stderr || error?.stdout || error?.message || error).trim();
  return detail.replace(/^\[binding\]\s*/u, "") || "Stone Memory CLI 调用失败";
}

export function execStone(executable, prefixArgs, args, signal, input) {
  return new Promise((resolve, reject) => {
    const child = execFile(executable, [...prefixArgs, ...args], {
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
      windowsHide: true,
      signal,
    }, (error, stdout, stderr) => {
      if (error) {
        error.stdout = stdout;
        error.stderr = stderr;
        reject(error);
      } else resolve(stdout);
    });
    if (input !== undefined) child.stdin.end(input);
  });
}

function currentRuntimeContextMatches(session, content) {
  for (const seq of [...session.surface.nodes].reverse()) {
    const event = session.eventAt(seq);
    if (event?.type !== "user/message" || event.data?.source?.kind !== "runtime-context") continue;
    const section = event.data.source.sections?.find(item => item.name === "stone-memory:rebuilt-context");
    return section?.text === content;
  }
  return false;
}

function textCodePoints(blocks) {
  return (Array.isArray(blocks) ? blocks : [])
    .filter(block => block?.type === "text")
    .reduce((sum, block) => sum + Array.from(String(block.text || "")).length, 0);
}

function planToolResultPruning(ctx, session, surfacePlan, pruner) {
  const items = [];
  const thresholdChars = 500;
  for (const seq of surfacePlan.retainedSeqs || []) {
    const event = session.eventAt(seq);
    const message = event && session.deriveEventMessage(event);
    if (message?.role !== "tool") continue;
    const content = Array.isArray(message.content) ? message.content : [];
    const charsBefore = pruner?.measureContent?.(content) ?? textCodePoints(content);
    if (charsBefore <= thresholdChars) continue;
    if (typeof pruner?.pruneContent !== "function" || typeof pruner?.pruneSession !== "function") {
      return { items: [], count: 0, charsRemoved: 0, tokensSaved: 0, missingService: true };
    }
    const prunedContent = pruner.pruneContent(content);
    if (!prunedContent) continue;
    const charsAfter = pruner.measureContent?.(prunedContent) ?? textCodePoints(prunedContent);
    items.push({ seq, message, content: prunedContent, charsBefore, charsAfter });
  }

  const meter = ctx.get("tokenMeter");
  let tokensSaved = 0;
  if (typeof meter?.estimateMessage === "function") {
    for (const item of items) {
      const before = Number(meter.estimateMessage(item.message));
      const after = Number(meter.estimateMessage({ ...item.message, content: item.content }));
      if (Number.isFinite(before) && Number.isFinite(after)) tokensSaved += Math.max(0, before - after);
    }
  }
  return {
    items,
    count: items.length,
    charsRemoved: items.reduce((sum, item) => sum + item.charsBefore - item.charsAfter, 0),
    tokensSaved,
    missingService: false,
  };
}

async function pruneToolResults(ctx, session, pruner) {
  if (typeof pruner?.pruneSession !== "function") {
    return { pruned: [], charsRemoved: 0 };
  }
  const beforeGeneration = session.surface.replaceGeneration;
  let result;
  let failure;
  try {
    result = await pruner.pruneSession(session);
  } catch (error) {
    failure = error;
  } finally {
    if (session.surface.replaceGeneration > beforeGeneration) {
      const sessions = ctx.get("sessions");
      try {
        if (sessions?.flush) await sessions.flush(session);
      } catch (error) {
        failure ||= error;
      }
    }
  }
  if (failure) {
    const wrapped = new Error(`Stone 重建内容已写回，但官方工具结果裁剪未完整完成：${cliFailure(failure)}`, { cause: failure });
    wrapped.stage = "tool-result-prune";
    throw wrapped;
  }
  return {
    pruned: Array.isArray(result?.pruned) ? result.pruned : [],
    charsRemoved: Number(result?.charsRemoved) || 0,
  };
}

function estimateBudget(ctx, session, surfacePlan, stonePlan, configuredLimit, pruningPlan) {
  const unchangedContext = !surfacePlan.range && currentRuntimeContextMatches(session, stonePlan?.content || "");
  const fallbackCheckpoint = unchangedContext ? 0 : Math.ceil(Buffer.byteLength(stonePlan?.content || "") / 4);
  const meter = ctx.get("tokenMeter");
  if (!meter?.measure) return {
    status: "partial", estimatedSurfaceTokens: fallbackCheckpoint,
    checkpointTokens: fallbackCheckpoint, contextWindowTokens: configuredLimit ?? null,
    outputReserveTokens: null,
  };
  const measurement = meter.measure(session);
  const shadowed = new Set(surfacePlan.shadowedSeqs);
  const shadowedTokens = (measurement.nodes || [])
    .filter(node => shadowed.has(node.seq)).reduce((sum, node) => sum + (Number(node.tokens) || 0), 0);
  let checkpointTokens = fallbackCheckpoint;
  if (!unchangedContext && meter.estimateMessage && stonePlan?.content) {
    checkpointTokens = meter.estimateMessage({
      id: "stone-memory-preview", role: "user",
      content: [{ type: "text", text: stonePlan.content }],
      source: { kind: "compact-checkpoint", compactionId: "stone-memory-preview" },
    });
  }
  const estimatedSurfaceTokens = Math.max(0, Number(measurement.totalTokens) || 0)
    - shadowedTokens - (pruningPlan?.tokensSaved || 0) + checkpointTokens;
  const limit = Number(configuredLimit) > 0 ? Number(configuredLimit) : null;
  return {
    status: limit && estimatedSurfaceTokens > limit ? "exceeded" : limit ? "within_limit" : "limit_unknown",
    estimatedSurfaceTokens, checkpointTokens, shadowedTokens,
    contextWindowTokens: limit, outputReserveTokens: null,
  };
}

function stoneCheckpoint(session, target, content, contentFingerprint) {
  return {
    id: randomUUID(),
    role: "user",
    content: [{ type: "text", text: content }],
    source: {
      kind: "stone-memory",
      memoryId: target.memoryId,
      bindingId: target.bindingId,
      contentFingerprint,
      sessionId: session.id,
    },
  };
}

function stoneSurfaceSeqs(session) {
  return session.surface.nodes.filter(seq => {
    const event = session.eventAt(seq);
    return session.deriveEventMessage(event)?.source?.kind === "stone-memory";
  });
}

export async function commitStoneSurface(ctx, session, target, surfacePlan, content, contentFingerprint) {
  if (!content) return { action: "noop", checkpointSeq: null };
  if (!surfacePlan.range) {
    throw new Error("DSH rebuild 只允许 Surface Replace；当前计划没有安全替换范围");
  }
  const existing = stoneSurfaceSeqs(session);
  const startIndex = session.surface.nodes.indexOf(surfacePlan.range.startSeq);
  const endIndex = session.surface.nodes.indexOf(surfacePlan.range.endSeq);
  if (startIndex < 0 || endIndex < startIndex) {
    throw new Error("DSH Surface Replace 范围已失效");
  }
  const range = surfacePlan.range;
  const sourceEventSeqs = session.surface.nodes.slice(startIndex, endIndex + 1);
  const existingOutsideRange = existing.filter(seq => !sourceEventSeqs.includes(seq));
  if (existingOutsideRange.length) {
    throw new Error(`DSH Surface Replace 会遗留 ${existingOutsideRange.length} 个旧 Stone checkpoint，拒绝写入`);
  }
  const beforeGeneration = session.surface.replaceGeneration;
  const event = session.append("user/message", stoneCheckpoint(session, target, content, contentFingerprint), {
    surfaceOp: { op: "replace", startSeq: range.startSeq, endSeq: range.endSeq },
    sourceEventSeqs,
  });
  if (session.surface.replaceGeneration <= beforeGeneration) {
    throw new Error("DSH 接受了 checkpoint，但 surface replaceGeneration 没有前进");
  }
  const sessions = ctx.get("sessions");
  if (sessions?.flush) await sessions.flush(session);
  return { action: "replace", checkpointSeq: event.seq, range };
}

export function createStoneRebuildBackend(ctx, config = {}) {
  const executable = String(config.stmemBin || process.env.STMEM_BIN || "stmem");
  const prefixArgs = Array.isArray(config.stmemArgs) ? config.stmemArgs.map(String) : [];
  const run = config.runCli || ((args, signal, input) => execStone(executable, prefixArgs, args, signal, input));
  const archive = createStoneArchiveBackend({ ...config, runCli: run });
  return {
    async rebuildDefault({ runtime, agent, signal }) {
      if (runtime !== "dsh") return { kind: "error", text: `DSH 后端拒绝了错误 runtime：${runtime}` };
      const session = agent?.session;
      if (!session?.id) return { kind: "error", text: "无法识别当前 DSH session。" };
      if (typeof agent.runMaintenance !== "function") {
        return { kind: "error", text: "当前 DSH Agent 未提供维护锁，拒绝并发改写 surface。" };
      }
      try {
        return await agent.runMaintenance(async maintenanceSignal => {
          const activeSignal = AbortSignal.any([signal, maintenanceSignal]);
          activeSignal.throwIfAborted();
          const target = parseJsonOutput(await run([
            "binding", "resolve", "--provider", "dsh", "--external-thread", session.id,
          ], activeSignal), "Binding 解析");
          const sessionQuery = ctx.get("sessionQuery");
          if (!sessionQuery?.readSession) return { kind: "error", text: "DSH 当前 profile 未提供 sessionQuery，未执行归档或重建。" };
          const snapshot = await sessionQuery.readSession(session.id);
          const plan = buildDefaultSurfacePlan(session, {
            windowDays: target.rebuild?.windowDays,
            toolPairs: target.rebuild?.keepToolPairs,
          });
          const toolResultPruner = ctx.get("toolResultPruner");
          const pruningPlan = planToolResultPruning(ctx, session, plan, toolResultPruner);
          if (pruningPlan.missingService) {
            return { kind: "error", text: "当前活跃窗口有超过 500 字符的工具结果，但 DSH 官方 tool-result-pruner 服务未加载；未执行 /rebuild。请重载 Stone DSH 插件后重试。" };
          }
          const synced = await archive.syncSnapshot(session.id, snapshot, activeSignal, { target, force: true });
          const archiveText = synced.output === "已是最新"
            ? "当前 DSH 逻辑日志已经同步。"
            : `已通过统一 stmem sync 同步当前 DSH 逻辑日志：${synced.output || "完成"}。`;
          const stonePlan = parseJsonOutput(await run([
              "rebuild", "--memory", target.memoryId, "--binding", target.bindingId,
              "--runtime", "dsh", "--dsh-host-plan", "--cutoff", plan.selectedDates[0] || "9999-12-31",
              "--summary-limit", String(target.rebuild?.mcpRebuildDefaultsEnabled ? (target.rebuild.mcpSummaryLimit ?? 0) : 0),
              "--min-importance", String(target.rebuild?.mcpRebuildDefaultsEnabled ? (target.rebuild.mcpMinImportance ?? 0) : 0),
            ], activeSignal), "Stone 重建内容计划");
          const content = stonePlan?.content || "";
          const combinedBlockers = [...plan.blockers, ...(stonePlan?.blockers || [])];
          if (plan.range && stonePlan && !content) combinedBlockers.push({
            code: "empty_memory_content",
            message: "旧区间没有可注入记忆或规则，拒绝用空 checkpoint 替换原文",
          });
          const budget = estimateBudget(ctx, session, plan, stonePlan, target.rebuild?.contextWindowTokens, pruningPlan);
          if (budget.status === "exceeded") combinedBlockers.push({
            code: "budget_exceeded",
            message: `预计模型可见上下文 ${budget.estimatedSurfaceTokens} tokens，超过配置上限 ${budget.contextWindowTokens}`,
          });
          const rangeText = plan.range
            ? `只读计划将替换 surface seq ${plan.range.startSeq}-${plan.range.endSeq}，保留 ${plan.retainedSeqs.length} 个 surface 节点（默认 ${plan.windowDays} 个活跃日，额外工具链 ${plan.extraToolPairs} 组）。`
            : `只读计划没有安全的 Surface Replace 范围（保留 ${plan.retainedSeqs.length} 个节点）。`;
          const contentText = stonePlan
            ? ` Stone 计划注入 ${stonePlan.injectedFeelings} 条普通记忆、${stonePlan.retainedMessages || 0} 条 retainOriginal 原始消息、${stonePlan.rules.length} 条规则。`
            : "";
          const budgetText = ` 预算估算 ${budget.estimatedSurfaceTokens} tokens；${budget.contextWindowTokens ? `配置上限 ${budget.contextWindowTokens}` : "模型上限/输出预留尚未提供，不能承诺一定可提交"}。`;
          const blockerText = combinedBlockers.length
            ? ` 当前有阻断：${combinedBlockers.map(item => item.message).join("；")}。`
            : "";
          if (combinedBlockers.length) return {
            kind: "error",
            text: `${archiveText} ${rangeText}${contentText}${budgetText}${blockerText} 本次没有改写 DSH surface。`,
          };
          if (!plan.range) {
            await run(["dsh", "context", "set"], activeSignal, JSON.stringify({
              sessionId: session.id, memoryId: target.memoryId, bindingId: target.bindingId, content,
            }));
            const pruning = pruningPlan.count
              ? await pruneToolResults(ctx, session, toolResultPruner)
              : { pruned: [], charsRemoved: 0 };
            return {
              kind: "success",
              text: `${archiveText} 已更新 DSH 当前会话的 Stone 动态上下文，下一轮对话生效；没有裁剪普通对话。${contentText}${budgetText} 已裁剪 ${pruning.pruned.length} 条活跃窗口工具结果，减少 ${pruning.charsRemoved} 字符。`,
            };
          }
          const fingerprint = createHash("sha256").update(content).digest("hex");
          const committed = await commitStoneSurface(ctx, session, target, plan, content, fingerprint);
          try { await run(["dsh", "context", "clear", session.id], activeSignal); }
          catch (error) { ctx.logger?.warn?.(`Stone context cleanup failed after Surface Replace: ${cliFailure(error)}`); }
          const pruning = pruningPlan.count
            ? await pruneToolResults(ctx, session, toolResultPruner)
            : { pruned: [], charsRemoved: 0 };
          const actionText = committed.action === "replace"
            ? `已用 checkpoint 替换 DSH surface seq ${committed.range.startSeq}-${committed.range.endSeq}`
            : "当前没有可注入内容，surface 未变化";
          return {
            kind: "success",
            text: `${archiveText} ${actionText}；保留 ${plan.retainedSeqs.length} 个 surface 节点。${contentText}${budgetText} 活跃窗口已裁剪 ${pruning.pruned.length} 条超过 500 字符的工具结果，减少 ${pruning.charsRemoved} 字符；工具调用和结果配对保留。`,
          };
        });
      } catch (error) {
        if (signal.aborted) return { kind: "error", text: "重建已取消。" };
        if (error?.stage === "tool-result-prune") {
          return { kind: "error", text: `${error.message}；原始 DSH 日志仍保留，可再次执行 /rebuild 重试裁剪。` };
        }
        return { kind: "error", text: `DSH 重建未执行：${cliFailure(error)}` };
      }
    },
  };
}
