// test/localActivityRoute.test.js — GET /api/local/activity on the real
// `node server.js` process.
//
// The check that runs before a restart asks SnapCon whether anything is in
// progress. With User Access Management on every status route answered it
// 401 (seen on the farm, 2026-11-29), so a restart needed sign-in switched
// off or an admin's password in a file. This route answers a caller on the
// same machine that holds the local token (notify-token.json), signed in or
// not, and nobody else.
// Runs from a temporary directory of symlinks with one simulator printer (no
// network I/O), like sessionThemeRoute.test.js; the repository is never
// written. The account and its password are made up for this test.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const vm = require("vm");
const { spawn } = require("child_process");
const { startOwnServer } = require("./helpers/ownServer");
const auth = require("../auth");

const ROOT = path.join(__dirname, "..");
const NOT_LINKED = /^(config\.json.*|users\.json|data|gcode|notify-token\.json|.*-data|locales|\.git|dist|queued-files\.json)$/;
const skip = process.platform === "win32" ? "symlinks need privileges on Windows" : false;
const call = (port, url, headers = {}, { method = "GET", body } = {}) => new Promise((resolve, reject) => {
  const data = body === undefined ? null : JSON.stringify(body);
  if (data) headers = { ...headers, "content-type": "application/json", "content-length": Buffer.byteLength(data) };
  const req = http.request({ host: "127.0.0.1", port, path: url, method, timeout: 15000, headers },
    res => { let b = ""; res.on("data", d => b += d); res.on("end", () => { let j = null; try { j = JSON.parse(b); } catch {} resolve({ status: res.statusCode, body: j, raw: b, setCookie: res.headers["set-cookie"] || [] }); }); });
  req.on("error", reject).on("timeout", () => req.destroy(new Error("timeout")));
  req.end(data || undefined);
});

async function boot(t, { usersEnabled = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "snapcon-activity-"));
  for (const e of fs.readdirSync(ROOT)) if (!NOT_LINKED.test(e)) fs.symlinkSync(path.join(ROOT, e), path.join(dir, e));
  const now = "2026-01-01T00:00:00.000Z";
  const admin = { id: "u_boss", firstName: "", lastName: "", loginName: "boss", loginNameLower: "boss", email: "", phone: "",
    role: "admin", otpEnabled: false, passwordHash: await auth.hashPassword("synthetic-admin-pass"), groupIds: [], createdAt: now, updatedAt: now };
  fs.writeFileSync(path.join(dir, "users.json"), JSON.stringify({ users: [admin] }, null, 2));
  const { port, child } = await startOwnServer(port => {
    fs.writeFileSync(path.join(dir, "config.json"), JSON.stringify({ port, usersEnabled, printers: [
      { id: "p_sample0001", name: "Sim A", connector: "dummy-simulator" },
      // Nothing listens there: an offline printer that has an address (this machine, a closed port).
      { id: "p_sample0002", name: "Gone B", connector: "klipper-moonraker", url: "http://127.0.0.1:9" }] }));
    return spawn(process.execPath, ["--preserve-symlinks", "--preserve-symlinks-main", path.join(dir, "server.js")], { cwd: os.tmpdir(), stdio: ["ignore", "pipe", "ignore"] });
  });
  t.after(async () => { child.kill("SIGKILL"); await new Promise(r => child.once("exit", r)); fs.rmSync(dir, { recursive: true, force: true }); });
  let up = null;
  for (let i = 0; i < 100 && !up; i++) { try { up = await call(port, "/api/session"); } catch { await new Promise(r => setTimeout(r, 200)); } }
  assert.ok(up, "the server answered within 20 s");
  return { port, token: JSON.parse(fs.readFileSync(path.join(dir, "notify-token.json"), "utf8")).token };
}

test("with sign-in on, the same-machine token is answered what is in progress; no token, or a wrong one, is refused", { skip }, async t => {
  const s = await boot(t);
  assert.match(s.token, /^[0-9a-f]{64}$/);

  // What the old check met: sign-in is on, and it is not signed in.
  assert.equal((await call(s.port, "/api/firmware-status")).status, 401);
  assert.equal((await call(s.port, "/api/fleet")).status, 401);

  // Refused the same way whatever is wrong with the token.
  const wrong = s.token.slice(0, 63) + (s.token.endsWith("0") ? "1" : "0");
  for (const headers of [{}, { "x-snapcon-local-token": "" }, { "x-snapcon-local-token": wrong }, { "x-snapcon-local-token": s.token + "00" }]) {
    const r = await call(s.port, "/api/local/activity?fleet=1", headers);
    assert.equal(r.status, 403);
    assert.deepEqual(r.body, { error: "localhost only" });
  }

  const ok = await call(s.port, "/api/local/activity", { "x-snapcon-local-token": s.token });
  assert.equal(ok.status, 200);
  const a = ok.body;
  assert.equal(a.signInRequired, true);
  assert.equal(a.printers, 2);
  assert.deepEqual(a.firmware, { running: false, queued: 0, stopping: false });
  assert.deepEqual(a.transfers, { uploadsActive: 0, uploadJobs: 0, waitingSends: 0 });
  assert.equal(a.queueManagementEnabled, false);
  assert.deepEqual(Object.keys(a.queueStore).sort(), ["queueStoreRecoveryRequired", "recoveryCarriedOver", "saveBlocked", "storeDegraded", "storeStoppedByAdmin"]);
  assert.equal(Object.values(a.queueStates).reduce((n, c) => n + c, 0), 2, "one state for each printer");
  assert.equal(typeof a.version, "string");
  assert.equal(a.fleet, undefined, "the fleet picture only when asked for");
  // Counts and states only: no token, no name, no address, no path.
  assert.doesNotMatch(ok.raw, new RegExp(s.token));
  assert.doesNotMatch(ok.raw, /Sim A|Gone B|p_sample|boss|\/tmp|http:|127\.0\.0\.1/);

  // The fleet picture: counts, and the names of the printers that are offline. No id, address or error text.
  const fleet = await call(s.port, "/api/local/activity?fleet=1", { "x-snapcon-local-token": s.token });
  assert.equal(fleet.status, 200);
  assert.deepEqual(Object.keys(fleet.body.fleet).sort(), ["offline", "online", "printing"]);
  assert.ok(fleet.body.fleet.offline.includes("Gone B"));
  assert.equal(fleet.body.fleet.online + fleet.body.fleet.offline.length, 2);
  assert.doesNotMatch(fleet.raw, new RegExp(s.token));
  assert.doesNotMatch(fleet.raw, /p_sample|boss|\/tmp|http:|127\.0\.0\.1|ECONN|fetch failed/);

  // Being signed in as an Admin is not the token: the route is for the same-machine check only.
  const login = await call(s.port, "/api/login", {}, { method: "POST", body: { loginName: "boss", password: "synthetic-admin-pass" } });
  assert.equal(login.status, 200);
  const cookie = login.setCookie.map(c => c.split(";")[0]).join("; ");
  assert.equal((await call(s.port, "/api/firmware-status", { cookie })).status, 200, "signed in as an Admin");
  assert.equal((await call(s.port, "/api/local/activity", { cookie })).status, 403);
  // Reading only: no other method reaches it.
  assert.equal((await call(s.port, "/api/local/activity", { "x-snapcon-local-token": s.token }, { method: "POST", body: {} })).status, 404);
});

test("with sign-in off, where everyone on the network is an Admin, the route still wants the token", { skip }, async t => {
  const s = await boot(t, { usersEnabled: false });
  assert.equal((await call(s.port, "/api/firmware-status")).status, 200, "sign-in is off");
  assert.equal((await call(s.port, "/api/local/activity")).status, 403);
  const ok = await call(s.port, "/api/local/activity", { "x-snapcon-local-token": s.token });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.signInRequired, false);
});

test("the token is not enough from another machine, and a server that has no token answers nobody", () => {
  const src = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
  const at = src.indexOf("function localTokenOk(req) {");
  const fn = src.slice(at, src.indexOf("\n}\n", at) + 3);
  const { timingSafeTokenEqual } = require("../notifyToken");
  const TOKEN = "a".repeat(64);
  const ok = (token, ip, given) => {
    const env = { NOTIFY_TOKEN: token, timingSafeTokenEqual, isLoopback: req => ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress) };
    vm.createContext(env);
    vm.runInContext(fn, env);
    return env.localTokenOk({ socket: { remoteAddress: ip }, headers: given === undefined ? {} : { "x-snapcon-local-token": given } });
  };
  assert.equal(ok(TOKEN, "127.0.0.1", TOKEN), true);
  assert.equal(ok(TOKEN, "192.0.2.7", TOKEN), false, "the right token from another machine");
  assert.equal(ok(null, "127.0.0.1", ""), false, "no token on the server: an empty header does not match it");
  assert.equal(ok(null, "127.0.0.1", "null"), false);
  assert.equal(ok(TOKEN, "127.0.0.1", [TOKEN, TOKEN]), false, "a repeated header is not a token");
  // The route is GET only and is the only thing the token opens here.
  assert.match(src, /app\.get\("\/api\/local\/activity", async \(req, res\) => \{\n  if \(!localTokenOk\(req\)\) return res\.status\(403\)\.json\(\{ error: "localhost only" \}\);/);
  assert.equal((src.match(/localTokenOk\(/g) || []).length, 2, "defined once, used once");
});
