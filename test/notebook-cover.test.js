"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");

test("SM-22：隔离双库 HTTP → CLI 封面、版本冲突、校验与重开", async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "stmem-cover-test-"));
  const env = { HOME: home, USERPROFILE: home, STMEM_DB_PATH: path.join(home, ".stone_memory", "stone-memory.db") };
  const previous = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  Object.assign(process.env, env);
  let server;
  t.after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    assert.equal(fs.realpathSync(home), home);
    assert.match(path.basename(home), /^stmem-cover-test-[\w-]+$/);
    fs.rmSync(home, { recursive: true, force: true });
  });
  const cli = (...args) => JSON.parse(execFileSync(process.execPath, [path.resolve(__dirname, "../bin/stmem"), ...args], { encoding: "utf8", stdio: "pipe" }));
  const [a,b] = ["A", "B"].map(name => cli("memory", "create", "--name", name).memory.memoryId);
  server = await require("../src/web/server").startWebServer({port:0});
  const url = id => `http://127.0.0.1:${server.address().port}/api/libraries/${id}/notebooks`;
  const send = async (id, suffix, method, body, expected) => {
    const response = await fetch(url(id)+suffix, { method, headers:{"content-type":"application/json"}, body:JSON.stringify(body) });
    const result = await response.json();
    assert.equal(response.status, expected, JSON.stringify(result));
    return result;
  };
  const create = id => send(id, "/topics", "POST", {name:"合成册"}, 201);
  const first = await create(a), other = await create(b);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
  const uploaded = await fetch(url(a)+"/assets/"+first.id, {method:"POST",headers:{"x-file-name":"cover.png"},body:png});
  assert.equal(uploaded.status,201);
  const {filename} = await uploaded.json();
  const patch = {coverPath:`asset:${filename}`,expectedUpdatedAt:first.updatedAt};
  const file = path.join(home, "check.json");
  fs.writeFileSync(file,JSON.stringify({...patch,topicId:first.id}),{mode:0o600});
  assert.equal(cli("notebook","topic-update","--memory",a,"--validate","--batch-file",file).valid,true);
  const inspect = id => cli("notebook","status","--memory",id).topics[0];
  assert.equal(inspect(a).coverPath,null);
  await send(a,"/topics/"+first.id,"PATCH",{coverPath:patch.coverPath},422);
  await send(b,"/topics/"+other.id,"PATCH",{...patch,expectedUpdatedAt:other.updatedAt},400);
  await send(a,"/topics/"+first.id,"PATCH",{...patch,coverPath:"asset:../cover.png"},400);
  const saved = await send(a,"/topics/"+first.id,"PATCH",patch,200);
  assert.notEqual(saved.updatedAt,first.updatedAt);
  assert.equal(inspect(a).coverPath,patch.coverPath);
  assert.equal(inspect(b).coverPath,null);
  const image = await fetch(url(a)+`/assets/${first.id}/${filename}`);
  assert.deepEqual(Buffer.from(await image.arrayBuffer()),png);
  await send(a,"/topics/"+first.id,"PATCH",{...patch,coverPath:"preset:night"},409);
  assert.equal(inspect(a).coverPath,patch.coverPath);
  const note = await send(a,"/entries","POST",{topicId:first.id,title:"合成",body:"初稿"},201);
  await send(a,"/entries/"+note.id,"PATCH",{...note,body:"新稿",threadId:b,expectedRevision:1},400);
  await send(a,"/entries/"+note.id,"PATCH",{title:"合成",body:"新稿",expectedRevision:1},200);
  await send(a,"/entries/"+note.id+"/visibility","PATCH",{visibility:"sealed",expectedRevision:1},409);
  assert.equal(cli("notebook","read","--memory",a,"--note",note.id).body,"新稿");
});
