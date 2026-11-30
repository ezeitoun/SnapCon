// test/customFirmware.test.js — a U1 that runs custom firmware is recognised,
// shown as such, and never has its firmware replaced by accident.
//
// Owner, 2026-11-28: "U1 Pink" runs a custom firmware build. Read from the
// printers (2026-11-28): a stock U1 reports "2.1.2.159_20261110113009" (and
// "1.6.0.267_20260815150420" before it), U1 Pink reports
// "2.1.2-paxx12-develop-258e4ac", both in system.get_device_info.fullversion
// and in Moonraker's printer/info software_version. SnapCon treated both the
// same; the Firmware tab compared the installed version with the image, so a
// custom build never counted as "already on this version" and would have been
// flashed over with stock firmware whenever its printer was selected.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const fw = require("../connectors/firmwareImage");
const ROOT = path.join(__dirname, "..");
const serverSrc = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
const appSrc = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
const html = fs.readFileSync(path.join(ROOT, "public", "index.html"), "utf8");

test("the two stock forms read from real printers are stock; a version that is only numbers is never called custom", () => {
  for (const v of ["2.1.2.159_20261110113009", "1.6.0.267_20260815150420", "2.1.2", "1.6.0.267", "", "   ", null, undefined, 212, {}]) {
    assert.equal(fw.customFirmware(v), null, JSON.stringify(v));
  }
});

test("a version that names a build is custom firmware, with the name it gives", () => {
  assert.deepEqual(fw.customFirmware("2.1.2-paxx12-develop-258e4ac"), { version: "2.1.2-paxx12-develop-258e4ac", name: "paxx12" });
  assert.deepEqual(fw.customFirmware(" v2.1.2-paxx12 "), { version: "v2.1.2-paxx12", name: "paxx12" });
  assert.deepEqual(fw.customFirmware("2.1.2.159_20261110113009-dirty"), { version: "2.1.2.159_20261110113009-dirty", name: "dirty" });
  // What a printer says is shown to people: bounded, and only a plain name is taken from it.
  const long = fw.customFirmware("1.0-" + "x".repeat(300));
  assert.equal(long.version.length, 80);
  assert.equal(long.name.length, 24);
  assert.deepEqual(fw.customFirmware("1.0-<script>"), { version: "1.0-<script>", name: null });
});

test("a firmware update leaves a printer with custom firmware alone unless the operator asked for it by name", () => {
  const custom = "2.1.2-paxx12-develop-258e4ac", stock = "2.1.2.159_20261110113009";
  const why = fw.customFirmwareRefusal("U1 Pink", custom, false);
  assert.match(why, /^U1 Pink runs custom firmware \(2\.1\.2-paxx12-develop-258e4ac\)/);
  assert.match(why, /not updated/);
  assert.equal(fw.customFirmwareRefusal("U1 Pink", custom, true), null, "asked for: allowed");
  assert.equal(fw.customFirmwareRefusal("U1 Navy", stock, false), null);
  assert.equal(fw.customFirmwareRefusal("U1 Navy", null, false), null, "an unread version is unknown, not custom");
});

test("the update route refuses it before the printer is claimed or anything is uploaded, and only an explicit true lifts that", () => {
  const i = serverSrc.indexOf('app.post("/api/firmware-deploy"');
  const route = serverSrc.slice(i, serverSrc.indexOf('\napp.get("/api/firmware-status"', i));
  assert.match(route, /const includeCustomFirmware = b\.includeCustomFirmware === true;/);
  const at = route.indexOf("const customWhy = firmwareImage.customFirmwareRefusal(p.name, current, includeCustomFirmware);");
  assert.ok(at > 0, "asked with the version just read from the printer");
  assert.match(route.slice(at, at + 200), /if \(customWhy\) \{ reject\(p, idx, customWhy, 409\); continue; \}/);
  assert.ok(at > route.indexOf("u1Firmware.getDeviceInfo(p)"), "after the version was read");
  assert.ok(at < route.indexOf("// ---- NO await from here to the claim. ----"), "before the claim");
});

test("the Firmware tab has a switch for it that starts off every time, and sends it with the update", () => {
  const tag = /<input[^>]*id="fwIncludeCustom"[^>]*>/.exec(html);
  assert.ok(tag, "the switch");
  assert.match(tag[0], /type="checkbox" role="switch"/);
  assert.doesNotMatch(tag[0], /\schecked/, "off when the page loads");
  assert.match(appSrc, /includeCustomFirmware: firmwareIncludeCustomEnabled\(\)/);
  // Not one of the stored options: it is never saved, so it is off again next time.
  const save = appSrc.slice(appSrc.indexOf("async function saveFirmwareOptions(){"), appSrc.indexOf("async function saveFirmwareOptions(){") + 400);
  assert.doesNotMatch(save, /fwIncludeCustom|includeCustom/);
});

test("the fleet says which printers run custom firmware, from what the connector has read; the Firmware tab shows it, the card does not", () => {
  assert.equal((serverSrc.match(/customFirmware: firmwareIdentityOf\(conn, p\),/g) || []).length, 2, "both places that build a fleet row");
  const u1 = require("../connectors/snapmaker-u1-klipper"), ws = require("../connectors/snapmaker-u1-klipper-ws");
  assert.equal(typeof u1.getFirmwareIdentity, "function");
  assert.equal(ws.getFirmwareIdentity, u1.getFirmwareIdentity, "one implementation for both U1 connectors");
  // The printer's card does not say so (owner, 2026-11-29: "no need to display
  // it there"): the card is as it was before, and the Firmware tab carries it.
  const brand = appSrc.slice(appSrc.indexOf("function brandHtml(p){"), appSrc.indexOf("\n}", appSrc.indexOf("function brandHtml(p){")));
  assert.doesNotMatch(brand, /customFirmware/);
  const sig = appSrc.slice(appSrc.indexOf("function cardSignature(p){"), appSrc.indexOf("\n}", appSrc.indexOf("function cardSignature(p){")));
  assert.doesNotMatch(sig, /customFirmware/);
  assert.doesNotMatch(appSrc, /hdr-customfw/);
  const en = require("../locales-default/en.json"), es = require("../locales-default/es.json");
  for (const k of ["custom_firmware", "custom_firmware_title"]) { assert.ok(en.fleet.card[k], "en " + k); assert.ok(es.fleet.card[k], "es " + k); }
  // The Firmware tab's row carries the same tag, with the version as its tooltip.
  assert.match(appSrc, /customFw\?` <span class="fwcustom" title="\$\{esc\(customFw\.version\)\}">\$\{esc\(t\("settings\.firmware\.custom_tag"\)\)\}<\/span>`:""/);
  for (const k of ["include_custom_label", "include_custom_desc", "custom_tag"]) { assert.ok(en.settings.firmware[k], "en " + k); assert.ok(es.settings.firmware[k], "es " + k); }
});

test("what the connector remembers: nothing until the printer has answered, then its answer, re-asked now and then; a printer that does not answer costs one try a minute", async () => {
  const u1 = require("../connectors/snapmaker-u1-klipper");
  const asked = []; let answer = "2.1.2-paxx12-develop-258e4ac", now = 1_000_000;
  const id = u1._firmwareIdentityFor({ now: () => now, read: async p => { asked.push(p.id); if (answer instanceof Error) throw answer; return answer; } });
  const tick = () => new Promise(r => setImmediate(r));
  const times = k => asked.filter(x => x === k).length;
  const p = { id: "p_1", url: "http://printer" };
  assert.equal(id(p), null, "not known yet; asking has started");
  assert.equal(id(p), null);
  await tick();
  assert.equal(times("p_1"), 1, "one question at a time");
  assert.deepEqual(id(p), { version: answer, name: "paxx12" });
  now += 9 * 60 * 1000; id(p); await tick(); assert.equal(times("p_1"), 1, "still fresh");
  now += 2 * 60 * 1000; answer = "2.1.2.159_20261110113009"; id(p); await tick(); assert.equal(times("p_1"), 2, "asked again after ten minutes");
  assert.equal(id(p), null, "stock now: no longer custom");
  // A printer that does not answer is retried a minute later, not on every call.
  const q = { id: "p_2", url: "http://other" }; answer = new Error("timeout");
  id(q); await tick(); id(q); id(q); await tick(); assert.equal(times("p_2"), 1);
  now += 61 * 1000; id(q); await tick(); assert.equal(times("p_2"), 2);
  // A printer moved to another address is asked again at once.
  now += 1000; answer = "2.1.2-paxx12"; id({ id: "p_1", url: "http://moved" }); await tick(); assert.equal(times("p_1"), 3);
});

test("only a real answer from a connector counts: a simulated printer is never tagged", () => {
  // Seen on the farm, 2026-11-29: the Virtual U1 wraps every U1 function as an
  // asynchronous one, so its answer was a promise, reached the page as {} and
  // drew "Custom firmware" on a simulated printer.
  const vm = require("node:vm");
  const at = serverSrc.indexOf("function firmwareIdentityOf(conn, p) {");
  assert.ok(at > 0);
  const f = vm.runInNewContext("(" + serverSrc.slice(at, serverSrc.indexOf("\n}\n", at) + 2) + ")");
  const real = { version: "2.1.2-paxx12", name: "paxx12" };
  assert.equal(f({ getFirmwareIdentity: () => real }, {}), real);
  for (const answer of [null, undefined, {}, Promise.resolve(real), "2.1.2-paxx12", { version: "" }, { version: 5 }, { name: "paxx12" }]) {
    assert.equal(f({ getFirmwareIdentity: () => answer }, {}), null);
  }
  assert.equal(f({}, {}), null); assert.equal(f(null, {}), null);
  const route = serverSrc.slice(serverSrc.indexOf('app.post("/api/camera-live"'), serverSrc.indexOf('app.post("/api/camera-live"') + 900);
  assert.match(route, /const id = c\.liveCameraSignal \? firmwareIdentityOf\(c, p\) : null;/);
});
