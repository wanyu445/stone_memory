/**
 * 线程重建共享逻辑 — Claude Code / Codex 双格式复用
 *
 * 提供:
 *   - 时间解析 (中文自然语言 → UTC)
 *   - 分层 feelings 加载 (月 > 周 > 日)
 *   - 锚点配置 + 片段窗口计算
 *   - 记忆块构建 (按日期连续性切分)
 *   - 窗口分界计算
 */
const fs = require("fs");
const path = require("path");
const os = require("os");
const { readFeelings, readMessages } = require("../storage/memory-reader");

// 文件路径由调用方传入，不再硬编码

// ---- 中文数字 → int ----

function cn2int(s) {
  if (!s) return null;
  const d = { 零:0,〇:0,一:1,二:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,两:2 };
  s = s.replace(/[分秒]$/, "");
  if (s === "半") return 30;
  let m = s.match(/^([零〇一二三四五六七八九两])?十([零〇一二三四五六七八九两])?$/);
  if (m) return (m[1] ? d[m[1]] : 1) * 10 + (m[2] ? d[m[2]] : 0);
  m = s.match(/^([零〇一二三四五六七八九两])$/);
  if (m) return d[m[1]];
  if (/^[零〇一二三四五六七八九两]+$/.test(s)) {
    return Number([...s].map(character => d[character]).join(""));
  }
  m = s.match(/^(\d+)/);
  if (m) return parseInt(m[1]);
  return null;
}

function parseFeelingTime(content) {
  const dm = content.match(/^(\d+)月(\d+)日/);
  if (!dm) return null;
  const cy = new Date().getFullYear(); const cm = new Date().getMonth() + 1;
  const year = parseInt(dm[1]) > cm + 1 ? cy - 1 : cy;
  const date = `${year}-${dm[1].padStart(2,"0")}-${dm[2].padStart(2,"0")}`;
  const afterDate = content.slice(content.indexOf("日") + 1);
  const timeDesc = afterDate.split(/[。.]/).filter(Boolean)[0]?.replace(/^[，,]\s*/, "").trim() || "";
  const periods = [[/^凌晨/,0],[/^通宵/,0],[/^半夜/,0],[/^午夜/,0],[/^将近午夜/,0],[/^早上/,0],[/^上午/,0],[/^中午/,0],[/^下午/,12],[/^傍晚/,12],[/^晚上/,12],[/^深夜/,12]];
  let periodOffset = 0, periodName = "";
  for (const [re, off] of periods) { if (re.test(timeDesc)) { periodOffset = off; periodName = re.source.slice(1); break; } }
  let hour = null, minute = 0;
  const dotIdx = timeDesc.indexOf("点");
  if (dotIdx > 0) {
    let hStart = dotIdx - 1;
    while (hStart >= 0 && /[零〇一二三四五六七八九两十\d]/.test(timeDesc[hStart])) hStart--;
    hStart++;
    hour = cn2int(timeDesc.slice(hStart, dotIdx));
    const after = timeDesc.slice(dotIdx + 1);
    if (after.startsWith("半")) minute = 30;
    else if (after && after[0] !== "多") { const m = cn2int(after); if (m !== null && m < 60) minute = m; }
  }
  if (hour !== null) {
    if (periodName === "中午" && hour === 12) hour = 12;
    else if (periodName === "深夜" && hour === 12) hour = 0;
    else if (periodName === "深夜" && hour <= 5) hour = hour;
    else if (periodOffset === 12 && hour === 12) hour = 0;
    else if (periodOffset === 12) hour += 12;
  } else {
    const defs = { 凌晨:2,通宵:4,半夜:0,午夜:0,将近午夜:23,早上:8,上午:10,中午:12,下午:15,傍晚:18,晚上:20,深夜:23 };
    for (const [k,v] of Object.entries(defs)) if (timeDesc.includes(k)) { hour = v; break; }
  }
  if (hour !== null && hour >= 24) hour -= 24;
  return { date, timeDesc, hour, minute };
}

function feelingToUtc(f) {
  if (f.hour === null || f.hour === undefined) return null;
  return new Date(`${f.date}T${String(f.hour).padStart(2,"0")}:${String(f.minute||0).padStart(2,"0")}:00.000+08:00`).toISOString();
}

// ---- 分层加载 ----

function loadRetainConfig(retainConfigPath) {
  try {
    const config = JSON.parse(fs.readFileSync(retainConfigPath, "utf8"));
    config.retain = Object.fromEntries(Object.entries(config.retain || {})
      .filter(([, value]) => value?.anchor !== false));
    return config;
  }
  catch { return { retain: {} }; }
}

function normalizeFeeling(r) {
    const parsed = parseFeelingTime(r.content) || {};
    const event = r.eventTime ? new Date(r.eventTime) : null;
    const localEvent = event && !isNaN(event.getTime()) ? new Date(event.getTime() + 8 * 3600 * 1000) : null;
    const hour = localEvent ? localEvent.getUTCHours() : parsed.hour;
    const minute = localEvent ? localEvent.getUTCMinutes() : parsed.minute;
    const time = { date: r.sourceDate || parsed.date, hour, minute };
    return {
      id: r.id,
      content: r.content,
      importance: Number(r.importance) || 0,
      summaryMode: r.summaryMode,
      date: time.date,
      hour,
      minute,
      utcTime: feelingToUtc(time),
      retainOriginal: false,
    };
}

function loadInjectableFeelings(memoryDir, threadId, { quiet = false } = {}) {
  const feelings = readFeelings(memoryDir, { threadId, forInjection: true }).map(normalizeFeeling);
  if (!quiet) console.log(`[rebuilder] sqlite: ${feelings.length} memories (daily/coarse; hidden excluded)`);
  return feelings;
}

/**
 * 原文锚点的唯一只读解析上下文。
 *
 * 摘要时间轴必须包含 hidden 摘要，否则 Web 与不同 runtime 可能为同一
 * 锚点找到不同的“下一条摘要”；消息则统一来自 SQLite archive 的纯角色
 * 对话，不能混入 Claude/Codex 线程里的工具或系统事件。
 */
function loadRetainResolutionContext(memoryDir, threadId) {
  return {
    feelings: readFeelings(memoryDir, { threadId, forInjection: false }).map(normalizeFeeling),
    messages: readMessages(memoryDir, { threadId }),
  };
}

function selectRebuildFeelings(feelings, {
  summaryLimit = 0,
  minImportance = 0,
  protectedIds = [],
} = {}) {
  const limit = Math.max(0, Math.floor(Number(summaryLimit) || 0));
  const minimum = Math.max(0, Math.min(5, Number(minImportance) || 0));
  const protectedSet = protectedIds instanceof Set ? protectedIds : new Set(protectedIds);
  const protectedRows = feelings.filter(feeling => protectedSet.has(feeling.id));
  const ordinaryRows = feelings.filter(feeling =>
    !protectedSet.has(feeling.id) && Number(feeling.importance) >= minimum);
  if (!limit) {
    const selectedIds = new Set([...protectedRows, ...ordinaryRows].map(feeling => feeling.id));
    return { selected: feelings.filter(feeling => selectedIds.has(feeling.id)), protectedCount: protectedRows.length, overflow: 0 };
  }
  const ordinarySlots = Math.max(0, limit - protectedRows.length);
  const selectedOrdinary = ordinarySlots ? ordinaryRows.slice(-ordinarySlots) : [];
  const selectedIds = new Set([...protectedRows, ...selectedOrdinary].map(feeling => feeling.id));
  return {
    selected: feelings.filter(feeling => selectedIds.has(feeling.id)),
    protectedCount: protectedRows.length,
    overflow: Math.max(0, protectedRows.length - limit),
  };
}

function resolveLatestFeelingWatermark(memoryDir, threadId, messages) {
  const events = readFeelings(memoryDir, { threadId, forInjection: false }).map(row => {
    const parsed = parseFeelingTime(row.fullContent || row.content || "") || {};
    const eventMs = new Date(row.eventTime || "").getTime();
    const utcTime = Number.isFinite(eventMs)
      ? new Date(eventMs).toISOString()
      : feelingToUtc({ date: row.sourceDate || parsed.date, hour: parsed.hour, minute: parsed.minute });
    return { id: row.id, utcTime };
  }).filter(event => event.utcTime);
  if (events.length === 0) return null;
  events.sort((left, right) => new Date(left.utcTime) - new Date(right.utcTime));
  const feeling = events.at(-1);
  const automatic = automaticRetainWindow(feeling.utcTime, null, messages);
  if (!automatic) return null;
  const startMs = new Date(automatic.startUtc).getTime();
  const endMs = new Date(automatic.endUtc).getTime();
  const firstMessage = (messages || []).map(message => ({
    timestamp: message?.timestamp,
    time: new Date(message?.timestamp || "").getTime(),
  })).filter(message => Number.isFinite(message.time) && message.time >= startMs && message.time < endMs)
    .sort((left, right) => left.time - right.time)[0];
  if (!firstMessage) return null;
  return { feelingId: feeling.id, feelingUtc: feeling.utcTime, cutoffUtc: firstMessage.timestamp };
}

// ---- 锚点 + 片段窗口 ----

function automaticRetainWindow(eventUtc, nextEventUtc, messages, gapMinutes = 5) {
  const eventMs = new Date(eventUtc || "").getTime();
  if (!Number.isFinite(eventMs)) return null;
  const startUtc = new Date(eventMs - 5 * 60 * 1000).toISOString();
  const nextMs = new Date(nextEventUtc || "").getTime();
  const ordered = (messages || []).map(message => new Date(message?.timestamp || "").getTime())
    .filter(Number.isFinite).sort((a,b)=>a-b);
  const afterEvent = ordered.filter(time => time >= eventMs && (!Number.isFinite(nextMs) || time < nextMs));
  let endMs = Number.isFinite(nextMs) ? nextMs : (ordered.length ? ordered.at(-1) + 1 : eventMs + 1);
  for (let i = 1; i < afterEvent.length; i++) {
    if (afterEvent[i] - afterEvent[i - 1] > gapMinutes * 60 * 1000) {
      endMs = Math.min(endMs, afterEvent[i]);
      break;
    }
  }
  return { startUtc, endUtc:new Date(Math.max(endMs,eventMs+1)).toISOString() };
}

function resolveRetainWindow(feeling, allFeelings, messages, retainMap = {}) {
  if (!feeling?.id) return null;
  const cfg = retainMap[feeling.id] || {};
  // 精确型永不回退为时间窗口，哪怕所有消息已经被裁剪。
  if (Object.hasOwn(cfg, 'messageIds')) {
    if (!Array.isArray(cfg.messageIds) || !cfg.messageIds.length) throw Error('原文锚点缺少消息 ID');
    return { feeling, messageIds:new Set(cfg.messageIds), configured:true };
  }
  if (cfg.startUtc && cfg.endUtc) {
    return { feeling, startUtc: cfg.startUtc, endUtc: cfg.endUtc, configured: true };
  }

  // Callers may select injectable feelings from a different array. Resolve by
  // stable feeling ID rather than object identity so every runtime shares the
  // exact same chronological summary sequence.
  const index = (allFeelings || []).findIndex(candidate => candidate.id === feeling.id);
  const canonical = index >= 0 ? allFeelings[index] : feeling;
  if (!canonical.utcTime) return null;
  const next = index >= 0
    ? allFeelings.slice(index + 1).find(candidate => candidate.utcTime)
    : null;
  const automatic = automaticRetainWindow(canonical.utcTime, next?.utcTime || null, messages);
  return automatic ? { feeling, ...automatic, configured: false } : null;
}

function inRetainWindow(window, message) {
  if (!window) return false;
  if (window.messageIds) return window.messageIds.has(message.message_id);
  const t = Date.parse(message.timestamp);
  return t >= Date.parse(window.startUtc) && t < Date.parse(window.endUtc);
}

function buildFragmentWindows(preWindowFeelings, allFeelings, messages, retainMap) {
  // 标记 retainOriginal
  for (const f of preWindowFeelings) {
    f.retainOriginal = f.summaryMode !== 'hidden' && Object.hasOwn(retainMap,f.id) && retainMap[f.id]?.anchor !== false;
  }
  const retainFeelings = preWindowFeelings.filter(f => f.retainOriginal);
  const retainIds = new Set(retainFeelings.map(f => f.id));
  const fragmentWindows = [];
  for (const f of retainFeelings) {
    const window = resolveRetainWindow(f, allFeelings, messages, retainMap);
    if (window) fragmentWindows.push(window);
  }

  const msgInFragment = new Set(), restoredAnchorIds = new Set(), missingIds = new Set();
  const retainedByDate = new Map();
  const byId = new Map(messages.map((m,i)=>[m.message_id,i]));
  for (const fw of fragmentWindows) {
    const indices = fw.messageIds ? [...fw.messageIds].map(id=>byId.get(id)).filter(i=>i !== undefined)
      : messages.flatMap((m,i)=>inRetainWindow(fw,m) ? [i] : []);
    if (fw.messageIds && indices.length !== fw.messageIds.size) missingIds.add(fw.feeling.id);
    else if (indices.length) restoredAnchorIds.add(fw.feeling.id);
    for (const i of indices) msgInFragment.add(i);
  }
  // 一条消息可被多则经历选中，只按原始顺序输出一次；不挪到经历发生日。
  for (const i of [...msgInFragment].sort((a,b)=>a-b)) {
    const message = messages[i];
    const date = message.sourceDate || message.timestamp.slice(0,10);
    if (!retainedByDate.has(date)) retainedByDate.set(date,[]);
    retainedByDate.get(date).push(message);
  }
  return { retainFeelings, retainIds, fragmentWindows, msgInFragment, retainedByDate, restoredAnchorIds, missingIds };
}

// ---- 记忆块构建 ----

function buildMemoryBlocks(feelings, userName = "用户") {
  if (feelings.length === 0) return [];
  const byDate = {};
  const dateFirstFeeling = {};
  for (const f of feelings) {
    const m = f.content.match(/^(\d+)月(\d+)日/);
    const dateKey = m ? (f.date || (() => { const cy=new Date().getFullYear(),cm=new Date().getMonth()+1; return `${parseInt(m[1])>cm+1?cy-1:cy}-${m[1].padStart(2,"0")}-${m[2].padStart(2,"0")}`; })()) : "unknown";
    if (!byDate[dateKey]) byDate[dateKey] = [];
    byDate[dateKey].push(f.content);
    if (!dateFirstFeeling[dateKey] || (f.hour||0)*60+(f.minute||0) < (dateFirstFeeling[dateKey].hour||24)*60+(dateFirstFeeling[dateKey].minute||0)) {
      dateFirstFeeling[dateKey] = f;
    }
  }
  const dates = Object.keys(byDate).sort();
  if (dates.length === 0) return [];

  const groups = [];
  let current = [dates[0]];
  for (let i = 1; i < dates.length; i++) {
    if ((new Date(dates[i]) - new Date(dates[i-1])) / 86400000 <= 2) {
      current.push(dates[i]);
    } else {
      groups.push(current);
      current = [dates[i]];
    }
  }
  groups.push(current);

  const blocks = [];
  for (const group of groups) {
    const lines = [];
    lines.push("<memory_context>");
    lines.push(`以下是你和${String(userName || "用户").trim() || "用户"}在过去对话中的重要记忆，按时间排列。这些记忆是你在对话中自然形成的印象，作为背景知识理解即可，不需要逐条回应。`);
    lines.push("");
    for (const d of group) {
      if (d === "unknown") continue;
      const m = d.match(/^\d{4}-(\d+)-(\d+)$/);
      const label = m ? `${parseInt(m[1])}月${parseInt(m[2])}日` : d;
      lines.push(`## ${label}`);
      for (const f of byDate[d]) lines.push(`- ${f}`);
      lines.push("");
    }
    lines.push("</memory_context>");
    const anchor = dateFirstFeeling[group[0]];
    blocks.push({ text: lines.join("\n"), timestamp: anchor?.utcTime || new Date().toISOString() });
  }
  return blocks;
}

// ---- 窗口计算 ----

function computeCutoff(windowDays, referenceDate = new Date().toISOString().slice(0, 10)) {
  const reference = /^\d{4}-\d{2}-\d{2}$/.test(String(referenceDate || ""))
    ? `${referenceDate}T00:00:00.000Z`
    : referenceDate;
  return new Date(new Date(reference).getTime() - windowDays * 24 * 3600 * 1000).toISOString().slice(0, 10);
}

module.exports = {
  parseFeelingTime, feelingToUtc,
  loadRetainConfig, loadInjectableFeelings, loadRetainResolutionContext,
  selectRebuildFeelings,
  resolveLatestFeelingWatermark, automaticRetainWindow, resolveRetainWindow, inRetainWindow, buildFragmentWindows, buildMemoryBlocks,
  computeCutoff,
};
