#!/usr/bin/env node
/**
 * stmem sync — 按来源游标增量同步线程新消息到 archive/full
 * 用法: stmem sync [--memory <id>] [--binding <binding-id>] [--source <DSH逻辑快照>]
 *
 * 正常追加只读取游标之后的 JSONL；线程 rebuild、替换或缩小时，自动执行
 * 一次全量幂等校验，再建立新游标。
 */
const fs = require("fs");
const path = require("path");
const { ingestMessages, ingestRecords, stripCodexForkSnapshot } = require("../src/services/thread-ingest");
const { readThreadDelta, commitThreadCursor } = require("../src/services/thread-sync-cursor");
const { readDshSnapshotDelta } = require("../src/services/dsh-sync-source");
const { findThreadSessionFile } = require("../src/lib/thread-session-file");
const { watcherBinding, bindingCursorFile } = require("../src/services/watcher-bindings");

const { getCfg, getThreadDir } = require("../src/config");
const { MemoryStore } = require("../src/storage/memory-store");
const { FullArchive } = require("../src/services/memory-archive");

const syncArgs = process.argv.slice(2);
const { resolveMemoryArg } = require("../src/lib/memory-cli");
let tid;
try { tid = resolveMemoryArg(syncArgs, { allowDefault: false }); }
catch (error) { console.error(error.message); process.exit(1); }

const threadDir = getThreadDir(tid);
const bindingIdx = syncArgs.indexOf("--binding");
const bindingId = bindingIdx >= 0 ? syncArgs[bindingIdx + 1] : null;
const sourceIdx = syncArgs.indexOf("--source");
const sourceFile = sourceIdx >= 0 ? syncArgs[sourceIdx + 1] : null;
let binding = null;
try { if (bindingId) binding = watcherBinding(tid, bindingId); }
catch (error) { console.error(error.message); process.exit(1); }
const sessionDir = binding?.sessionRoot || getCfg("sessionDir", tid);
if (!sessionDir) { console.error("请先为记忆体配置 Binding"); process.exit(1); }
const externalThreadId = binding?.externalThreadId || getCfg("externalThreadId", tid, tid);
const memoryDir = path.join(threadDir, "memory");
const syncFile = binding ? bindingCursorFile(tid, binding) : path.join(threadDir, ".sync-state.json");

if (binding?.provider === "dsh") {
  if (!sourceFile) {
    console.error("DSH 实时同步需要宿主通过 --source 传入 sessionQuery.readSession() 的逻辑快照");
    process.exit(1);
  }
  let delta;
  try { delta = readDshSnapshotDelta(path.resolve(sourceFile), syncFile, externalThreadId); }
  catch (error) { console.error(error.message); process.exit(1); }
  if (!delta.records.length) {
    commitThreadCursor(syncFile, delta.nextState);
    console.log("已是最新");
    process.exit(0);
  }
  const store = new MemoryStore({ memoryDir, threadId: tid });
  let result;
  try {
    result = ingestRecords(delta.records, {
      memoryStore: store,
      fullDir: path.join(memoryDir, "archive", "full"),
      format: "dsh",
      messageOptions: { bindingId },
    });
  } finally { store.close(); }
  commitThreadCursor(syncFile, delta.nextState);
  console.log(`同步完成: ${delta.mode} 读取 ${delta.records.length} 个 DSH 逻辑事件，archive +${result.imported} 条，full +${result.fullBacked} 条（${result.dates} 天）`);
  process.exit(0);
}

if (sourceFile) {
  console.error("--source 逻辑快照目前只用于 DSH Binding");
  process.exit(1);
}

const threadFile = binding?.threadFile || findThreadSessionFile(sessionDir, externalThreadId);
if (!threadFile) {
  console.log(`线程文件不存在：无法在 ${sessionDir} 中递归找到 Binding ${externalThreadId}。请修改线程文件目录或检查文件是否存在`);
  process.exit(1);
}

const previousState = (() => { try { return JSON.parse(fs.readFileSync(syncFile, "utf8")); } catch { return null; } })();
const delta = readThreadDelta(threadFile, syncFile);
if (!delta.messages.length) {
  if (delta.nextState) commitThreadCursor(syncFile, delta.nextState);
  console.log(delta.mode === "unchanged" ? "已是最新" : "线程文件暂无完整的新消息");
  process.exit(0);
}

// 统一 ingest 服务负责格式解析、北京时间分日、稳定哈希去重和乱序重排。
const sourceChanged = previousState?.file && path.resolve(previousState.file) !== path.resolve(threadFile);
const prepared = sourceChanged ? stripCodexForkSnapshot(delta.messages) : { messages: delta.messages, skipped: 0 };
const store = new MemoryStore({ memoryDir, threadId: tid });
const ingestResult = ingestMessages(prepared.messages, { memoryStore: store });
store.close();
const fullBacked = new FullArchive(memoryDir).archiveNewFullBatch(prepared.messages);
commitThreadCursor(syncFile, delta.nextState);
const total = ingestResult.imported;

const skipped = prepared.skipped ? `，跳过后继文件的继承前缀 ${prepared.skipped} 条` : "";
console.log(`同步完成: ${delta.mode} 读取 ${delta.bytesRead} bytes，archive +${total} 条，full +${fullBacked} 条（${ingestResult.dates} 天）${skipped}`);
