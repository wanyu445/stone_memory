function eventMessage(session, event) {
  const message = session.deriveEventMessage(event);
  return message && typeof message === "object" ? message : null;
}

function excludedSource(message) {
  const kind = message?.source?.kind;
  return kind === "compact-checkpoint" || kind === "stone-memory" || kind === "runtime-context";
}

function stoneCheckpoint(message) {
  return message?.source?.kind === "stone-memory";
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
  const stoneCheckpointIndexes = visible
    .map((entry, index) => stoneCheckpoint(entry.message) ? index : -1)
    .filter(index => index >= 0);
  const latestStoneCheckpointIndex = stoneCheckpointIndexes.at(-1) ?? -1;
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
    const checkpoint = stoneCheckpointIndexes.length === 1 ? visible[stoneCheckpointIndexes[0]] : null;
    if (stoneCheckpointIndexes.length > 1) blockers.push({
      code: "stone_checkpoint_range_disjoint",
      message: "多个 Stone checkpoint 无法用一次连续 Surface Replace 安全合并",
    });
    return {
      sessionId: session.id, sessionSeq: session.seq,
      surface: { contentGeneration: session.surface.contentGeneration, replaceGeneration: session.surface.replaceGeneration, nodes },
      windowDays: days, toolPairs: requestedToolPairs, activeDates, selectedDates,
      blockers, noOp: !checkpoint, reason: checkpoint ? "替换已有 Stone 注入块" : "首次注入走 DSH 动态上下文",
      range: checkpoint ? { startSeq: checkpoint.seq, endSeq: checkpoint.seq } : null,
      retainedSeqs: checkpoint ? nodes.filter(seq => seq !== checkpoint.seq) : nodes,
      preservedSeqs: checkpoint ? nodes.filter(seq => seq !== checkpoint.seq) : nodes,
      shadowedSeqs: checkpoint ? [checkpoint.seq] : [],
    };
  }

  const pairing = pairingCuts(visible);
  let keepFromIndex = Math.min(...selectedVisibleIndexes);
  while (keepFromIndex > firstReplaceableIndex && !pairing.before[keepFromIndex]) keepFromIndex--;
  if (!pairing.before[keepFromIndex]) blockers.push({
    code: "tool_pairing_unbalanced",
    message: "找不到不会切断工具调用链的保留边界",
  });
  const endIndex = keepFromIndex - 1;
  let shadowed = endIndex >= firstReplaceableIndex ? visible.slice(firstReplaceableIndex, endIndex + 1) : [];

  // Individual tool/result replacements appended by /rebuild are not safe:
  // SessionLog validates turn structure, and these writes happen after the
  // command turn has ended. Keep tool results intact until DSH exposes a safe
  // in-turn surface operation. The configured keepToolPairs value is reported
  // for compatibility but does not prune tool output.
  const selectedPairs = pairing.pairs.filter(pair => {
    const resultEntry = visible[pair.endIndex];
    return resultEntry && selectedDateSet.has(activeDate(resultEntry.event.time));
  });
  const fullPairs = new Set(selectedPairs.map(pair => pair.id));
  const prunedToolResults = [];

  // Rebuild is replace-only. If the prior checkpoint sits after the calculated
  // trim boundary, replacing the whole span would delete retained conversation;
  // update that checkpoint in place instead. With several checkpoints we only
  // proceed when the normal trim range contains all of them, so a successful
  // rebuild can never leave duplicate Stone injections visible.
  const checkpointsOutsideRange = stoneCheckpointIndexes
    .filter(index => index < firstReplaceableIndex || index > endIndex);
  if (checkpointsOutsideRange.length) {
    if (stoneCheckpointIndexes.length === 1) {
      shadowed = [visible[stoneCheckpointIndexes[0]]];
    } else blockers.push({
      code: "stone_checkpoint_range_disjoint",
      message: "多个 Stone checkpoint 分散在保留区间内，无法用一次连续 Surface Replace 安全合并",
      seqs: stoneCheckpointIndexes.map(index => visible[index].seq),
    });
  }
  const range = shadowed.length
    ? { startSeq: shadowed[0].seq, endSeq: shadowed.at(-1).seq }
    : null;
  const shadowedSet = new Set(shadowed.map(entry => entry.seq));
  const retainedSeqs = nodes.filter(seq => !shadowedSet.has(seq));
  return {
    sessionId: session.id, sessionSeq: session.seq,
    surface: { contentGeneration: session.surface.contentGeneration, replaceGeneration: session.surface.replaceGeneration, nodes },
    windowDays: days, toolPairs: requestedToolPairs, activeDates, selectedDates,
    blockers, noOp: shadowed.length === 0,
    range,
    shadowedSeqs: shadowed.map(entry => entry.seq),
    retainedSeqs,
    preservedSeqs: retainedSeqs,
    selectedConversationCount: selectedOriginal.length,
    hiddenSelectedCount: hiddenSelectedSeqs.length,
    retainedToolPairs: fullPairs.size,
    prunedToolResults,
    extraToolPairs: 0,
  };
}
