import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exportLogicalSession } from "./export-session.js";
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

export function createStoneRebuildBackend(ctx, config = {}) {
  const executable = String(config.stmemBin || process.env.STMEM_BIN || "stmem");
  const prefixArgs = Array.isArray(config.stmemArgs) ? config.stmemArgs.map(String) : [];
  const run = config.runCli || ((args, signal) => execStone(executable, prefixArgs, args, signal));
  return {
    async rebuildDefault({ runtime, agent, signal }) {
      if (runtime !== "dsh") return { kind: "error", text: `DSH 后端拒绝了错误 runtime：${runtime}` };
      const session = agent?.session;
      if (!session?.id) return { kind: "error", text: "无法识别当前 DSH session。" };
      try {
        signal.throwIfAborted();
        const target = parseJsonOutput(await run([
          "binding", "resolve", "--provider", "dsh", "--external-thread", session.id,
        ], signal), "Binding 解析");
        const sessions = ctx.get("sessions");
        const sessionPersistence = ctx.get("sessionPersistence");
        if (!sessions || !sessionPersistence) return { kind: "error", text: "DSH 当前 profile 未提供 Session 持久化服务，未执行重建。" };
        const logical = await exportLogicalSession({ sessions, sessionPersistence }, session, signal);
        const plan = buildDefaultSurfacePlan(session, {
          windowDays: target.rebuild?.windowDays,
          toolPairs: target.rebuild?.keepToolPairs,
        });
        const directory = await mkdtemp(join(tmpdir(), "stone-memory-dsh-"));
        const source = join(directory, "session.jsonl");
        try {
          await writeFile(source, logical, { encoding: "utf8", mode: 0o600 });
          let imported = null;
          try {
            imported = parseJsonOutput(await run([
              "binding", "import", "--memory", target.memoryId,
              "--binding", target.bindingId, "--source", source, "--apply",
            ], signal), "DSH 归档");
          } catch (error) {
            const detail = cliFailure(error);
            if (!detail.includes("同一来源版本已经导入")) throw error;
          }
          const archiveText = imported
            ? `已通过正式 stmem CLI 归档 ${imported.inserted} 条新消息（重复 ${imported.duplicates} 条）。`
            : "当前 DSH 逻辑日志此前已经归档。";
          let stonePlan = null;
          if (plan.selectedDates.length) {
            stonePlan = parseJsonOutput(await run([
              "rebuild", "--memory", target.memoryId, "--binding", target.bindingId,
              "--runtime", "dsh", "--dsh-host-plan", "--cutoff", plan.selectedDates[0],
            ], signal), "Stone 重建内容计划");
          }
          const combinedBlockers = [...plan.blockers, ...(stonePlan?.blockers || [])];
          if (plan.range && stonePlan && !stonePlan.content) combinedBlockers.push({
            code: "empty_memory_content",
            message: "旧区间没有可注入记忆或规则，拒绝用空 checkpoint 替换原文",
          });
          const budget = estimateBudget(ctx, session, plan, stonePlan, target.rebuild?.contextWindowTokens);
          if (budget.status === "exceeded") combinedBlockers.push({
            code: "budget_exceeded",
            message: `预计模型可见上下文 ${budget.estimatedSurfaceTokens} tokens，超过配置上限 ${budget.contextWindowTokens}`,
          });
          const rangeText = plan.range
            ? `只读计划将替换 surface seq ${plan.range.startSeq}-${plan.range.endSeq}，保留 ${plan.retainedSeqs.length} 个 surface 节点（默认 ${plan.windowDays} 个活跃日，额外工具链 ${plan.extraToolPairs} 组）。`
            : `只读计划无需替换旧 surface（保留 ${plan.retainedSeqs.length} 个节点）。`;
          const contentText = stonePlan
            ? ` Stone 计划注入 ${stonePlan.injectedFeelings} 条记忆、${stonePlan.rules.length} 条规则（${stonePlan.contentBytes} bytes）。`
            : "";
          const budgetText = ` 预算估算 ${budget.estimatedSurfaceTokens} tokens；${budget.contextWindowTokens ? `配置上限 ${budget.contextWindowTokens}` : "模型上限/输出预留尚未提供，不能承诺一定可提交"}。`;
          const blockerText = combinedBlockers.length
            ? ` 当前有阻断：${combinedBlockers.map(item => item.message).join("；")}。`
            : "";
          return {
            kind: "error",
            text: `${archiveText} ${rangeText}${contentText}${budgetText}${blockerText} DSH Surface Replace 写回尚未实现，本次没有重建模型上下文。`,
          };
        } finally { await rm(directory, { recursive: true, force: true }); }
      } catch (error) {
        if (signal.aborted) return { kind: "error", text: "重建已取消。" };
        return { kind: "error", text: `DSH 重建未执行：${cliFailure(error)}` };
      }
    },
  };
}
