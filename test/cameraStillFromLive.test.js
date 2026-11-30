// test/cameraStillFromLive.test.js — the camera button's still picture from a
// live-only (WebRTC) camera is taken from a frame that was really shown.
//
// Reported 2026-11-28 (Creality SPARKX i7): the camera button showed a black
// picture while Camera view showed the live picture. Cause, measured on the
// printer: the picture was drawn from a <video> that was never put in the
// page and never played. Such a video reports the picture's size but has no
// decoded frame, so the canvas stayed black (brightness 0 in 3 of 3 tries).
// In the page, out of sight, playing, and after its first presented frame,
// the same draw gave a real picture. Nothing to do with printing or idle.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("node:vm");

const src = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
function extractFn(name) {
  const at = src.search(new RegExp("^(?:async )?function " + name + "\\(", "m"));
  assert.ok(at >= 0, "public/app.js has " + name + "()");
  return src.slice(at, src.indexOf("\n}\n", at) + 3);
}
// A page with one WebRTC camera. `frameAfter`: ms until the first frame is
// presented once the video plays (null: never).
function page({ frameAfter = 20, live = null, openFails = false } = {}) {
  const log = [];
  const makeVideo = () => {
    const v = { tag: "video", style: {}, attrs: {}, dataset: {}, inPage: false, playing: false, srcObject: null, videoWidth: 0, videoHeight: 0,
      setAttribute(k, val) { this.attrs[k] = val; },
      play() { log.push("play" + (this.inPage ? " (in the page)" : " (not in the page)")); this.playing = true; return Promise.resolve(); },
      requestVideoFrameCallback(cb) { if (frameAfter != null && this.inPage && this.playing && this.srcObject) setTimeout(() => { this.videoWidth = 1280; this.videoHeight = 720; log.push("frame"); cb(); }, frameAfter); },
      remove() { this.inPage = false; log.push("removed"); } };
    return v;
  };
  const ctx = vm.createContext({
    setTimeout, clearTimeout, Promise, Date, Error, log,
    t: k => k,
    document: { createElement: makeVideo, body: { appendChild(v) { v.inPage = true; log.push("put in the page"); } } },
    CAM_RTC: new Map(live ? [[17, live]] : []),
    openCamRtc: async (id, url, video) => { log.push("open"); if (openFails) throw new Error("signaling HTTP 500"); setTimeout(() => { video.srcObject = { id: "stream" }; }, 5); },
  });
  vm.runInContext("var SNAP_RTC_OWNED=null, CAM_RTC_FRAME_WAIT_MS=8000;\n" + extractFn("camRtcFirstFrame") + "\n" + extractFn("camRtcFrameSource"), ctx);
  return { ctx, log, source: () => vm.runInContext('camRtcFrameSource(17, "http://printer/call")', ctx), owned: () => vm.runInContext("SNAP_RTC_OWNED", ctx) };
}

test("the picture's video is put in the page, played, and handed over only after a frame was presented", async () => {
  const p = page();
  const video = await p.source();
  assert.deepEqual(p.log, ["put in the page", "open", "play (in the page)", "frame"]);
  assert.equal(video.videoWidth, 1280);
  assert.equal(video.inPage, true, "still there for the capture; the caller removes it");
  assert.equal(video.attrs["aria-hidden"], "true");
  assert.match(video.style.cssText, /position:fixed/);
  assert.match(video.style.cssText, /left:-9999px/, "out of sight, but not display:none: a hidden video does not play either");
  assert.equal(p.owned(), 17, "its connection is this dialog's to close");
});

test("no frame in time: it says the live view is not ready and leaves nothing in the page, rather than hand over a black picture", async () => {
  const p = page({ frameAfter: null });
  vm.runInContext("var CAM_RTC_FRAME_WAIT_MS=120;", p.ctx);
  await assert.rejects(p.source(), /fleet\.modal\.snapshot\.webrtc_not_ready/);
  assert.equal(p.log.includes("removed"), true);
});

test("a connection that cannot be made leaves nothing in the page", async () => {
  const p = page({ openFails: true });
  await assert.rejects(p.source(), /signaling HTTP 500/);
  assert.deepEqual(p.log, ["put in the page", "open", "removed"]);
});

test("Camera view's own playing picture is used as it is", async () => {
  const liveVideo = { videoWidth: 1280, videoHeight: 720 };
  const p = page({ live: { video: liveVideo } });
  assert.equal(await p.source(), liveVideo);
  assert.deepEqual(p.log, []);
  assert.equal(p.owned(), null);
});

test("the dialog removes its own video after the capture, and never Camera view's", () => {
  const at = src.indexOf("const video=await camRtcFrameSource(SNAP_PRINTER,rtcPrinter.cameraWebrtcUrl);");
  assert.ok(at > 0);
  const block = src.slice(at, src.indexOf("\n    }catch(e){", at));
  assert.match(block, /try\{ blob=await captureCamRtcFrame\(video\); \}\n\s+finally\{ if\(video\.dataset&&video\.dataset\.camGrab\) video\.remove\(\); \}/);
});
