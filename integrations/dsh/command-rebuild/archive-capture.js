import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";

const requireStone = createRequire(import.meta.url);
const { latestDshContextUsage } = requireStone("../../../src/lib/dsh-context-usage.js");
const { updateContextUsage } = requireStone("../../../src/services/rebuild-log.js");

function failureText(error) {
  return String(error?.stderr || error?.stdout || error?.message || error).trim()
    .replace(/^\[binding\]\s*/u, "") || "Stone Memory CLI 调用失败";
}

function runStone(executable, prefixArgs, args, signal) {
  return new Promise((resolve, reject) => {
    execFile(executable, [...prefixArgs, ...args], {
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
      windowsHide: true,
      signal,
    }, (error, stdout, stderr) => {
      if (!error) return resolve(stdout);
      error.stdout = stdout;
      error.stderr = stderr;
      reject(error);
    });
  });
}

function parseTarget(stdout) {
  try { return JSON.parse(stdout); }
  catch (error) { throw new Error("Stone Binding 解析返回了无法识别的结果", { cause: error }); }
}

export function logicalSnapshotText(snapshot, expectedSessionId) {
  if (!snapshot?.session || snapshot.session.id !== expectedSessionId) {
    throw new Error("DSH sessionQuery 返回了错误的 session header");
  }
  const events = Array.isArray(snapshot.events) ? snapshot.events : [];
  return [snapshot.session, ...events].map(row => JSON.stringify(row)).join("\n") + "\n";
}

export function createStoneArchiveBackend(config = {}) {
  const executable = String(config.stmemBin || process.env.STMEM_BIN || "stmem");
  const prefixArgs = Array.isArray(config.stmemArgs) ? config.stmemArgs.map(String) : [];
  const run = config.runCli || ((args, signal) => runStone(executable, prefixArgs, args, signal));
  const targetCache = new Map();
  const configuredCacheMs = Number(config.bindingCacheMs);
  const cacheMs = Number.isFinite(configuredCacheMs) && configuredCacheMs >= 0
    ? configuredCacheMs
    : 5_000;

  async function resolveTarget(sessionId, signal) {
    const cached = targetCache.get(sessionId);
    if (cached && cached.expiresAt > Date.now()) return cached.value;
    let value;
    try {
      value = parseTarget(await run([
        "binding", "resolve", "--provider", "dsh", "--external-thread", sessionId,
      ], signal));
    } catch (error) {
      const detail = failureText(error);
      if (!detail.includes("尚未绑定 Stone Memory")) throw error;
      value = null;
    }
    targetCache.set(sessionId, { value, expiresAt: Date.now() + cacheMs });
    return value;
  }

  return {
    invalidate(sessionId) { targetCache.delete(sessionId); },
    async syncSnapshot(sessionId, snapshot, signal = new AbortController().signal, options = {}) {
      const target = options.target || await resolveTarget(sessionId, signal);
      if (!target) return { status: "unbound" };
      const usage = latestDshContextUsage(snapshot);
      if (usage) updateContextUsage(target.memoryId, { ...usage, bindingId: target.bindingId });
      if (!options.force) {
        if (target.binding?.enabled === false || target.binding?.mode === "import_only") return { status: "disabled" };
        if (target.archiveSyncEnabled === false) return { status: "automation-off" };
      }
      const directory = await mkdtemp(join(tmpdir(), "stone-memory-dsh-sync-"));
      try {
        const source = join(directory, "session.jsonl");
        await writeFile(source, logicalSnapshotText(snapshot, sessionId), { encoding: "utf8", mode: 0o600 });
        const output = await run([
          "sync", "--memory", target.memoryId, "--binding", target.bindingId, "--source", source,
        ], signal);
        return { status: "synced", output: String(output || "").trim(), target };
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
  };
}

/** Honcho-style durable capture: events schedule work; a trusted full snapshot
 * is re-read before each sync, and Stone owns the committed seq cursor. */
export function createDshArchiveCapture({ readSession, syncSnapshot, onError, debounceMs = 1_000 }) {
  const states = new Map();
  let disposed = false;

  function stateOf(sessionId) {
    if (!states.has(sessionId)) states.set(sessionId, { dirty: false, timer: null, inflight: null });
    return states.get(sessionId);
  }

  async function run(sessionId) {
    const state = stateOf(sessionId);
    if (state.inflight) return state.inflight;
    state.inflight = (async () => {
      while (state.dirty) {
        state.dirty = false;
        try {
          const snapshot = await readSession(sessionId);
          await syncSnapshot(sessionId, snapshot);
        } catch (error) {
          // Keep the session dirty. The next event, turn boundary, explicit
          // flush, or disposal gets another attempt without advancing Stone's
          // committed cursor. Do not spin immediately on a persistent error.
          state.dirty = true;
          onError?.(sessionId, error);
          break;
        }
      }
    })().finally(() => { state.inflight = null; });
    return state.inflight;
  }

  return {
    schedule(sessionId, delay = debounceMs) {
      if (disposed || !sessionId) return;
      const state = stateOf(sessionId);
      state.dirty = true;
      if (state.timer) clearTimeout(state.timer);
      state.timer = setTimeout(() => {
        state.timer = null;
        void run(sessionId);
      }, Math.max(0, delay));
    },
    async flush(sessionId) {
      if (!sessionId) return;
      const state = stateOf(sessionId);
      if (state.timer) { clearTimeout(state.timer); state.timer = null; }
      await run(sessionId);
    },
    async forget(sessionId) {
      await this.flush(sessionId);
      states.delete(sessionId);
    },
    async dispose() {
      for (const state of states.values()) {
        if (state.timer) { clearTimeout(state.timer); state.timer = null; }
      }
      await Promise.allSettled([...states.keys()].map(sessionId => run(sessionId)));
      disposed = true;
      states.clear();
    },
  };
}

export function installDshArchiveCapture(ctx, config = {}) {
  if (typeof ctx.inject !== "function") return;
  ctx.inject(["sessionQuery"], scoped => {
    const query = scoped.sessionQuery;
    const backend = createStoneArchiveBackend(config);
    const capture = createDshArchiveCapture({
      readSession: sessionId => query.readSession(sessionId),
      syncSnapshot: (sessionId, snapshot) => backend.syncSnapshot(sessionId, snapshot),
      debounceMs: config.archiveDebounceMs,
      onError(sessionId, error) {
        const detail = failureText(error);
        console.error(`[stone-memory] DSH session ${sessionId} 实时归档失败：${detail}`);
      },
    });
    const disposers = [];
    const on = (...args) => {
      const dispose = scoped.on?.(...args);
      if (typeof dispose === "function") disposers.push(dispose);
    };
    on("session/event", (session) => capture.schedule(session?.id));
    on("session/created", (session) => capture.schedule(session?.id, 0));
    on("session/disposed", (session) => { void capture.forget(session?.id); });
    on("agent/turn-stopping", async payload => { await capture.flush(payload?.agent?.session?.id); });
    // rc.5 makes listSessions cancellable. Abort this startup backfill with the
    // plugin scope so a short-lived command (for example `dsh web --help`)
    // cannot finish the query after Cordis has already deactivated services.
    const startupBackfill = new AbortController();
    void query.listSessions(startupBackfill.signal).then(records => {
      if (startupBackfill.signal.aborted) return;
      for (const record of records) if (record.live) capture.schedule(record.header.id, 0);
    }).catch(error => {
      if (!startupBackfill.signal.aborted) {
        console.error(`[stone-memory] DSH 启动补账失败：${failureText(error)}`);
      }
    });
    const dispose = async () => {
      startupBackfill.abort();
      for (const stop of disposers.splice(0)) stop();
      await capture.dispose();
    };
    if (typeof scoped.effect === "function") scoped.effect(() => dispose);
  });
}
