const test = require("node:test");
const assert = require("node:assert/strict");
const { PassThrough } = require("node:stream");
const { startTransport } = require("../src/mcp/protocol");
test("transport handles split UTF-8 bytes, both frame modes and async replies", async t => {
  const input = new PassThrough(), output = new PassThrough();
  let bytes = Buffer.alloc(0);
  output.on("data", chunk => bytes = Buffer.concat([bytes, chunk]));
  t.after(startTransport(async (message, respond) => {
    if (message.id === 1) await new Promise(resolve => setTimeout(resolve, 10));
    respond(message.id, { value: message.value });
  }, { input, output }));
  const message = JSON.stringify({ id: 1, value: "中文🙂" });
  const frame = Buffer.from(`Content-Length: ${Buffer.byteLength(message)}\r\n\r\n${message}`);
  for (const byte of frame) input.write(Buffer.from([byte]));
  input.end(JSON.stringify({ id: 2, value: "JSONL" }) + "\n");
  await new Promise(resolve => setTimeout(resolve, 30));
  const newline = bytes.indexOf(10);
  assert.equal(JSON.parse(bytes.subarray(0, newline).toString()).id, 2);
  const framed = bytes.subarray(newline + 1);
  const end = framed.indexOf("\r\n\r\n") + 4;
  const length = Number(framed.subarray(0, end).toString().match(/\d+/)[0]);
  assert.equal(framed.length - end, length);
  assert.equal(JSON.parse(framed.subarray(end).toString()).result.value, "中文🙂");
});
