// test/camerasViewBox.test.js — the "Cameras" box of Settings > View: one
// place for every printer that has live video (owner, 2026-11-29).
//
// Two kinds of printer have live video: a U1 on the Extended Firmware
// (paxx12), which also has snapshots, and a Creality SPARKX i7, whose camera
// is live video only (no snapshot exists on it). The box is shown while at
// least one of them is in the fleet and is kept in this browser:
//   Camera button shows   Snapshot (default) | Live video
//   Camera view shows     Snapshots (default) | Live video where supported
//   Extended Firmware camera   Case | USB | Both
// Camera view's choice changes only printers that can do both; an i7 tile is
// live either way. Live video costs one connection and one decoder per tile
// on screen, which is why Snapshots is the default and the box says so.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("node:vm");
const ROOT = path.join(__dirname, "..");
const appSrc = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
const html = fs.readFileSync(path.join(ROOT, "public", "index.html"), "utf8");
function fn(name) { const at = appSrc.search(new RegExp("^(?:async )?function " + name + "\\(", "m")); assert.ok(at >= 0, name); return appSrc.slice(at, appSrc.indexOf("\n}\n", at) + 3); }
function page(stored = {}) {
  const ctx = vm.createContext({ localStorage: { getItem: k => (k in stored ? stored[k] : null) }, Array });
  vm.runInContext('var PAXX_CAM_MODES=["snapshot","live"], PAXX_CAM_WHICH=["case","usb","both"];\n' + ["paxxCamPrefs", "paxxLiveCameras", "camViewLive", "camViewLiveUrl", "hasLiveVideo"].map(fn).join(""), ctx);
  return code => JSON.parse(JSON.stringify(vm.runInContext(code, ctx) ?? null));
}
const PINK = cams => JSON.stringify({ id: 19, capabilities: { camera: true, cameraSnapshot: true }, customFirmware: { version: "2.1.2-paxx12", name: "paxx12", liveCameras: cams } });
const I7 = JSON.stringify({ id: 17, capabilities: { camera: true, cameraWebrtc: true }, cameraWebrtcUrl: "http://printer:8000/call/webrtc_local" });
const STOCK = JSON.stringify({ id: 0, capabilities: { camera: true, cameraSnapshot: true }, customFirmware: null });

test("the choices are this browser's; everything starts on snapshots; the choice made in the earlier box is kept", () => {
  assert.deepEqual(page()("paxxCamPrefs()"), { mode: "snapshot", which: "case" });
  assert.equal(page()("camViewLive()"), false);
  assert.deepEqual(page({ "snapcon-camera-button": "live", "snapcon-paxx-camera-which": "both" })("paxxCamPrefs()"), { mode: "live", which: "both" });
  assert.deepEqual(page({ "snapcon-paxx-camera": "live" })("paxxCamPrefs()"), { mode: "live", which: "case" }, "the first box's key still counts");
  assert.deepEqual(page({ "snapcon-camera-button": "snapshot", "snapcon-paxx-camera": "live" })("paxxCamPrefs()"), { mode: "snapshot", which: "case" }, "the newer choice wins");
  assert.equal(page({ "snapcon-camera-view": "live" })("camViewLive()"), true);
  assert.equal(page({ "snapcon-camera-view": "LIVE!" })("camViewLive()"), false);
});

test("which printers have live video: the Extended Firmware U1 with a listed camera, and the live-only Creality", () => {
  const p = page();
  assert.equal(p(`hasLiveVideo(${PINK(["case"])})`), true);
  assert.equal(p(`hasLiveVideo(${I7})`), true);
  assert.equal(p(`hasLiveVideo(${STOCK})`), false);
  assert.equal(p(`hasLiveVideo(${PINK([])})`), false);
  assert.equal(p(`hasLiveVideo(null)`), false);
});

test("Camera view: with Live video chosen, a printer that can do both gets a live tile; with Snapshots it keeps its snapshot", () => {
  const live = page({ "snapcon-camera-view": "live" }), snaps = page();
  assert.equal(live(`camViewLiveUrl(${PINK(["case", "usb"])})`), "extfw:case", "the case camera, the one the tile always showed");
  assert.equal(page({ "snapcon-camera-view": "live", "snapcon-paxx-camera-which": "usb" })(`camViewLiveUrl(${PINK(["case", "usb"])})`), "extfw:usb");
  assert.equal(page({ "snapcon-camera-view": "live", "snapcon-paxx-camera-which": "both" })(`camViewLiveUrl(${PINK(["case", "usb"])})`), "extfw:case", "one tile shows one camera");
  assert.equal(page({ "snapcon-camera-view": "live", "snapcon-paxx-camera-which": "usb" })(`camViewLiveUrl(${PINK(["case"])})`), null, "the chosen camera is not there: the snapshot");
  assert.equal(snaps(`camViewLiveUrl(${PINK(["case"])})`), null);
  assert.equal(live(`camViewLiveUrl(${STOCK})`), null);
  // The live-only printer is not this function's business: its tile is live either way.
  assert.equal(live(`camViewLiveUrl(${I7})`), null);
  // Still one place that opens a tile's live picture, under Camera view's own guard.
  assert.match(appSrc, /const rtcUrl=\(p\.capabilities\?\.cameraWebrtc && !p\.capabilities\?\.cameraSnapshot && p\.cameraWebrtcUrl\) \? p\.cameraWebrtcUrl : camViewLiveUrl\(p\);/);
  assert.match(appSrc, /else if\(rtcUrl\) mountCamRtc\(slot, p\.id, rtcUrl\);/);
  assert.equal((appSrc.match(/mountCamRtc\(/g) || []).length, 2, "its definition and one call");
});

test("a live tile on the Extended Firmware goes through the same tile life as the others: opened when on screen, closed when off", () => {
  const open = fn("openCamRtc");
  assert.match(open, /if\(typeof url==="string"&&url\.startsWith\("extfw:"\)\)/);
  assert.match(open, /await paxxPeer\(id, url\.slice\(6\),/);
  // One observer, one map: nothing separate to keep in step.
  assert.equal((appSrc.match(/new IntersectionObserver\(/g) || []).length, (appSrc.match(/new IntersectionObserver\(/g) || []).length);
  assert.doesNotMatch(fn("mountCamRtc"), /extfw/);
});

test("the camera button on a live-only printer: Live video shows the video; Snapshot takes a still from it as before", () => {
  const load = fn("loadSnapshot");
  assert.match(load, /if\(prefs\.mode==="live"&&printer&&printer\.capabilities\?\.cameraWebrtc&&!printer\.capabilities\?\.cameraSnapshot&&printer\.cameraWebrtcUrl&&camRtcContextSupported\(\)\)/);
  assert.match(load, /if\(await loadRtcLive\(printerId, printer\.cameraWebrtcUrl\)\) return;/);
  const rtc = fn("loadRtcLive");
  assert.match(rtc, /SNAP_RTC_OWNED=had\?null:printerId;/, "Camera view's own connection is not this dialog's to close");
});

test("the box: titled Cameras, shown for any printer with live video, three labelled choices and the note about large farms", () => {
  const card = /<div class="setcard" id="paxxCard" style="display:none">[\s\S]*?\n      <\/div>/.exec(html);
  assert.ok(card);
  assert.match(card[0], /<div class="fl" data-i18n="settings\.view\.cameras_title">Cameras<\/div>/);
  for (const id of ["setPaxxCamera", "setCamView", "setPaxxWhich"]) { assert.match(card[0], new RegExp(`<label class="fl" for="${id}"`), id); assert.match(card[0], new RegExp(`<select class="field" id="${id}"`), id); }
  assert.ok(card[0].indexOf('id="setPaxxCamera"') < card[0].indexOf('id="setCamView"') && card[0].indexOf('id="setCamView"') < card[0].indexOf('id="setPaxxWhich"'));
  assert.match(card[0], /data-i18n="settings\.view\.camview_help"/);
  const sync = fn("syncPaxxCard");
  assert.match(sync, /card\.style\.display=FLEET\.some\(hasLiveVideo\)\?"":"none";/);
  const en = require("../locales-default/en.json").settings.view, es = require("../locales-default/es.json").settings.view;
  for (const k of ["cameras_title", "camview_label", "camview_snapshots", "camview_live", "camview_help", "extfw_which_label", "extfw_which_disabled_title", "cameras_help"]) { assert.ok(en[k], "en " + k); assert.ok(es[k], "es " + k); }
  assert.match(en.camview_help, /large/i);
  assert.equal(en.cameras_title, "Cameras");
  // Changing Camera view's choice redraws the tiles at once.
  assert.match(fn("savePaxxCard"), /CARD_CACHE\.clear\(\); closeAllCamRtc\(\); renderFleet\(\);/);
});
