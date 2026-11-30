// test/paxxLiveCamera.test.js — live video from the camera button for
// printers on paxx12 firmware (owner, 2026-11-29).
//
// Stock U1 firmware gives still pictures only. paxx12 firmware also serves
// live video: one WebRTC service per camera ("case" at /webcam/webrtc, a USB
// camera at /webcam2/webrtc), read from a real printer. A browser on SnapCon's
// page cannot call that service itself (the printer answers no cross-site
// request), so SnapCon passes the two connection messages on; the video goes
// from the printer to the browser directly.
//
// A box on Settings > View, shown only when a printer on paxx12 firmware is in
// the fleet, chooses per browser: Snapshot (default) or Live video, and which
// camera: Case, USB or Both. It changes the camera button of those printers
// only; Camera view keeps its still pictures.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("node:vm");
const u1 = require("../connectors/snapmaker-u1-klipper");
const ROOT = path.join(__dirname, "..");
const serverSrc = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
const appSrc = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
const html = fs.readFileSync(path.join(ROOT, "public", "index.html"), "utf8");

test("the cameras a printer can show live are the ones it lists itself", () => {
  const caseCam = { name: "case", service: "webrtc-camerastreamer", enabled: true, stream_url: "/webcam/webrtc", snapshot_url: "/webcam/snapshot.jpg" };
  const usbCam = { name: "usb", service: "webrtc-camerastreamer", enabled: true, stream_url: "/webcam2/webrtc" };
  assert.deepEqual(u1._liveCamerasFrom([caseCam]), ["case"]);
  assert.deepEqual(u1._liveCamerasFrom([usbCam, caseCam]), ["case", "usb"]);
  assert.deepEqual(u1._liveCamerasFrom([{ ...caseCam, enabled: false }]), []);
  assert.deepEqual(u1._liveCamerasFrom([{ ...caseCam, service: "mjpegstreamer-adaptive" }, { ...usbCam, stream_url: "http://elsewhere/webcam2/webrtc" }]), [], "another service or address is not this one");
  for (const v of [null, undefined, [], "x", [null, 3]]) assert.deepEqual(u1._liveCamerasFrom(v), []);
});

test("only the two connection messages are passed on, rebuilt from what is allowed", () => {
  const m = u1._liveCameraMessage;
  assert.deepEqual(m({ type: "request", res: "9999", iceServers: [{ urls: "stun:evil" }], timeout_s: 99999 }), { type: "request", keepAlive: true, iceServers: [] });
  assert.deepEqual(m({ type: "answer", id: "pc-12_ab", sdp: "v=0\r\n", extra: 1 }), { type: "answer", id: "pc-12_ab", sdp: "v=0\r\n" });
  for (const bad of [null, "request", {}, { type: "remote_candidate", id: "x", candidates: [] }, { type: "offer", sdp: "v=0" }, { type: "answer", id: "x" }, { type: "answer", id: "a b", sdp: "v=0" },
    { type: "answer", id: "x".repeat(81), sdp: "v=0" }, { type: "answer", id: "x", sdp: "v".repeat(20001) }, { type: "answer", id: 5, sdp: "v=0" }]) assert.equal(m(bad), null, JSON.stringify(bad).slice(0, 60));
});

test("the request goes to the printer's own address for that camera, and what comes back is cut to an offer", async () => {
  const calls = [];
  const signal = u1._liveCameraSignalWith(async (url, ms, opts) => { calls.push({ url, method: opts.method, type: opts.headers["Content-Type"], body: JSON.parse(opts.body) });
    return { ok: true, text: async () => JSON.stringify({ type: "offer", id: "pc1", sdp: "v=0\r\n", iceServers: [{ urls: "stun:x" }], secret: "y" }) }; });
  const p = { url: "http://printer.test" };
  assert.deepEqual(await signal(p, "case", { type: "request" }), { type: "offer", id: "pc1", sdp: "v=0\r\n" });
  await signal(p, "usb", { type: "request" });
  assert.deepEqual(calls.map(c => c.url), ["http://printer.test/webcam/webrtc", "http://printer.test/webcam2/webrtc"]);
  assert.deepEqual([calls[0].method, calls[0].type, calls[0].body], ["POST", "application/json", { type: "request", keepAlive: true, iceServers: [] }]);
  // Anything else is refused before the printer is contacted.
  const before = calls.length;
  for (const [cam, msg] of [["front", { type: "request" }], ["../x", { type: "request" }], ["case", { type: "reboot" }]]) {
    await assert.rejects(signal(p, cam, msg), e => e.status === 400 && typeof e.publicMessage === "string");
  }
  assert.equal(calls.length, before);
  // A printer that answers something else is an error, never passed through.
  const odd = u1._liveCameraSignalWith(async () => ({ ok: true, text: async () => "<html>" }));
  await assert.rejects(odd(p, "case", { type: "request" }));
});

test("the fleet row says which live cameras a paxx12 printer has; a stock printer is not asked", async () => {
  const asked = [];
  const id = u1._firmwareIdentityFor({ now: () => 1, read: async p => { asked.push(p.id); return p.id === "pink" ? { version: "2.1.2-paxx12-develop-258e4ac", cameras: ["case", "usb"] } : { version: "2.1.2.159_20261110113009", cameras: [] }; } });
  id({ id: "pink", url: "a" }); id({ id: "navy", url: "b" });
  await new Promise(r => setImmediate(r));
  assert.deepEqual(id({ id: "pink", url: "a" }), { version: "2.1.2-paxx12-develop-258e4ac", name: "paxx12", liveCameras: ["case", "usb"] });
  assert.equal(id({ id: "navy", url: "b" }), null);
});

test("the route: signed in, a printer the person may see, and a camera that printer really has", () => {
  const i = serverSrc.indexOf('app.post("/api/camera-live", requireAuth,');
  assert.ok(i > 0);
  const route = serverSrc.slice(i, serverSrc.indexOf("\n});", i));
  assert.match(route, /if \(!p \|\| !printerVisibleTo\(req\.user, p\)\) return res\.status\(400\)\.json\(\{ error: "Unknown printer" \}\);/, "the same answer as the snapshot and stream routes");
  assert.match(route, /!id\.liveCameras\.includes\(camera\)/);
  assert.match(route, /await c\.liveCameraSignal\(p, camera, b\.message\)/);
  assert.doesNotMatch(route, /e\.message/, "the printer's or the system's own error text is not sent on");
});

// ---- the page ----
function fn(name) { const at = appSrc.search(new RegExp("^(?:async )?function " + name + "\\(", "m")); assert.ok(at >= 0, name); return appSrc.slice(at, appSrc.indexOf("\n}\n", at) + 3); }
function page(stored = {}) {
  const ctx = vm.createContext({ localStorage: { getItem: k => (k in stored ? stored[k] : null) }, Array });
  vm.runInContext('var PAXX_CAM_MODES=["snapshot","live"], PAXX_CAM_WHICH=["case","usb","both"];\n' + fn("paxxCamPrefs") + fn("paxxLiveCameras"), ctx);
  return (code) => JSON.parse(JSON.stringify(vm.runInContext(code, ctx) ?? null));
}
const pink = cams => JSON.stringify({ id: 19, customFirmware: { version: "2.1.2-paxx12", name: "paxx12", liveCameras: cams } });

test("the choice is this browser's: Snapshot and the case camera until someone chooses otherwise", () => {
  assert.deepEqual(page()("paxxCamPrefs()"), { mode: "snapshot", which: "case" });
  assert.deepEqual(page({ "snapcon-camera-button": "live", "snapcon-paxx-camera-which": "both" })("paxxCamPrefs()"), { mode: "live", which: "both" });
  assert.deepEqual(page({ "snapcon-camera-button": "video", "snapcon-paxx-camera-which": "<b>" })("paxxCamPrefs()"), { mode: "snapshot", which: "case" }, "an unknown stored value is the default");
});

test("which cameras the button shows live: only on a paxx12 printer, only cameras it has, else the snapshot", () => {
  const run = (cams, mode, which) => page()(`paxxLiveCameras(${pink(cams)}, {mode:"${mode}",which:"${which}"})`);
  assert.equal(run(["case", "usb"], "snapshot", "both"), null, "Snapshot chosen");
  assert.deepEqual(run(["case", "usb"], "live", "case"), ["case"]);
  assert.deepEqual(run(["case", "usb"], "live", "usb"), ["usb"]);
  assert.deepEqual(run(["case", "usb"], "live", "both"), ["case", "usb"]);
  assert.deepEqual(run(["case"], "live", "both"), ["case"], "Both, with no USB camera connected: the one there is");
  assert.equal(run(["case"], "live", "usb"), null, "USB chosen, none connected: the snapshot");
  assert.equal(run([], "live", "case"), null);
  const p = page();
  assert.equal(p(`paxxLiveCameras({id:1,customFirmware:null}, {mode:"live",which:"case"})`), null, "stock firmware");
  assert.equal(p(`paxxLiveCameras({id:1,customFirmware:{version:"1-other",name:"other",liveCameras:["case"]}}, {mode:"live",which:"case"})`), null, "another custom firmware is not assumed to work the same");
});

test("the box is on the View tab; the dialog closes its own live connections; the texts exist in both languages", () => {
  // What the box holds and when it shows is in test/camerasViewBox.test.js.
  const prefs = html.indexOf('id="tab-prefs"'), next = html.indexOf('class="set-panel"', prefs + 10);
  assert.ok(html.indexOf('id="paxxCard"') > prefs && html.indexOf('id="paxxCard"') < next, "inside the View tab");
  assert.match(fn("closeSnapshot"), /closePaxxLive\(\);/);
  const en = require("../locales-default/en.json"), es = require("../locales-default/es.json");
  for (const k of ["paxx_camera_label", "paxx_camera_snapshot", "paxx_camera_live", "paxx_which_case", "paxx_which_usb", "paxx_which_both"]) { assert.ok(en.settings.view[k], "en " + k); assert.ok(es.settings.view[k], "es " + k); }
  for (const k of ["paxx_live_failed", "paxx_cam_case", "paxx_cam_usb"]) { assert.ok(en.fleet.camera[k], "en " + k); assert.ok(es.fleet.camera[k], "es " + k); }
});
