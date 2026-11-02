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

function execStone(executable, prefixArgs, args, signal) {
  return new Promise((resolve, reject) => {
    execFile(executable, [...prefixArgs, ...args], {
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
  });
}

function estimateBudget(ctx, session, surfacePlan, stonePlan, configuredLimit) {
  const fallbackCheckpoint = Math.ceil(Buffer.byteLength(stonePlan?.content || "") / 4);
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
  if (meter.estimateMessage && stonePlan?.content) {
    checkpointTokens = meter.estimateMessage({
      id: "stone-memory-preview", role: "user",
      content: [{ type: "text", text: stonePlan.content }],
      source: { kind: "compact-checkpoint", compactionId: "stone-memory-preview" },
    });
  }
  const estimatedSurfaceTokens = Math.max(0, Number(measurement.totalTokens) || 0) - shadowedTokens + checkpointTokens;
  const limit = Number(configuredLimit) > 0 ? Number(configuredLimit) : null;
  return {
    status: limit && estimatedSurfaceTokens > limit ? "exceeded" : limit ? "within_limit" : "limit_unknown",
    estimatedSurfaceTokens, checkpointTokens, shadowedTokens,
    contextWindowTokens: limit, outputReserveTokens: null,
  };
}

function localDate(time) {
  const value = Number(time);
  if (!Number.isSafeInteger(value) || value < 0) return null;
  return new Date(value + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function classifyStoneBlockers(stonePlan, sessionCreatedAt) {
  const createdDate = localDate(sessionCreatedAt);
  const canInjectRetainSummaries = Boolean(stonePlan?.retainAnchorContent?.trim());
  const blockers = [];
  const externalRetain = [];
  for (const blocker of stonePlan?.blockers || []) {
    if (blocker?.code === "retain_anchor_restore_required" && canInjectRetainSummaries
      && createdDate && blocker.date && blocker.date < createdDate) {
      externalRetain.push(blocker);
    } else blockers.push(blocker);
  }
  return { blockers, externalRetain, createdDate };
}

function stoneContent(stonePlan, externalRetain) {
  const sections = [stonePlan?.content];
  if (externalRetain.length && stonePlan?.retainAnchorContent) {
    sections.push(`<stone_memory_external_retain_summaries>\n这些摘要的原始角色消息仍保存在 Stone archive 与来源 Binding；当前 DSH session 只注入摘要，不伪称已复制原消息。\n${stonePlan.retainAnchorContent}\n</stone_memory_external_retain_summaries>`);
  }
  return sections.filter(Boolean).join("\n\n");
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
  const existing = stoneSurfaceSeqs(session);
  if (existing.length > 1 && !surfacePlan.range) {
    throw new Error("DSH surface 中存在多个 Stone checkpoint，拒绝在无法证明连续性的情况下自动合并");
  }
  const range = surfacePlan.range || (existing.length === 1
    ? { startSeq: existing[0], endSeq: existing[0] }
    : null);
  const sourceEventSeqs = surfacePlan.range ? surfacePlan.shadowedSeqs : existing;
  const beforeGeneration = session.surface.replaceGeneration;
  const event = session.append("user/message", stoneCheckpoint(session, target, content, contentFingerprint), range ? {
    surfaceOp: { op: "replace", startSeq: range.startSeq, endSeq: range.endSeq },
    sourceEventSeqs,
  } : { surfaceOp: "append" });
  if (range && session.surface.replaceGeneration <= beforeGeneration) {
    throw new Error("DSH 接受了 checkpoint，但 surface replaceGeneration 没有前进");
  }
  const sessions = ctx.get("sessions");
  if (sessions?.flush) await sessions.flush(session);
  return { action: range ? "replace" : "append", checkpointSeq: event.seq, range };
}

export function createStoneRebuildBackend(ctx, config = {}) {
  const executable = String(config.stmemBin || process.env.STMEM_BIN || "stmem");
  const prefixArgs = Array.isArray(config.stmemArgs) ? config.stmemArgs.map(String) : [];
  const run = config.runCli || ((args, signal) => execStone(executable, prefixArgs, args, signal));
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
          const synced = await archive.syncSnapshot(session.id, snapshot, activeSignal, { target, force: true });
          const archiveText = synced.output === "已是最新"
            ? "当前 DSH 逻辑日志已经同步。"
            : `已通过统一 stmem sync 同步当前 DSH 逻辑日志：${synced.output || "完成"}。`;
          let stonePlan = null;
          if (plan.selectedDates.length) {
            stonePlan = parseJsonOutput(await run([
              "rebuild", "--memory", target.memoryId, "--binding", target.bindingId,
              "--runtime", "dsh", "--dsh-host-plan", "--cutoff", plan.selectedDates[0],
            ], activeSignal), "Stone 重建内容计划");
          }
          const classified = classifyStoneBlockers(stonePlan, snapshot.session.createdAt);
          const content = stoneContent(stonePlan, classified.externalRetain);
          const combinedBlockers = [...plan.blockers, ...classified.blockers];
          if (plan.range && stonePlan && !content) combinedBlockers.push({
            code: "empty_memory_content",
            message: "旧区间没有可注入记忆或规则，拒绝用空 checkpoint 替换原文",
          });
          const effectiveStonePlan = stonePlan ? { ...stonePlan, content } : null;
          const budget = estimateBudget(ctx, session, plan, effectiveStonePlan, target.rebuild?.contextWindowTokens);
          if (budget.status === "exceeded") combinedBlockers.push({
            code: "budget_exceeded",
            message: `预计模型可见上下文 ${budget.estimatedSurfaceTokens} tokens，超过配置上限 ${budget.contextWindowTokens}`,
          });
          const rangeText = plan.range
            ? `只读计划将替换 surface seq ${plan.range.startSeq}-${plan.range.endSeq}，保留 ${plan.retainedSeqs.length} 个 surface 节点（默认 ${plan.windowDays} 个活跃日，额外工具链 ${plan.extraToolPairs} 组）。`
            : `只读计划无需替换旧 surface（保留 ${plan.retainedSeqs.length} 个节点）。`;
          const contentText = stonePlan
            ? ` Stone 计划注入 ${stonePlan.injectedFeelings} 条普通记忆、${classified.externalRetain.length} 条来源 Binding 锚点摘要、${stonePlan.rules.length} 条规则。`
            : "";
          const budgetText = ` 预算估算 ${budget.estimatedSurfaceTokens} tokens；${budget.contextWindowTokens ? `配置上限 ${budget.contextWindowTokens}` : "模型上限/输出预留尚未提供，不能承诺一定可提交"}。`;
          const blockerText = combinedBlockers.length
            ? ` 当前有阻断：${combinedBlockers.map(item => item.message).join("；")}。`
            : "";
          if (combinedBlockers.length) return {
            kind: "error",
            text: `${archiveText} ${rangeText}${contentText}${budgetText}${blockerText} 本次没有改写 DSH surface。`,
          };
          const fingerprint = createHash("sha256").update(content).digest("hex");
          const committed = await commitStoneSurface(ctx, session, target, plan, content, fingerprint);
          const actionText = committed.action === "replace"
            ? `已用 checkpoint 替换 DSH surface seq ${committed.range.startSeq}-${committed.range.endSeq}`
            : committed.action === "append"
              ? "当前没有旧区间可替换，已追加 Stone checkpoint"
              : "当前没有可注入内容，surface 未变化";
          return {
            kind: "success",
            text: `${archiveText} ${actionText}；保留 ${plan.retainedSeqs.length} 个 surface 节点。${contentText}${budgetText}`,
          };
        });
      } catch (error) {
        if (signal.aborted) return { kind: "error", text: "重建已取消。" };
        return { kind: "error", text: `DSH 重建未执行：${cliFailure(error)}` };
      }
    },
  };
}
