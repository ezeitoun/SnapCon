// test/errorPathScrub.test.js — an error text sent to someone who is not an
// Admin never carries one of the server's folder paths.
//
// Reported 2026-11-27: a failed delete showed "EACCES: permission denied,
// rename '/…/gcode/Locked/Hinge.gcode' -> '/…/.snapcon-trash/…'". That one
// message was put in SnapCon's own words (fileTrash.js). About sixty other
// places in server.js also answer with an error's own message, and a system
// error names full paths. Rather than trust each of them, every JSON answer
// goes through one safeguard (pathSafety.js, makeErrorPathScrubber): for
// anyone but an Admin, a known server folder inside an `error` text is cut
// down to what the person may know. An Admin still sees the whole text: the
// same folders are shown to an Admin in Settings.
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const express = require("express");
const { scrubServerPaths, makeErrorPathScrubber } = require("../pathSafety");

const ROOTS = { shared: ["/mnt/nas/Files"], hidden: ["/home/op/projects/snapcon", "/home/op"] };

test("a path inside the G-code folder is shown as the file browser shows it; any other server folder is not shown", () => {
  const s = t => scrubServerPaths(t, ROOTS);
  assert.equal(s("EACCES: permission denied, rename '/mnt/nas/Files/Locked/Hinge.gcode' -> '/mnt/nas/Files/.snapcon-trash/b1/files/Locked/Hinge.gcode'"),
    "EACCES: permission denied, rename 'Locked/Hinge.gcode' -> '.snapcon-trash/b1/files/Locked/Hinge.gcode'");
  assert.equal(s("ENOENT: no such file or directory, open '/home/op/projects/snapcon/data/queue-data.json'"), "ENOENT: no such file or directory, open '[server folder]/data/queue-data.json'");
  assert.equal(s("cannot read /home/op/.ssh/config"), "cannot read [server folder]/.ssh/config");
  assert.equal(s("the folder /mnt/nas/Files is unreachable"), "the folder [G-code folder] is unreachable");
  // The longest folder wins, and a name that merely starts the same is not cut.
  assert.equal(s("/mnt/nas/FilesOld/a.gcode and /home/operator/x"), "/mnt/nas/FilesOld/a.gcode and /home/operator/x");
});

test("Windows folders, in either slash and any letter case, are treated the same", () => {
  const roots = { shared: ["D:\\Prints\\gcode"], hidden: ["C:\\SnapCon"] };
  assert.equal(scrubServerPaths("EPERM: operation not permitted, unlink 'D:\\Prints\\gcode\\Old\\a.gcode'", roots), "EPERM: operation not permitted, unlink 'Old\\a.gcode'");
  assert.equal(scrubServerPaths("open 'c:/snapcon/config.json' failed", roots), "open '[server folder]/config.json' failed");
});

test("a text without a server folder, and anything that is not a text, is left exactly as it is", () => {
  for (const v of ["Not found", "Folder/part.gcode is in use", "", null, undefined, 42, { a: 1 }]) assert.deepEqual(scrubServerPaths(v, ROOTS), v);
  assert.equal(scrubServerPaths("x /mnt/nas/Files/a", { shared: [""], hidden: [null, "/"] }), "x /mnt/nas/Files/a", "an empty or root folder is never used");
});

// The safeguard as server.js mounts it, in front of real routes.
async function served(t, role) {
  const app = express();
  app.use((req, res, next) => { req.user = role ? { role } : null; next(); });
  app.use(makeErrorPathScrubber({ roots: () => ROOTS, isAdmin: req => !!req.user && req.user.role === "admin" }));
  const text = "EACCES: permission denied, open '/home/op/projects/snapcon/users.json'";
  app.get("/top", (req, res) => res.status(500).json({ error: text, code: "x", detail: { path: "/mnt/nas/Files/a.gcode" } }));
  app.get("/results", (req, res) => res.json({ results: [{ ok: true, path: "a.gcode" }, { ok: false, name: "b.gcode", error: "rename '/mnt/nas/Files/b.gcode' failed" }], error: null }));
  app.get("/plain", (req, res) => res.json({ folder: "/mnt/nas/Files", list: ["/home/op/x"] }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise(r => server.once("listening", r));
  t.after(() => server.close());
  return url => new Promise((resolve, reject) => http.get({ host: "127.0.0.1", port: server.address().port, path: url }, res => { let b = ""; res.on("data", d => b += d); res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(b) })); }).on("error", reject));
}

test("a Regular user, a View user and someone not signed in get the error text without the folder; the status and everything else are unchanged", async t => {
  for (const role of ["regular", "view", null]) {
    const get = await served(t, role);
    const top = await get("/top");
    assert.equal(top.status, 500);
    assert.deepEqual(top.body, { error: "EACCES: permission denied, open '[server folder]/users.json'", code: "x", detail: { path: "/mnt/nas/Files/a.gcode" } }, String(role));
    assert.deepEqual((await get("/results")).body, { results: [{ ok: true, path: "a.gcode" }, { ok: false, name: "b.gcode", error: "rename 'b.gcode' failed" }], error: null });
    // Only error texts are touched: a route that answers with a folder on purpose still does.
    assert.deepEqual((await get("/plain")).body, { folder: "/mnt/nas/Files", list: ["/home/op/x"] });
  }
});

test("an Admin gets the whole text", async t => {
  const get = await served(t, "admin");
  assert.equal((await get("/top")).body.error, "EACCES: permission denied, open '/home/op/projects/snapcon/users.json'");
  assert.equal((await get("/results")).body.results[1].error, "rename '/mnt/nas/Files/b.gcode' failed");
});

test("server.js mounts it once, in front of every route, with the live folders", () => {
  const src = require("fs").readFileSync(require("path").join(__dirname, "..", "server.js"), "utf8");
  assert.equal((src.match(/makeErrorPathScrubber\(/g) || []).length, 1);
  const at = src.indexOf("app.use(makeErrorPathScrubber(");
  assert.ok(at > 0, "mounted with app.use");
  assert.ok(at < src.indexOf('app.use("/api", auth.makeAuthMiddleware('), "before the routes; who is asking is read when the answer is sent");
  const block = src.slice(at, src.indexOf("\n}));", at));
  assert.match(block, /shared: \[FOLDER\]/, "the G-code folder as it is now, not as it was at start");
  assert.match(block, /BASE_DIR/);
  // With accounts off everyone is the operator (an implicit Admin).
  assert.match(block, /isAdmin: req => !!req\.user && req\.user\.role === "admin",/);
});
