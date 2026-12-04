// DSH host plugin; package peers pin the runtime API verified by the smoke test.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createStoneRebuildBackend } from "./stone-backend.js";
import { installDshArchiveCapture } from "./archive-capture.js";

export const name = "stone-memory-command-rebuild";
export const inject = ["commands"];
const requireStone = createRequire(import.meta.url);
const { Registry } = requireStone("../../../src/mcp/registry.js");
const { loadModuleProviders } = requireStone("../../../src/mcp/module-provider-loader.js");
const { resolveCurrentBinding } = requireStone("../../../src/services/developer-module-mcp-config.js");
const { moduleIdsForMemory } = requireStone("../../../src/services/developer-module-mcp-config.js");
const { readPolicy, known } = requireStone("../../../src/mcp/dsh-tool-policy.js");
const { readContext } = requireStone("../../../src/mcp/dsh-session-context.js");
const STMEM_CLI = fileURLToPath(new URL("../../../bin/stmem", import.meta.url));

function installDshToolSettings(ctx) {
  if (typeof ctx.inject !== "function") return;
  ctx.inject(["connection"], scoped => scoped.effect(() => scoped.connection.fetch.register({
    path: "/api/stone-tools",
    methods: ["GET", "POST"],
    requestBody: "buffered",
    async fetch(request) {
      const response = (body, status = 200) => new Response(JSON.stringify(body), {
        status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
      });
      if (request.method === "GET") return response({ tools: [...known], allowedTools: readPolicy() });
      const origin = request.headers.get("origin");
      const host = request.headers.get("host");
      let sameOrigin = false;
      try {
        const parsed = new URL(origin);
        sameOrigin = ["http:", "https:"].includes(parsed.protocol) && parsed.host === host && !parsed.username && !parsed.password;
      } catch {}
      if (!sameOrigin) return response({ error: "Invalid origin" }, 403);
      try {
        const body = await request.json();
        const result = spawnSync(process.execPath, [STMEM_CLI, "dsh", "tools", "--apply"], {
          input: JSON.stringify({ allowedTools: body.allowedTools }), encoding: "utf8", maxBuffer: 65536,
        });
        if (result.status !== 0) return response({ error: "Invalid tool selection" }, 400);
        return response(JSON.parse(result.stdout));
      } catch { return response({ error: "Invalid tool selection" }, 400); }
    },
  }), "stone-memory-tool-settings"));
}

function moduleToolsForSession(sessionId) {
  const session = resolveCurrentBinding({
    STMEM_CURRENT_THREAD_ID: sessionId,
    CODEX_THREAD_ID: "",
    CLAUDE_CODE_SESSION_ID: "",
  });
  if (!session || session.binding.provider !== "dsh") return null;
  const registry = new Registry();
  loadModuleProviders(registry, { session });
  return registry;
}

export function installDshMemoryModules(ctx) {
  if (typeof ctx.inject !== "function") return;
  ctx.inject(["agents"], scoped => {
    const installs = new WeakMap();
    const agents = new Set();
    const install = agent => {
      if (!agent?.ctx || !agent.session?.id || installs.has(agent)) return;
      const registry = moduleToolsForSession(agent.session.id);
      if (!registry) return;
      const session = resolveCurrentBinding({ STMEM_CURRENT_THREAD_ID: agent.session.id, CODEX_THREAD_ID: "", CLAUDE_CODE_SESSION_ID: "" });
      const signature = JSON.stringify({ bindingId: session.bindingId, modules: moduleIdsForMemory(session.memoryId).sort() });
      const fiber = agent.ctx.inject(["tools"], toolCtx => {
        toolCtx.effect(function* () {
          for (const tool of registry.list()) {
            yield toolCtx.tools.register({
              name: tool.name,
              description: tool.description,
              parameters: tool.inputSchema,
              output: {
                schema: { type: "object", additionalProperties: false, required: ["text"], properties: { text: { type: "string" } } },
                render: (_args, value) => [{ type: "text", text: value.text }],
              },
              isConcurrencySafe: () => tool.annotations?.readOnlyHint === true,
              async execute(args, exec) {
                const result = await registry.call(tool.name, args, { signal: exec.signal });
                const text = (result.content || []).filter(item => item.type === "text").map(item => item.text).join("\n");
                if (result.isError) throw new Error(text || "Stone module tool failed");
                return { text };
              },
            });
          }
        }, "stone-memory-session-modules lifecycle");
      });
      installs.set(agent, { fiber, signature });
    };
    const remove = async agent => {
      const entry = installs.get(agent);
      if (!entry) return;
      installs.delete(agent);
      await entry.fiber.dispose();
    };
    let reconciling = false;
    const reconcile = async () => {
      if (reconciling) return;
      reconciling = true;
      try {
        for (const agent of agents) {
          const session = agent.session?.id && resolveCurrentBinding({ STMEM_CURRENT_THREAD_ID: agent.session.id, CODEX_THREAD_ID: "", CLAUDE_CODE_SESSION_ID: "" });
          const signature = session?.binding?.provider === "dsh"
            ? JSON.stringify({ bindingId: session.bindingId, modules: moduleIdsForMemory(session.memoryId).sort() }) : null;
          if (installs.get(agent)?.signature === signature) continue;
          try { await remove(agent); install(agent); }
          catch (error) { scoped.logger.warn(`Stone Memory module refresh failed: ${String(error)}`); }
        }
      } finally { reconciling = false; }
    };
    scoped.on("agent/created", ({ agent }) => { agents.add(agent); install(agent); });
    scoped.on("agent/disposed", ({ agent }) => { agents.delete(agent); remove(agent).catch(error => scoped.logger.warn(String(error))); });
    for (const agent of scoped.agents.list()) { agents.add(agent); install(agent); }
    scoped.effect(() => {
      const timer = setInterval(() => { reconcile().catch(error => scoped.logger.warn(String(error))); }, 2000);
      return () => clearInterval(timer);
    });
  });
}

const DSH_DEEP_SEARCH_TOOL = "stone_memory_deep_search";
const DEEP_SEARCH_OPERATIONS = readFileSync(
  new URL("../../../operations/memory-subagent-operations.md", import.meta.url),
  "utf8",
).trim();

export function dshMcpIdentityText(context) {
  const sessionId = context?.agent?.session?.id;
  if (!sessionId) return "";
  return `Stone Memory MCP caller identity: provider is dsh and the current DSH session ID is ${JSON.stringify(sessionId)}. Normally pass this exact ID as thread to every Stone MCP tool that accepts thread, and as thread with provider \"dsh\" when binding. The only exception is a native Stone deep-search child: its task supplies the bound parent session as sourceThread, and it must pass sourceThread to stmem_memory_search because the temporary child session is not a Binding. Do not reuse any other ID. Use /rebuild, not the MCP rebuild tools, for DSH context rebuilding.`;
}

export function dshRebuiltContextText({ agent } = {}, { read = readContext, resolve = resolveCurrentBinding } = {}) {
  const session = agent?.session;
  if (!session?.id) return "";
  try {
    if (session.surface.nodes.some(seq =>
      session.deriveEventMessage(session.eventAt(seq))?.source?.kind === "stone-memory")) return "";
    const stored = read(session.id);
    if (!stored) return "";
    const current = resolve({ STMEM_CURRENT_THREAD_ID: session.id, CODEX_THREAD_ID: "", CLAUDE_CODE_SESSION_ID: "" });
    if (current?.binding?.provider !== "dsh" || current.memoryId !== stored.memoryId || current.bindingId !== stored.bindingId) return "";
    return stored.content;
  } catch { return ""; }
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
    scoped.systemPrompt.context({
      name: "stone-memory:rebuilt-context",
      order: scoped.systemPrompt.getContextOrder("TEAM_IDENTITY") + 1,
      interpolate: false,
      required: true,
      text: dshRebuiltContextText,
    });
  });
}

export function stoneDeepSearchPrompt(query, sourceThread) {
  return `${DEEP_SEARCH_OPERATIONS}

---

## 本次 DSH 原生执行约束

用户查询：${JSON.stringify(query)}
sourceThread：${JSON.stringify(sourceThread)}

你拥有的两项 Deep Search 工具与 Claude/Codex 子 Agent 使用同一套 Stone 实现：
- mcp__stmem__memory_keyword_search
- mcp__stmem__memory_archive_context

必须严格执行上面的 Step 1 → Step 2 → Step 3。每次工具调用都额外显式传 thread=sourceThread；不要使用你自己的临时子会话 ID。只允许调用这两项工具，不要调用 stmem_memory_search、stmem_memory_deep_search、写工具、shell 或文件工具。最多共调用 5 次工具，最终只返回叙事正文。`;
}

function terminalText(terminal) {
  return (terminal?.output || [])
    .filter(block => block?.type === "text" && typeof block.text === "string")
    .map(block => block.text.trim())
    .filter(Boolean)
    .join("\n\n")
    .trim();
}

function mountDshDeepSearch(scoped) {
  const active = new Set();
  const definition = {
      name: DSH_DEEP_SEARCH_TOOL,
      description: "在 DSH 当前进程内启动原生子 Agent，对当前 Stone Memory Binding 做最多五轮只读检索并返回第一人称叙事。DSH 中需要深度搜索记忆时使用本工具，不要调用 MCP 的 stmem_memory_deep_search。",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["query"],
        properties: {
          query: {
            type: "string",
            minLength: 1,
            description: "需要跨多条记忆、日期或事件发展过程深入回溯的自然语言问题。",
          },
        },
      },
      output: {
        schema: {
          type: "object",
          additionalProperties: false,
          required: ["text", "childSessionId"],
          properties: {
            text: { type: "string" },
            childSessionId: { type: "string" },
          },
        },
        render: (_args, value) => [{ type: "text", text: value.text }],
      },
      isConcurrencySafe: () => true,
      async execute(args, exec) {
        const query = String(args.query || "").trim();
        if (!query) throw new Error("Stone Memory deep search requires a query");
        const parent = exec.agent;
        if (!parent?.session?.id) throw new Error("Stone Memory deep search requires a calling DSH agent");

        const activation = await scoped.subagents.startActivation({
          provider: "spawn",
          label: "Stone Memory deep search",
          request: {
            parent,
            maxDepth: 1,
            prompt: [{
              type: "text",
              text: stoneDeepSearchPrompt(query, parent.session.id),
            }],
          },
          signal: exec.signal,
          delivery: "caller",
        });
        active.add(activation);
        const interrupt = () => {
          try {
            scoped.subagents.interrupt(activation.childId, { kind: "ancestor", agent: parent });
          } catch {}
        };
        exec.signal.addEventListener("abort", interrupt, { once: true });
        try {
          const terminal = await activation.result;
          const text = terminalText(terminal);
          if (terminal.stopReason !== "completed") {
            const detail = String(terminal.diagnostic || "").trim();
            throw new Error(`Stone Memory deep-search child ended with ${terminal.stopReason}${detail ? `: ${detail}` : ""}`);
          }
          if (!text) throw new Error("Stone Memory deep-search child returned no narrative");
          return { text, childSessionId: activation.childId };
        } finally {
          exec.signal.removeEventListener("abort", interrupt);
          active.delete(activation);
          await activation.dispose();
        }
      },
  };

  scoped.systemPrompt.section({
    name: "stone-memory:deep-search",
    order: scoped.systemPrompt.getSectionOrder("TOOL_SUBAGENT"),
    text: `在 DSH 中需要对 Stone Memory 做多轮深度搜索时，必须调用 \`${DSH_DEEP_SEARCH_TOOL}\`。不要调用 \`mcp__stmem__stmem_memory_deep_search\`；那个 MCP 入口只为 Claude/Codex 的外部执行器保留。普通单次关键词查询仍使用 \`mcp__stmem__stmem_memory_search\`。`,
  });

  scoped.effect(function* () {
    yield async () => { await Promise.allSettled([...active].map(activation => activation.dispose())); };
    yield scoped.tools.register(definition);
  }, "stone-memory-native-deep-search lifecycle");
}

export function installDshDeepSearch(ctx) {
  if (typeof ctx.inject !== "function") return;
  ctx.inject(["agents"], scoped => {
    const installs = new WeakMap();
    const install = agent => {
      if (!agent?.ctx || installs.has(agent)) return;
      const fiber = agent.ctx.inject(["tools", "subagents", "systemPrompt"], mountDshDeepSearch);
      installs.set(agent, fiber);
    };
    const remove = agent => {
      const fiber = installs.get(agent);
      if (!fiber) return;
      installs.delete(agent);
      fiber.dispose().catch(error => scoped.logger.warn(`Stone Memory deep-search tool cleanup failed: ${String(error)}`));
    };
    scoped.on("agent/created", ({ agent }) => install(agent));
    scoped.on("agent/disposed", ({ agent }) => remove(agent));
    for (const agent of scoped.agents.list()) install(agent);
  });
}

export function apply(ctx, config = {}) {
  installDshToolSettings(ctx);
  installDshArchiveCapture(ctx, config);
  installDshMcpIdentity(ctx);
  installDshDeepSearch(ctx);
  installDshMemoryModules(ctx);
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
