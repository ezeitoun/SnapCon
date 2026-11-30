// test/ownServerHelper.test.js — the helper the route tests start their
// server with never hands back a port another process is answering on
// (test/helpers/ownServer.js says why).
const test = require("node:test");
const assert = require("node:assert/strict");
const net = require("net");
const { spawn } = require("child_process");
const { startOwnServer, freePort } = require("./helpers/ownServer");

// Stands in for server.js: listens and prints its address as the server does,
// or ends at once when the port is taken.
const CHILD = `const s=require("net").createServer(); s.on("error",()=>process.exit(1)); s.listen(+process.argv[1],"127.0.0.1",()=>console.log("  SnapCon  v0  →  http://localhost:"+process.argv[1]));`;
const start = port => spawn(process.execPath, ["-e", CHILD, String(port)], { stdio: ["ignore", "pipe", "ignore"] });

test("a port taken by someone else between the pick and the start is given up for another", async t => {
  const taken = await freePort();
  const other = net.createServer().listen(taken, "127.0.0.1");
  await new Promise(r => other.once("listening", r));
  t.after(() => other.close());
  const free = await freePort();
  const picks = [taken, free];
  const s = await startOwnServer(start, { pickPort: async () => picks.shift() });
  t.after(() => s.child.kill("SIGKILL"));
  assert.equal(s.port, free);
  assert.deepEqual(s.lost, [taken]);
});

test("it says so when no port could be had", async t => {
  const taken = await freePort();
  const other = net.createServer().listen(taken, "127.0.0.1");
  await new Promise(r => other.once("listening", r));
  t.after(() => other.close());
  await assert.rejects(startOwnServer(start, { tries: 2, pickPort: async () => taken }), /did not start on a free port/);
});
