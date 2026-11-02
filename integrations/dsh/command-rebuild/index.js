// DSH host plugin. Registration follows dsh-command-compact 0.2.1-rc.4.
import { createStoneRebuildBackend } from "./stone-backend.js";
import { installDshArchiveCapture } from "./archive-capture.js";

export const name = "stone-memory-command-rebuild";
export const inject = ["commands"];

export function dshMcpIdentityText(context) {
  const sessionId = context?.agent?.session?.id;
  if (!sessionId) return "";
  return `Stone Memory MCP caller identity: provider is dsh and the current DSH session ID is ${JSON.stringify(sessionId)}. Pass this exact ID as thread to every Stone MCP tool that accepts thread, and as thread with provider \"dsh\" when binding. Do not reuse an ID from another conversation. Use /rebuild, not the MCP rebuild tools, for DSH context rebuilding.`;
}

export function installDshMcpIdentity(ctx) {
  if (typeof ctx.inject !== "function") return;
  ctx.inject(["systemPrompt"], scoped => {
    scoped.systemPrompt.context({
      name: "stone-memory:dsh-session",
      order: scoped.systemPrompt.getContextOrder("TEAM_IDENTITY"),
      interpolate: false,
      text: dshMcpIdentityText,
    });
  });
}

export function apply(ctx, config = {}) {
  installDshArchiveCapture(ctx, config);
  installDshMcpIdentity(ctx);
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
