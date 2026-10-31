function eventMessage(session, event) {
  const message = session.deriveEventMessage(event);
  return message && typeof message === "object" ? message : null;
}

function excludedSource(message) {
  const kind = message?.source?.kind;
  return kind === "compact-checkpoint" || kind === "stone-memory";
}

function activeDate(time) {
  const value = Number(time);
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`DSH 事件时间无效：${time}`);
  return new Date(value + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function conversationEntry(session, event) {
  const message = eventMessage(session, event);
  if (!message || !["user", "assistant"].includes(message.role) || excludedSource(message)) return null;
  const date = activeDate(event.time);
  return { seq: event.seq, date, role: message.role, message };
}

function toolCallIds(message) {
  if (message?.role !== "assistant" || !Array.isArray(message.content)) return [];
  return message.content.filter(block => block?.type === "tool-call")
    .map(block => String(block.id || block.callId || "").trim()).filter(Boolean);
}

function toolResultId(message) {
  if (message?.role !== "tool") return null;
  return String(message.toolCallId || message.source?.callId || "").trim() || null;
}

function pairingCuts(entries) {
  const open = new Set();
  const before = [true];
  const pairs = [];
  const starts = new Map();
  for (let index = 0; index < entries.length; index++) {
    const message = entries[index].message;
    for (const id of toolCallIds(message)) {
      if (open.has(id) || starts.has(id)) throw new Error(`DSH surface 工具调用 ID 重复：${id}`);
      open.add(id); starts.set(id, index);
    }
    const resultId = toolResultId(message);
    if (resultId) {
      if (!open.has(resultId)) throw new Error(`DSH surface 工具结果没有匹配调用：${resultId}`);
      open.delete(resultId);
      pairs.push({ id: resultId, startIndex: starts.get(resultId), endIndex: index });
    }
    before.push(open.size === 0);
  }
  if (open.size) throw new Error(`DSH surface 仍有 ${open.size} 个未闭合工具调用`);
  return { before, pairs };
}

export function buildDefaultSurfacePlan(session, { windowDays = 1, toolPairs = 15 } = {}) {
  const days = Math.max(1, Math.floor(Number(windowDays) || 1));
  const requestedToolPairs = Math.max(0, Math.floor(Number(toolPairs) || 0));
  const nodes = [...session.surface.nodes];
  const visible = nodes.map(seq => {
    const event = session.eventAt(seq);
    if (!event || event.seq !== seq) throw new Error(`DSH surface seq ${seq} 缺少对应事件`);
    return { seq, event, message: eventMessage(session, event) };
  });
  const visibleSet = new Set(nodes);
  const original = [];
  for (let seq = 0; seq < session.seq; seq++) {
    const event = session.eventAt(seq);
    if (!event || event.seq !== seq) throw new Error(`DSH log seq ${seq} 缺失`);
    const entry = conversationEntry(session, event);
    if (entry) original.push(entry);
  }
  const activeDates = [...new Set(original.map(entry => entry.date))].sort();
  const selectedDates = activeDates.slice(-days);
  const selectedDateSet = new Set(selectedDates);
  const selectedOriginal = original.filter(entry => selectedDateSet.has(entry.date));
  const hiddenSelectedSeqs = selectedOriginal.filter(entry => !visibleSet.has(entry.seq)).map(entry => entry.seq);
  const blockers = [];
  if (hiddenSelectedSeqs.length) blockers.push({
    code: "hidden_recovery_required",
    message: `默认窗口需要恢复 ${hiddenSelectedSeqs.length} 条已被旧 checkpoint 隐藏的原文`,
    seqs: hiddenSelectedSeqs,
  });

  const firstReplaceableIndex = visible[0]?.event.type === "system/message" ? 1 : 0;
  const selectedVisibleIndexes = [];
  for (let index = 0; index < visible.length; index++) {
    const entry = conversationEntry(session, visible[index].event);
    if (entry && selectedDateSet.has(entry.date)) selectedVisibleIndexes.push(index);
  }
  if (!selectedVisibleIndexes.length || firstReplaceableIndex >= visible.length) {
    return {
      sessionId: session.id, sessionSeq: session.seq,
      surface: { contentGeneration: session.surface.contentGeneration, replaceGeneration: session.surface.replaceGeneration, nodes },
      windowDays: days, toolPairs: requestedToolPairs, activeDates, selectedDates,
      blockers, noOp: true, reason: "没有可保留的真实对话或没有可替换的旧区间",
      retainedSeqs: nodes, preservedSeqs: nodes, shadowedSeqs: [],
    };
  }

  const pairing = pairingCuts(visible);
  let keepFromIndex = Math.min(...selectedVisibleIndexes);
  const olderPairs = requestedToolPairs > 0
    ? pairing.pairs.filter(pair => pair.endIndex < keepFromIndex).slice(-requestedToolPairs)
    : [];
  if (olderPairs.length) keepFromIndex = Math.min(keepFromIndex, ...olderPairs.map(pair => pair.startIndex));
  while (keepFromIndex > firstReplaceableIndex && !pairing.before[keepFromIndex]) keepFromIndex--;
  if (!pairing.before[keepFromIndex]) blockers.push({
    code: "tool_pairing_unbalanced",
    message: "找不到不会切断工具调用链的保留边界",
  });
  const endIndex = keepFromIndex - 1;
  const shadowed = endIndex >= firstReplaceableIndex ? visible.slice(firstReplaceableIndex, endIndex + 1) : [];
  return {
    sessionId: session.id, sessionSeq: session.seq,
    surface: { contentGeneration: session.surface.contentGeneration, replaceGeneration: session.surface.replaceGeneration, nodes },
    windowDays: days, toolPairs: requestedToolPairs, activeDates, selectedDates,
    blockers, noOp: shadowed.length === 0,
    range: shadowed.length ? { startSeq: shadowed[0].seq, endSeq: shadowed.at(-1).seq } : null,
    shadowedSeqs: shadowed.map(entry => entry.seq),
    retainedSeqs: visible.slice(keepFromIndex).map(entry => entry.seq),
    preservedSeqs: [
      ...visible.slice(0, firstReplaceableIndex),
      ...visible.slice(keepFromIndex),
    ].map(entry => entry.seq),
    selectedConversationCount: selectedOriginal.length,
    hiddenSelectedCount: hiddenSelectedSeqs.length,
    extraToolPairs: olderPairs.length,
  };
}
