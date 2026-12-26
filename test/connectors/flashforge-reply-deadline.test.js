// test/connectors/flashforge-reply-deadline.test.js — a FlashForge printer
// that starts its answer and never finishes it.
//
// Every request to a FlashForge printer on its own API goes through ffPost
// (connectors/flashforge-utils.js): status, start, pause, resume, cancel,
// eject, the file list, a file's picture. Its time limit used to cover only
// the wait for the answer's first line; reading the answer itself had none, so
// a printer that sent its headers and then stalled left the caller waiting for
// ever (CLAUDE.md section 6: a printer that accepts a connection but stops
// responding must not leave an operation hanging). The limit now covers the
// whole exchange, as fetchJSONTimeout does for the Klipper printers.
//
// Every test talks to a local stand-in; no printer is involved.
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const ff = require("../../connectors/flashforge-utils");

// answer(req, res): what the stand-in does with a request once it has read it.
async function standIn(t, answer) {
  const open = new Set();
  const srv = http.createServer((req, res) => {
    open.add(res);
    req.on("data", () => {});
    req.on("end", () => answer(req, res));
  });
  await new Promise(r => srv.listen(0, "127.0.0.1", r));
  t.after(() => { for (const res of open) res.destroy(); srv.close(); });
  return { name: "FF test", url: "http://127.0.0.1:" + srv.address().port, serial: "SNTEST0001", verificationCode: "testcode" };
}
// The outcome of a call that must not outlive `ms`: what it rejected with, or
// "still waiting" (the fault this file is about).
const settledWithin = (promise, ms) => Promise.race([
  promise.then(v => ({ resolved: v }), e => ({ rejected: e })),
  new Promise(r => setTimeout(() => r({ stillWaiting: true }), ms)),
]);
const headersThenNothing = (req, res) => { res.writeHead(200, { "content-type": "application/json" }); res.write('{"code":0,"message":"Succ'); };

test("an answer that stops partway is given up on within the request's own time limit", async t => {
  const p = await standIn(t, headersThenNothing);
  const started = Date.now();
  const out = await settledWithin(ff.ffPost(p, "/detail", {}, 300), 3000);
  assert.equal(out.stillWaiting, undefined, "the call must end by itself");
  assert.ok(out.rejected, "and it is a failure, not an answer");
  assert.match(out.rejected.message, /^Could not reach FF test: /, "said the way an unreachable printer is");
  assert.ok(Date.now() - started < 1500, "close to the 300 ms asked for, not some other limit: " + (Date.now() - started) + " ms");
});

test("the commands that matter most are bounded the same way: status, pause, resume, cancel, eject", async t => {
  const p = await standIn(t, headersThenNothing);
  // Their own limits are 3.5 s (status) and 5 s (a command); the stand-in
  // never finishes, so each must be given up on a little after its limit.
  const calls = { status: () => ff.ffDetail(p), pause: () => ff.pause(p), resume: () => ff.resume(p), cancel: () => ff.cancel(p), eject: () => ff.eject(p) };
  const results = await Promise.all(Object.entries(calls).map(async ([name, call]) => [name, await settledWithin(call(), 7000)]));
  for (const [name, out] of results) {
    assert.equal(out.stillWaiting, undefined, name + " must end by itself");
    assert.match(out.rejected.message, /^Could not reach FF test: /, name);
  }
});

test("a complete answer is read as before: success, a refusal in the printer's words, a bad status line", async t => {
  const ok = await standIn(t, (req, res) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ code: 0, message: "Success", detail: { status: "ready" } })); });
  assert.deepEqual(await ff.ffDetail(ok), { status: "ready" });
  const refused = await standIn(t, (req, res) => { res.writeHead(200); res.end(JSON.stringify({ code: 1, message: "Printer is busy" })); });
  await assert.rejects(ff.ffPost(refused, "/control", {}, 2000), /^Error: Printer is busy$/);
  const broken = await standIn(t, (req, res) => { res.writeHead(500); res.end("no"); });
  await assert.rejects(ff.ffPost(broken, "/detail", {}, 2000), /^Error: FlashForge HTTP 500$/);
});

test("an answer that arrives slowly but whole, inside the limit, is still an answer", async t => {
  const slow = await standIn(t, (req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.write('{"code":0,"message":"Success",');
    setTimeout(() => res.end('"gcodeList":["a.gcode"]}'), 250);
  });
  assert.deepEqual((await ff.ffPost(slow, "/gcodeList", {}, 2000)).gcodeList, ["a.gcode"]);
});
