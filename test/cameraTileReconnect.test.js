// test/cameraTileReconnect.test.js — a live Camera view tile whose connection
// drops reconnects by itself.
//
// Reported by the owner, 2026-11-29: the Creality SPARKX i7's tile
// "disconnected and gets back once scroll again to see it". A connection that
// dropped was only cleaned up; the tile stayed dark until a scroll made the
// visibility observer fire again. A tile that was showing a picture, is still
// in the page and is on screen now reconnects after a short wait that grows
// when it keeps failing. A tile that is off screen is left to the observer,
// and the camera button's dialog is not a tile.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("node:vm");
const appSrc = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
function fn(name) { const at = appSrc.search(new RegExp("^(?:async )?function " + name + "\\(", "m")); assert.ok(at >= 0, name); return appSrc.slice(at, appSrc.indexOf("\n}\n", at) + 3); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

function page({ onScreen = true, tile = true, openFails = 0 } = {}) {
  const opened = [];
  const video = { isConnected: true, dataset: tile ? { camrtc: "17" } : {}, srcObject: {}, getBoundingClientRect: () => (onScreen ? { width: 300, top: 100, bottom: 300 } : { width: 300, top: 5000, bottom: 5200 }) };
  const ctx = vm.createContext({ setTimeout, clearTimeout, Date, Math, Map, Promise, window: { innerHeight: 900 }, opened, video });
  vm.runInContext(`var CAM_RTC=new Map(), CAM_RTC_RETRY=new Map(), CAM_RTC_HIDE=new Map(), CAM_RTC_RETRY_MS=[15,30,60], fails=${openFails};
    async function openCamRtc(id,url,v){ opened.push(id+" "+url); if(fails>0){ fails--; throw new Error("no"); } const pc={}; CAM_RTC.set(id,{pc,video:v,url,state:"connected",stream:{}}); return CAM_RTC.get(id); }
    ` + ["camRtcCleanupEntry", "closeCamRtc", "camRtcTileOnScreen", "camRtcRetryDelay", "camRtcReconnectLater", "camRtcDropped"].map(fn).join(""), ctx);
  const up = state => vm.runInContext(`(function(){ const pc={close(){}}; CAM_RTC.set(17,{pc,video,url:"http://printer/call",state:${JSON.stringify(state)},stream:{}}); return pc; })()`, ctx);
  return { ctx, opened, video, up, drop: pc => { ctx.__pc = pc; vm.runInContext("camRtcDropped(17, __pc)", ctx); }, has: () => vm.runInContext("CAM_RTC.has(17)", ctx) };
}

test("a tile that was showing a picture and is on screen reconnects by itself", async () => {
  const p = page();
  p.drop(p.up("connected"));
  assert.equal(p.has(), false, "the dropped connection is cleaned up at once");
  assert.deepEqual(p.opened, [], "after a short wait, not in the same breath");
  await sleep(40);
  assert.deepEqual(p.opened, ["17 http://printer/call"]);
  assert.equal(p.has(), true);
});

test("a tile off screen, or no longer in the page, is left to the observer", async () => {
  const off = page({ onScreen: false });
  off.drop(off.up("connected")); await sleep(40);
  assert.deepEqual(off.opened, []);
  const gone = page();
  const pc = gone.up("connected"); gone.video.isConnected = false; gone.drop(pc); await sleep(40);
  assert.deepEqual(gone.opened, []);
});

test("the camera button's dialog is not a tile, and a connection that never came up is not retried", async () => {
  const dialog = page({ tile: false });
  dialog.drop(dialog.up("connected")); await sleep(40);
  assert.deepEqual(dialog.opened, []);
  const never = page();
  never.drop(never.up("connecting")); await sleep(40);
  assert.deepEqual(never.opened, [], "a camera that cannot be reached keeps its message, as before");
});

test("it keeps trying while it fails, each wait longer than the last, and gives up after a few", async () => {
  const p = page({ openFails: 99 });
  p.drop(p.up("connected"));
  await sleep(400);
  // One try per wait in the list (three in this test's short list; five on the page).
  assert.equal(p.opened.length, 3, "as many tries as there are waits, then it stops: " + p.opened.length);
  const delay = n => vm.runInContext(`camRtcRetryDelay(${n})`, p.ctx);
  assert.deepEqual([delay(0), delay(1), delay(2), delay(9)], [15, 30, 60, 60]);
});

test("closing a tile (scrolled away, another view) cancels a reconnection that was waiting", async () => {
  const p = page();
  p.drop(p.up("connected"));
  vm.runInContext("closeCamRtc(17)", p.ctx);
  await sleep(40);
  assert.deepEqual(p.opened, []);
});

test("both kinds of live tile go through it, and a picture that arrives marks the tile as up", () => {
  const open = fn("openCamRtc");
  assert.equal((open.match(/camRtcDropped\(id, pc\);/g) || []).length, 2, "the live-only camera and the Extended Firmware camera");
  assert.doesNotMatch(open, /camRtcCleanupEntry\(cur\); CAM_RTC\.delete\(id\);/, "no second, silent way to drop");
  assert.equal((open.match(/camRtcUp\(id\);/g) || []).length, 2);
  assert.match(appSrc, /const CAM_RTC_RETRY_MS=\[2000,5000,10000,20000,30000\];/);
});

// ---- the picture is kept when the printer's card is redrawn ----
// Found while checking the report above: every redraw of the card (any change
// on the printer) closed the live picture and opened a new connection; the
// tile was dark for 5 to 9 seconds each time, and stayed dark when the new
// connection failed. The session now passes to the new card's tile.
// Scrolling a tile away and back (owner, 2026-11-29): it came back black and
// then the picture appeared, because a tile closed its connection the moment
// it left the screen. It now keeps the connection for a short while after
// leaving, so scrolling back within that time shows the picture at once; and
// when it does close, the tile keeps its last frame instead of going black.
function hidePage({ grace = 40 } = {}) {
  const closed = [], posters = [];
  const ctx = vm.createContext({ parseInt, setTimeout, clearTimeout, Map, closed, posters, window: { innerHeight: 900 } });
  vm.runInContext(`var CAM_RTC=new Map(), CAM_RTC_HIDE=new Map(), CAM_RTC_HIDE_GRACE_MS=${grace};
    function closeCamRtc(id){ closed.push(id); CAM_RTC.delete(id); }
    function camRtcKeepLastFrame(v){ posters.push(v.name); }
    ` + ["camRtcTileOnScreen", "camRtcTileShown", "camRtcTileHidden"].map(fn).join(""), ctx);
  const el = (name, o = {}) => ({ name, dataset: { camrtc: "17" }, isConnected: true, top: 5000, getBoundingClientRect() { return { width: 300, top: this.top, bottom: this.top + 200 }; }, ...o });
  return { ctx, closed, posters, el, run: code => vm.runInContext(code, ctx) };
}

test("a tile that leaves the screen keeps its connection for a while; back in time, nothing was closed", async () => {
  const p = hidePage(); const tile = p.el("tile"); p.ctx.tile = tile;
  p.run("CAM_RTC.set(17,{video:tile}); camRtcTileHidden(tile)");
  assert.deepEqual(p.closed, [], "not closed the moment it leaves");
  await sleep(15);
  tile.top = 100; p.run("camRtcTileShown(tile)");          // scrolled back
  await sleep(60);
  assert.deepEqual(p.closed, [], "the waiting close was cancelled");
  assert.deepEqual(p.posters, []);
});

test("a tile that stays away is closed after the wait, and keeps its last frame instead of going black", async () => {
  const p = hidePage(); const tile = p.el("tile"); p.ctx.tile = tile;
  p.run("CAM_RTC.set(17,{video:tile}); camRtcTileHidden(tile)");
  await sleep(80);
  assert.deepEqual(p.posters, ["tile"], "the last frame is kept first");
  assert.deepEqual(p.closed, [17]);
  // Reported hidden twice: still one close.
  const q = hidePage(); const t2 = q.el("t2"); q.ctx.t2 = t2;
  q.run("CAM_RTC.set(17,{video:t2}); camRtcTileHidden(t2); camRtcTileHidden(t2)");
  await sleep(80);
  assert.deepEqual(q.closed, [17]);
});

test("a card that is redrawn keeps its live picture: the old element leaving the page does not close the session", async () => {
  const p = hidePage();
  const oldEl = p.el("old", { isConnected: false }), newEl = p.el("new", { top: 100 });
  p.ctx.oldEl = oldEl; p.ctx.newEl = newEl;
  // The session has passed to the new element; the old one is reported as gone.
  p.run("CAM_RTC.set(17,{video:newEl}); camRtcTileHidden(oldEl)");
  await sleep(80);
  assert.deepEqual(p.closed, [], "not the old element's to close, now or later");
  // An element that left the page while still holding the session (the printer's card is gone): closed at once.
  p.run("CAM_RTC.set(17,{video:oldEl}); camRtcTileHidden(oldEl)");
  assert.deepEqual(p.closed, [17]);
  // No session and the element gone: nothing to do.
  p.run("camRtcTileHidden(oldEl)");
  assert.deepEqual(p.closed, [17]);
});

test("the redraw hands the session on, and closes it only when the new card has no tile for it", () => {
  const i = appSrc.indexOf("function reconcileFleetCards(");
  const rec = appSrc.slice(i, appSrc.indexOf("\n}\n", i));
  assert.match(rec, /cached\.el\.remove\(\); closeCamStream\(p\.id\);/);
  assert.match(rec, /if\(rebuilt && cached\) camRtcAfterRedraw\(p\.id, el\);/);
  assert.ok(rec.indexOf("camRtcAfterRedraw(p.id, el)") > rec.indexOf("mountCamRtc(slot, p.id, rtcUrl)"), "after the new tile was mounted");
  assert.doesNotMatch(rec, /closeCamRtc\(p\.id\)/, "the redraw itself closes nothing");
  // camRtcAfterRedraw: kept when the session's video is inside the new card, closed otherwise.
  const closed = [];
  const ctx = vm.createContext({ closed });
  vm.runInContext("var CAM_RTC=new Map(); function closeCamRtc(id){ closed.push(id); }\n" + fn("camRtcAfterRedraw"), ctx);
  const inside = { dataset: { camrtc: "17" } }; ctx.inside = inside; ctx.card = { contains: x => x === inside };
  vm.runInContext("CAM_RTC.set(17,{video:inside}); camRtcAfterRedraw(17, card)", ctx); assert.deepEqual(closed, []);
  vm.runInContext("CAM_RTC.set(17,{video:{dataset:{camrtc:'17'}}}); camRtcAfterRedraw(17, card)", ctx); assert.deepEqual(closed, [17], "a tile the new card does not hold");
  vm.runInContext("CAM_RTC.set(18,{video:null}); camRtcAfterRedraw(18, card); camRtcAfterRedraw(99, card)", ctx); assert.deepEqual(closed, [17, 18]);
  // The camera button's dialog: its video is not a tile, and a redraw of the
  // card leaves its session alone. This was the camera button's "still
  // connecting" on the first press after loading the page.
  vm.runInContext("CAM_RTC.set(32,{video:{dataset:{camGrab:'1'}}}); camRtcAfterRedraw(32, card)", ctx);
  assert.deepEqual(closed, [17, 18], "the dialog's session survives the card's redraw");
  const mount = fn("mountCamRtc");
  assert.match(mount, /if\(entry&&entry\.url!==url\)\{ closeCamRtc\(id\); entry=null; \}/, "a session for another address is not taken over");
  assert.match(mount, /if\(entry\)\{ entry\.video=video; if\(entry\.stream\) video\.srcObject=entry\.stream; \}/);
});

test("the observer cancels a waiting close when a tile is back on screen; closing on purpose cancels it too; the wait is 20 s", () => {
  const obs = fn("camRtcObserver");
  assert.match(obs, /if\(e\.isIntersecting\)\{\n\s+camRtcTileShown\(el\);/);
  assert.match(fn("closeCamRtc"), /const h=CAM_RTC_HIDE\.get\(id\);\n\s+if\(h\)\{ clearTimeout\(h\.timer\); CAM_RTC_HIDE\.delete\(id\); \}/);
  assert.match(fn("closeAllCamRtc"), /CAM_RTC_HIDE\.clear\(\);/);
  assert.match(appSrc, /let CAM_RTC_HIDE_GRACE_MS=20000;/);
  // The last frame: drawn small, set as the video's poster, never allowed to throw.
  const keep = fn("camRtcKeepLastFrame");
  assert.match(keep, /video\.poster=/);
  assert.match(keep, /try\{/);
});

test("the printer is asked as soon as the browser has its usable address, not after a four-second wait", async () => {
  const mk = () => { const l = {}; return { iceGatheringState: "gathering", addEventListener: (k, f) => { l[k] = f; }, removeEventListener: (k) => { delete l[k]; }, fire: (k, e) => l[k] && l[k](e), listeners: l }; };
  const ctx = vm.createContext({ setTimeout, clearTimeout, Promise });
  vm.runInContext(fn("camRtcGatheringComplete"), ctx);
  const wait = pc => { ctx.pc = pc; const t0 = Date.now(); return vm.runInContext("camRtcGatheringComplete(pc)", ctx).then(() => Date.now() - t0); };
  // A hidden-name host address is not enough; the reflexive one is.
  const a = mk(); const pa = wait(a);
  a.fire("icecandidate", { candidate: { type: "host" } });
  setTimeout(() => a.fire("icecandidate", { candidate: { type: "srflx" } }), 30);
  const ta = await pa;
  assert.ok(ta >= 150 && ta < 1000, "about 150 ms after that address: " + ta);
  assert.deepEqual(Object.keys(a.listeners), [], "its listeners are removed");
  // Gathering that completes ends the wait at once.
  const b = mk(); const pb = wait(b); b.iceGatheringState = "complete"; b.fire("icegatheringstatechange");
  assert.ok(await pb < 100);
  // Already complete: no wait.
  const c = mk(); c.iceGatheringState = "complete"; assert.ok(await wait(c) < 50);
  assert.match(fn("camRtcGatheringComplete"), /cap=setTimeout\(finish, 4000\);/, "the cap for a host that never gets an address stays");
});
