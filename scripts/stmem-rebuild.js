#!/usr/bin/env node
/**
 * stmem rebuild — 按 runtime 分流到对应 rebuild 脚本
 */
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { resolveMemoryArg } = require("../src/lib/memory-cli");
const { getRebuildStrategy, resolveRebuildRuntime } = require("../src/services/rebuild-strategy");

function valueAfter(args, flag) {
  const index = args.indexOf(flag);
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : null;
}

function readPlan(planFile) {
  if (!planFile) return {};
  return JSON.parse(fs.readFileSync(planFile, "utf8"));
}

function resolveRebuildBinding(memoryId, id) {
  if (!id) return null;
  const { getConfiguredBinding, resolveBindingSource } = require("../src/services/memory-binding-config");
  const binding = getConfiguredBinding(memoryId, id);
  const resolved = resolveBindingSource(binding);
  if (!resolved) throw new Error(`Binding 持久化来源已失效：${binding.externalThreadId}`);
  return { ...binding, ...resolved };
}

function requestFromArgs(args, threadId, getCfg) {
  const plan = readPlan(valueAfter(args, "--plan"));
  // An explicit full request (including an unchecked watermark) is already
  // frozen by Web/MCP. Only fill defaults for omitted CLI dimensions.
  const complete = ["--window", "--tool-pairs", "--summary-limit", "--min-importance"].every(k => args.includes(k));
  const saved = complete ? null : require("../src/services/injection-policy").savedPolicy(threadId,valueAfter(args,"--binding"));
  const { normalizeRebuildRequest } = require("../src/services/rebuild-request");
  return { threadId, ...(plan.trimFingerprint !== undefined ? { trimFingerprint: plan.trimFingerprint } : {}), ...normalizeRebuildRequest({
    threadId,
    bindingId: valueAfter(args, "--binding") || "",
    window: valueAfter(args, "--window") ?? saved?.windowDays ?? getCfg("windowDays", threadId, 1),
    toolPairs: valueAfter(args, "--tool-pairs") ?? saved?.toolPairs ?? getCfg("keepToolPairs", threadId, 15),
    summaryLimit: valueAfter(args, "--summary-limit") ?? saved?.summaryLimit ?? 0,
    minImportance: valueAfter(args, "--min-importance") ?? saved?.minImportance ?? 0,
    watermark: args.includes("--watermark") || (!args.includes("--window") && saved?.watermark === true),
    trigger: valueAfter(args, "--trigger") || "cli",
    excludedMessages: plan.excludedMessages || [],
    excludedTools: plan.excludedTools || [],
  }, { trigger: "cli" }) };
}

function runRuntimeRebuild(request) {
  if (request.apply && request.trimFingerprint !== undefined) {
    return require('../src/services/trim-plan').guarded(request,request.binding,scope=>runResolvedRebuild(request,scope));
  }
  return runResolvedRebuild(request);
}

function runResolvedRebuild({ runtime, threadId, summary, context, trim, trigger, planFile = "", apply = false, binding = null }, scope = null) {
  const strategy = getRebuildStrategy(runtime);
  if (strategy.hostManaged) throw new Error("DSH rebuild 必须从目标桌面会话内执行 /rebuild，由宿主 Session API 提交；stmem 不会直接改写 DSH generation");
  let trimmed;
  if (apply && planFile) {
    const { permanentlyTrimThread } = require("../src/services/rebuild-workbench");
    trimmed = permanentlyTrimThread(threadId, trim, binding);
    if (scope) scope.target = require('../src/services/trim-plan').fileHash(scope.file);
    console.log(`[stmem] permanent trim: messages=${trimmed.removedMessages}, tools=${trimmed.removedTools}, archive=${trimmed.archiveMessages}, full=${trimmed.fullRecords}`);
  }
  const script = path.join(__dirname, strategy.script);
  const spawnArgs = [script, "--thread", threadId];
  if (apply) spawnArgs.push("--apply");
  if (context.windowDays) spawnArgs.push("--window", String(context.windowDays));
  spawnArgs.push("--tool-pairs", String(context.toolPairs));
  if (planFile) spawnArgs.push("--plan", String(planFile));
  if (context.mode === "watermark") spawnArgs.push("--watermark");
  spawnArgs.push("--summary-limit", String(summary.limit));
  spawnArgs.push("--min-importance", String(summary.minImportance));
  if (trigger) spawnArgs.push("--trigger", String(trigger));
  console.log(`[stmem] ${runtime} rebuild ${threadId}, window=${context.windowDays}, pairs=${context.toolPairs}${context.mode === "watermark" ? ", watermark" : ""}...`);
  const env = binding ? {
    ...process.env,
    STMEM_REBUILD_PROVIDER: binding.provider,
    STMEM_REBUILD_BINDING_ID: binding.id,
    STMEM_REBUILD_EXTERNAL_THREAD_ID: binding.externalThreadId,
    STMEM_REBUILD_SESSION_ROOT: binding.sessionRoot,
    STMEM_REBUILD_THREAD_FILE: binding.resolvedThreadFile,
  } : process.env;
  const result = spawnSync(process.execPath, spawnArgs, { stdio: scope ? ["ignore","pipe","inherit"] : "inherit", encoding:"utf8", maxBuffer:32*1024*1024, cwd: path.dirname(__dirname), env });
  if (result.error) {
    console.error(result.error.message);
    return 1;
  }
  if (scope && result.status===0) {
    const integrity = require('../src/services/trim-plan').verify(threadId,binding,scope,result.stdout);
    console.log(JSON.stringify({trimmed,backupVerified:true,integrity}));
    if (!integrity.healthy) return 1;
  }
  return Number.isInteger(result.status) ? result.status : 1;
}

function runQueuedRequest(row) {
  let planDir = null;
  try {
    let planFile = "";
    if (row.trim.excludedMessages.length || row.trim.excludedTools.length) {
      planDir = fs.mkdtempSync(path.join(os.tmpdir(), "stmem-rebuild-queued-"));
      planFile = path.join(planDir, "plan.json");
      fs.writeFileSync(planFile, JSON.stringify({
        excludedMessages: row.trim.excludedMessages,
        excludedTools: row.trim.excludedTools,
      }), { encoding: "utf8", mode: 0o600 });
    }
    let binding = null;
    if (row.bindingId) {
      try { binding = resolveRebuildBinding(row.threadId, row.bindingId); }
      catch (error) {
        console.error(`[stmem] 排队重建的目标窗口不可用（${row.bindingId}）：${error.message}`);
        return 1;
      }
    }
    const runtime = resolveRebuildRuntime({ binding, configuredRuntime: require("../src/config").getCfg("runtime", row.threadId) });
    return runRuntimeRebuild({ ...row, runtime, planFile, apply: true, binding });
  } catch (error) {
    console.error(`[stmem] queued rebuild failed: ${error.message}`);
    return 1;
  } finally {
    if (planDir) fs.rmSync(planDir, { recursive: true, force: true });
  }
}

function main() {
  const args = process.argv.slice(3);
  const {
    enqueueRebuild,
    removeQueuedRebuild,
    discardQueuedRebuild,
    claimQueuedRebuilds,
    finishQueuedRebuildClaim,
  } = require("../src/services/rebuild-queue");
  if (args.includes("--run-pending")) {
    // bin/stmem 通过 require 进入本脚本时，进程命令行仍显示 bin/stmem；
    // 使用真实入口文件名识别锁持有者，避免长时间 rebuild 被误判为陈旧锁。
    const claim = claimQueuedRebuilds(undefined, { marker: path.basename(process.argv[1] || "stmem") });
    if (!claim.acquired) {
      console.log("[stmem] pending rebuild consumer already running; skipped");
      return;
    }
    try {
      if (!claim.rows.length) {
        console.log("[stmem] no pending rebuilds");
        return;
      }
      let failed = false;
      let deferred = 0;
      const mcpStartup = args.includes("--mcp-startup");
      const selectedThread = valueAfter(args, "--memory") || valueAfter(args, "--thread");
      const { getCfg } = require("../src/config");
      for (const row of claim.rows) {
        if (selectedThread && row.threadId !== selectedThread) continue;
        let queuedRuntime = getCfg("runtime", row.threadId);
        if (row.bindingId) {
          try { queuedRuntime = require("../src/services/memory-binding-config").getConfiguredBinding(row.threadId, row.bindingId).provider; }
          catch { /* runQueuedRequest below reports the actionable Binding error */ }
        }
        let strategy;
        try { strategy = getRebuildStrategy(queuedRuntime); }
        catch (error) { console.error(error.message); failed = true; continue; }
        if (mcpStartup && strategy.deferAtMcpStartup) {
          deferred++;
          console.log(`[stmem] deferred Codex rebuild ${row.threadId}: stop bridge/app-server, run stmem rebuild --run-pending --thread ${row.threadId}, then start bridge`);
          continue;
        }
        const status = runQueuedRequest(row);
        if (status === 0) removeQueuedRebuild(row.threadId, claim.processingFile, row);
        else failed = true;
      }
      if (deferred) console.log(`[stmem] ${deferred} Codex rebuild(s) retained for safe stopped-bridge consumption`);
      if (failed) process.exitCode = 1;
    } finally {
      finishQueuedRebuildClaim(claim);
    }
    return;
  }
  const apply = args.includes("--apply");
  const threadId = resolveMemoryArg(args, { allowDefault: false });
  const { getCfg } = require("../src/config");
  const bindingId = valueAfter(args, "--binding");
  const binding = resolveRebuildBinding(threadId, bindingId);
  const runtime = resolveRebuildRuntime({ runtime: valueAfter(args, "--runtime") ?? undefined, binding, configuredRuntime: getCfg("runtime", threadId) });
  const strategy = getRebuildStrategy(runtime);
  if (args.includes("--dsh-host-plan")) {
    if (!strategy.hostManaged || !binding || binding.provider !== "dsh") throw new Error("--dsh-host-plan 只接受明确的 DSH Binding");
    const saved = require("../src/services/injection-policy").savedPolicy(threadId,binding.id);
    const result = require("../src/services/dsh-rebuild-plan").buildDshMemoryPlan(threadId, {
      cutoffDate: valueAfter(args, "--cutoff"),
      summaryLimit: valueAfter(args, "--summary-limit") ?? saved?.summaryLimit ?? 0,
      minImportance: valueAfter(args, "--min-importance") ?? saved?.minImportance ?? 0,
    });
    console.log(JSON.stringify({ ...result, bindingId: binding.id, externalThreadId: binding.externalThreadId }, null, 2));
    return;
  }
  if (args.includes("--queue")) {
    if (!strategy.supportsQueue) {
      console.error(`${runtime} 不支持 rebuild queue${runtime === "codex" ? "：请使用 --apply，并在成功后立即完全重启 Codex/app-server" : ""}`);
      process.exit(1);
    }
    const row = requestFromArgs(args, threadId, getCfg);
    const request = row.trimFingerprint === undefined ? enqueueRebuild(row) :
      require('../src/services/trim-plan').guarded(row,binding,()=>enqueueRebuild(row));
    console.log(JSON.stringify({ queued: true, ...request }, null, 2));
    return;
  }
  if (args.includes("--check") || args.includes("--repair")) {
    const { checkThreadIntegrity, repairThreadIntegrity } = require("../src/services/rebuild-workbench");
    const result = args.includes("--repair") ? repairThreadIntegrity(threadId, binding) : checkThreadIntegrity(threadId, binding);
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  const request = requestFromArgs(args, threadId, getCfg);
  if (apply) {
    const targetSessionId = binding?.externalThreadId || getCfg("externalThreadId", threadId, threadId);
    const { isUnsafeActiveClaudeApply } = require("../src/services/rebuild-request");
    if (isUnsafeActiveClaudeApply(runtime, process.env, { targetSessionId })) {
      console.error("检测到当前命令运行在 Claude Code 活动会话内，禁止同步 rebuild --apply：这会在工具结果返回前替换线程文件并破坏 UUID 链。请使用 stmem_memory_rebuild，或改用 stmem rebuild --queue 后重载 Claude Code。");
      process.exit(1);
    }
    if (strategy.requiresInteractiveQueue && request.trigger !== "cli") {
      console.error("Claude Code 的 Web/MCP 重建必须使用 --queue，以避免 UUID 链断裂");
      process.exit(1);
    }
    // apply 是同步写入，不借道队列。Codex 应用前清除该线程遗留任务，
    // 避免旧请求在后续 MCP 启动时复活并再次替换线程文件。
    if (strategy.discardQueueBeforeApply && request.trimFingerprint === undefined) discardQueuedRebuild(threadId);
    const status = runRuntimeRebuild({ ...request, runtime, planFile: valueAfter(args, "--plan"), apply: true, binding });
    process.exit(status);
  }
  const status = runRuntimeRebuild({ ...request, runtime, planFile: valueAfter(args, "--plan"), apply: false, binding });
  process.exit(status);
}

main();
