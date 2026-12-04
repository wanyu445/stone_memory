const fs = require("fs");
const path = require("path");

const GENERATION_RE = /^session\.v(\d+)\.jsonl(?:\.zstd)?$/u;

// Mirrors the public path-segment contract of
// @deepseek-ai/dsh-session-persistence-jsonl 0.2.1-rc.4. This is used only
// to locate/validate one session artifact. Stone never parses or mutates the
// physical JSONL/Zstandard generation; logical reads stay behind DSH's API.
function encodeDshSessionSegment(raw) {
  const value = String(raw || "");
  if (!value) throw new Error("DSH session ID 不能为空");
  if (value === ".") return "~002E";
  if (value === "..") return "~002E~002E";
  let output = "";
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    const character = String.fromCharCode(code);
    output += character !== "~" && /^[A-Za-z0-9._-]$/u.test(character)
      ? character
      : `~${code.toString(16).toUpperCase().padStart(4, "0")}`;
  }
  return output;
}

function generationIn(directory) {
  let entries;
  try { entries = fs.readdirSync(directory, { withFileTypes: true }); }
  catch { return null; }
  return entries
    .filter(entry => entry.isFile() && GENERATION_RE.test(entry.name))
    .map(entry => ({
      file: path.join(directory, entry.name),
      version: Number(entry.name.match(GENERATION_RE)[1]),
    }))
    .sort((left, right) => right.version - left.version || right.file.localeCompare(left.file))[0] || null;
}

function findDshSessionArtifact(root, sessionId) {
  if (!root || !sessionId) return null;
  const resolvedRoot = path.resolve(String(root));
  if (!fs.existsSync(resolvedRoot) || !fs.statSync(resolvedRoot).isDirectory()) return null;
  const target = encodeDshSessionSegment(sessionId);
  const pending = [resolvedRoot];
  while (pending.length) {
    const directory = pending.pop();
    let entries;
    try { entries = fs.readdirSync(directory, { withFileTypes: true }); }
    catch { continue; }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const child = path.join(directory, entry.name);
      if (entry.name === target) {
        const generation = generationIn(child);
        if (generation) return { sessionDir: child, ...generation };
        continue;
      }
      pending.push(child);
    }
  }
  return null;
}

module.exports = { encodeDshSessionSegment, findDshSessionArtifact };
