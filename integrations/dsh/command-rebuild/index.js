// DSH host plugin. Registration follows dsh-command-compact 0.2.1-rc.4.
import { createStoneRebuildBackend } from "./stone-backend.js";
import { installDshArchiveCapture } from "./archive-capture.js";

export const name = "stone-memory-command-rebuild";
export const inject = ["commands"];

export function apply(ctx, config = {}) {
  installDshArchiveCapture(ctx, config);
  const active = new Set();
  if (!ctx.get("stoneRebuild") && ctx.reflect?.provide) {
    ctx.reflect.provide("stoneRebuild", createStoneRebuildBackend(ctx, config));
  }
  const handler = invocation => {
    const operation = executeRebuild(ctx, invocation);
    active.add(operation);
    const retire = () => active.delete(operation);
    operation.then(retire, retire);
    return operation;
  };
  ctx.effect(function* () {
    yield async () => { await Promise.allSettled(active); };
    yield ctx.commands.register({
      definitionId: "stone-memory-dsh-command-rebuild",
      name: "rebuild",
      description: "按 Stone Memory 当前绑定记忆体的默认策略重建上下文",
      handler,
    });
  }, "stone-memory-command-rebuild lifecycle");
}

async function executeRebuild(ctx, invocation) {
  if (invocation.rawInput.trim()) return { kind: "error", text: "用法：/rebuild（无参数，使用 Stone Memory 默认策略）" };
  if (invocation.signal.aborted) return { kind: "error", text: "重建已取消。" };
  // This is the Stone-owned host service seam, not a shipped DSH service.
  // Its implementation must resolve the invocation's Binding and use stmem.
  const backend = ctx.get("stoneRebuild");
  if (!backend) return { kind: "error", text: "/rebuild 命令已注册，Stone Memory 重建后端尚未接通。" };
  return backend.rebuildDefault({
    runtime: "dsh",
    agent: invocation.agent,
    signal: invocation.signal,
    sourceCommandId: invocation.commandId,
  });
}
