// The "require the operating system's secure store" switch on Settings >
// Remote Access, and its route (owner, 2026-11-29). The behaviour itself is
// tested in test/remote-access/service.test.js; these pin the wiring.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const read = f => fs.readFileSync(path.join(root, f), "utf8");
const serverSrc = read("server.js"), appSrc = read("public/app.js"), html = read("public/index.html");

test("the route is for Admins, passes the value on untouched, and records the change", () => {
  const i = serverSrc.indexOf('app.post("/api/remote-access/token-storage"');
  assert.ok(i > 0);
  const route = serverSrc.slice(i, serverSrc.indexOf("\n});", i));
  assert.match(route, /^app\.post\("\/api\/remote-access\/token-storage", requireAdmin,/);
  assert.match(route, /remoteAccess\.setRequireOsCredentialStore\(req\.body && req\.body\.requireOsCredentialStore\)/);
  assert.match(route, /if \(!r\.ok\) return res\.status\(400\)\.json\(r\);/);
  assert.match(route, /event: "remote-access-token-storage-changed"/);
});

test("the page has a real switch with its label and helper text, both translatable", () => {
  const m = html.match(/<label class="switch-row" for="raRequireOsStore" id="raRequireOsStoreRow"[^>]*>[\s\S]*?<\/label>/);
  assert.ok(m, "switch row");
  assert.match(m[0], /<input type="checkbox" role="switch" id="raRequireOsStore" class="switch-input">/);
  assert.match(m[0], /data-i18n="settings\.remote_access\.require_os_store_label"/);
  assert.match(m[0], /data-i18n="settings\.remote_access\.require_os_store_desc"/);
  for (const loc of ["en", "es"]) {
    const ra = JSON.parse(read(`locales-default/${loc}.json`)).settings.remote_access;
    for (const k of ["require_os_store_label", "require_os_store_desc", "require_os_store_locked", "require_os_store_failed"]) assert.ok(ra[k], `${loc} ${k}`);
  }
});

test("the switch shows the saved choice, and is locked with a reason while Remote Access is on", () => {
  const i = appSrc.indexOf("function renderRemoteAccess(");
  const fn = appSrc.slice(i, appSrc.indexOf("\n}\n", i));
  assert.match(fn, /const lockStore=!gateOk \|\| !!s\.enabled;/);
  assert.match(fn, /req\.disabled=lockStore;/);
  assert.match(fn, /req\.title=\(gateOk && s\.enabled\) \? t\("settings\.remote_access\.require_os_store_locked"\) : "";/);
  assert.match(fn, /if\(document\.activeElement!==req\) req\.checked=!!s\.requireOsCredentialStore;/);
  // A refused change puts the switch back and says why.
  const j = appSrc.indexOf('$("raRequireOsStore").addEventListener("change"');
  assert.ok(j > 0);
  const h = appSrc.slice(j, appSrc.indexOf("\n});", j));
  assert.match(h, /\/api\/remote-access\/token-storage/);
  assert.match(h, /this\.checked=!want;/);
});
