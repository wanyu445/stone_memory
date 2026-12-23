// Only explicit leading wrappers identify reasoning. Prose/code elsewhere is evidence.
function extractAssistantReply(value) {
  const original = String(value ?? "");
  let text = original, removed = 0, incomplete = false;
  while (true) {
    const opening = /^\s*<(think|thinking|analysis|reasoning)(?=[\s>])[^>]*>/i.exec(text);
    const details = /^\s*<details(?=[\s>])[^>]*>\s*(?:<summary(?=[\s>])[^>]*>\s*(?:思考链|思维链|思考过程|思考|思绪|thinking|reasoning)\s*<\/summary\s*>|<(?:think|thinking|analysis|reasoning)(?=[\s>])[^>]*>)/i.exec(text);
    if (!opening && !details) break;
    const tag = opening ? opening[1] : "details";
    const start = (opening || details)[0].length;
    const rest = text.slice(start);
    const tags = new RegExp(`<(/?)${tag}(?=[\\s>])[^>]*>`, "gi");
    // Ignore wrapper-looking examples inside fenced and inline code.
    const code = [...rest.matchAll(/(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n\1[^\n]*(?:\n|$)|(`+)[^\n]*?\2/g)]
      .map(match => [match.index, match.index + match[0].length]);
    let depth = 1, end = null;
    for (const match of rest.matchAll(tags)) {
      if (code.some(([a, b]) => match.index >= a && match.index < b)) continue;
      depth += match[1] ? -1 : 1;
      if (!depth) { end = start + match.index + match[0].length; break; }
    }
    removed++;
    if (end === null) { text = ""; incomplete = true; break; }
    text = text.slice(end).trimStart();
  }
  return { text, removed, incomplete };
}

function cleanConversationMessage(row) {
  if (!row || (row.type || row.role) !== "assistant") return row;
  const reply = extractAssistantReply(row.text ?? row.content);
  if (!reply.removed) return row;
  return { ...row, ...(Object.hasOwn(row, "text") ? { text: reply.text } : { content: reply.text }) };
}

module.exports = { extractAssistantReply, cleanConversationMessage };
