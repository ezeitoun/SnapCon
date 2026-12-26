// connectors/flashforge-utils.js — shared primitives for FlashForge's HTTP
// API (port 8898, JSON, serialNumber+checkCode auth) — NOT Moonraker/Klipper
// at all, a completely different protocol family. Shared by
// flashforge-adventurer.js (5M/5M Pro) and flashforge-ad5x.js (adds the IFS
// multi-material station).
//
// Built from the community-documented API (github.com/Parallel-7/
// flashforge-api-docs) and confirmed working against a real Adventurer 5M
// Pro. Fields marked "assumed" below are still just documented, not yet
// exercised on real hardware — worth double-checking if something looks off.
const netfs = require("../netfs").getNetFs();
const http = require("http");
const net = require("net");
const httpUtils = require("./http-utils");
const { normHex } = require("../parser");

// Port 8898 is FlashForge's HTTP API port — not the obvious default the way
// Moonraker's port-80-via-proxy convention is, so it's easy to type just the
// bare IP and get nothing but silent offline. Default it in whenever the
// entered URL has no explicit port, rather than requiring every user to know
// to add :8898 themselves.
const baseUrl = p => {
  let u = String(p.url).replace(/\/+$/, "");
  try {
    const parsed = new URL(u);
    if (!parsed.port) { parsed.port = "8898"; u = parsed.toString().replace(/\/+$/, ""); }
  } catch { /* not a fully-qualified URL — leave it as typed */ }
  return u;
};

async function fetchTimeout(url, ms, opts) {
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), ms);
  try { return await fetch(url, { ...opts, signal: ctrl.signal }); }
  finally { clearTimeout(id); }
}

// Every FlashForge HTTP endpoint returns {code, message, ...data} —
// code:0 = success (confirmed against the reference emulator's
// create_success_response/create_error_response), anything else is a
// user-showable error via `message`.
//
// ONE time limit for the whole exchange: the wait for the answer and the
// reading of it. fetchTimeout bounds only the first, so a printer that sent
// its headers and then stalled left status, start, pause, resume, cancel and
// eject waiting for ever (fetchJSONTimeout in http-utils.js is the same rule
// for the Klipper printers). An answer cut off by the limit is reported the
// way an unreachable printer is.
async function ffPost(p, path, extraBody, ms = 5000) {
  const body = JSON.stringify({ serialNumber: p.serial || "", checkCode: p.verificationCode || "", ...extraBody });
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), ms);
  try {
    let r;
    try {
      r = await fetch(baseUrl(p) + path, { method: "POST", headers: { "Content-Type": "application/json" }, body, signal: ctrl.signal });
    } catch (e) {
      throw new Error("Could not reach " + p.name + ": " + e.message);
    }
    if (!r.ok) throw new Error("FlashForge HTTP " + r.status);
    let j;
    try { j = await r.json(); }
    catch (e) {
      if (ctrl.signal.aborted) throw new Error("Could not reach " + p.name + ": " + e.message);
      throw e;
    }
    if (j.code !== 0) throw new Error(j.message || "FlashForge error " + j.code);
    return j;
  } finally { clearTimeout(id); }
}

const ffDetail = p => ffPost(p, "/detail", {}, 3500).then(j => j.detail || {});
// Every /control command in the actual primary source (github.com/
// Parallel-7/flashforge-api-docs wiki, cloned locally and read directly —
// not just the wiki's rendered prose) is documented with cmd/args nested
// under "payload": jobCtl_cmd, temperatureCtl_cmd, streamCtrl_cmd, ms_cmd,
// msConfig_cmd, stateCtrl_cmd, printerCtl_cmd — no exceptions shown anywhere.
// This used to send cmd/args flat instead (no "payload"), which a real AD5X
// silently accepts (code:0) while doing the WRONG thing rather than
// erroring — confirmed live: flat jobCtl_cmd "cancel" just paused the print
// instead of cancelling it, and flat ms_cmd "unload" did nothing at all.
// Wrapped is the correct, canonical shape.
const ffControl = (p, cmd, args) => ffPost(p, "/control", { payload: { cmd, args } });

// ---- Status: modern-firmware status strings -> SnapCon's internal state
// vocabulary (idle/printing/paused/complete/cancelled/error/standby, matching
// what the Klipper connectors already emit) ----
const STATE_MAP = {
  ready: "standby", completed: "complete",
  building: "printing", working: "printing", printing: "printing", heating: "printing",
  busy: "busy", canceling: "cancelled", cancel: "cancelled",
  pause: "paused", paused: "paused", pausing: "paused",
  error: "error", calibrate_doing: "busy"
};

// /detail really does carry an `errorCode` — confirmed live on a 5M Pro
// (firmware 3.1.5), where it reads "" on a healthy machine. It used to be
// hardcoded to "" here and discarded, even though the rest of SnapCon already
// consumes this field: http-utils.js's fault history reads st.errorCode, and
// the fleet card's error panel (public/app.js's lookupKlipperError) renders
// it — both escaped, so a printer-controlled string is safe to pass through.
//
// Only a genuinely non-empty, non-zero code is reported. public/app.js:330
// treats ANY truthy errorCode as 'attention', so a firmware that reports a
// benign "0"/"0000" sentinel would otherwise pin every FlashForge printer to
// a permanent attention badge — snapmaker-u1-klipper.js filters exactly such
// a sentinel ("0000-0000-0000-0000") for the same reason. Only string/number
// are accepted so an unexpected object can't stringify to "[object Object]".
function faultCode(d) {
  const raw = d.errorCode;
  if (typeof raw !== "string" && typeof raw !== "number") return "";
  const code = String(raw).trim();
  return (!code || /^0+$/.test(code)) ? "" : code;
}

// A real 5M Pro reports `coolingFanSpeed`; `coolingFanLeftSpeed` — the name
// taken from the documented example payload — does not appear anywhere in its
// /detail (confirmed by dumping all 52 fields off firmware 3.1.5, and again on
// 5.1.7), which is why fanPct was always null on real hardware.
//
// The two names are deliberately read on DIFFERENT scales, because the
// evidence for each is different:
//
//   coolingFanSpeed is a PERCENTAGE (0-100). Settled live on 2026-09-09 by
//   comparing what the file commands against what the printer reports, rather
//   than by reading the panel (the 5M Pro's screen shows that the fan runs but
//   not at what percentage). boat_pla_14m3s.gcode contains only M106 S0 (x7)
//   and M106 S255 (x802) — no intermediate values — and while printing inside
//   an S255 full-speed region the printer reported 100, dropping to 0 on
//   pause. Under a PWM reading full speed would have reported 255.
//   The previous /255 therefore under-reported by 2.55x, showing 39% for a fan
//   that was actually at 100%.
//
//   coolingFanLeftSpeed keeps the 0-255 PWM reading, because it has never been
//   seen on real hardware at all: its only source is the documented example
//   payload, whose value (128) implies PWM. This function is shared with
//   flashforge-ad5x.js and no AD5X was available to check, so that fallback
//   inherits nothing from evidence gathered under a different field name.
function fanPercent(d) {
  if (typeof d.coolingFanSpeed === "number")
    return Math.max(0, Math.min(100, Math.round(d.coolingFanSpeed)));
  if (typeof d.coolingFanLeftSpeed === "number")
    return Math.max(0, Math.min(100, Math.round(d.coolingFanLeftSpeed / 255 * 100)));
  return null;
}

// d = the raw /detail object. Shared by both connectors — AD5X's probe()
// calls this then layers matlStationInfo-derived heads[] on top.
function decodeCommonStatus(p, d) {
  // printProgress is documented as a 0.0-1.0 ratio already, matching our
  // internal `progress` convention directly (no *100 needed).
  const progress = typeof d.printProgress === "number" ? d.printProgress : 0;
  // rightTemp is the documented single-nozzle field in the API's own
  // example payload; leftTemp exists for dual-nozzle FlashForge models this
  // API family also serves, so fall back to it if right reads nothing.
  const hotendSrc = (typeof d.rightTemp === "number" && d.rightTemp > 0) ? { t: d.rightTemp, tt: d.rightTargetTemp }
    : (typeof d.leftTemp === "number" && d.leftTemp > 0) ? { t: d.leftTemp, tt: d.leftTargetTemp } : null;
  return {
    name: p.name, online: true,
    state: STATE_MAP[d.status] || d.status || "unknown",
    message: d.status === "error" ? String(d.errorMessage || d.status || "") : "",
    errorCode: faultCode(d),
    filename: d.printFileName || "",
    progress,
    elapsed: typeof d.printDuration === "number" ? d.printDuration : null,
    // Deliberately null, but NOT because the field is missing: /detail does
    // carry cumulativeFilament — that is the printer's lifetime total, not
    // "used by this job", and there is no honest per-job source to derive it
    // from. Absence of data is valid state (CLAUDE.md section 2); a lifetime
    // counter shown as job usage would be a fabricated reading.
    filamentUsed: null,
    bed: (typeof d.platTemp === "number") ? { temp: Math.round(d.platTemp), target: Math.round(d.platTargetTemp || 0) } : null,
    hotend: hotendSrc ? { temp: Math.round(hotendSrc.t), target: Math.round(hotendSrc.tt || 0) } : null,
    layer: (typeof d.printLayer === "number") ? { current: d.printLayer, total: d.targetPrintLayer || 0 } : null,
    // Also deliberately null rather than absent. SnapCon's speed is a factor
    // PERCENTAGE (klipper-moonraker.js derives it from
    // gcode_move.speed_factor * 100), so the matching field here is
    // printSpeedAdjust — NOT currentPrintSpeed, which is mm/s and would be a
    // different quantity under the same name. Both read 0 on an idle printer,
    // so which one behaves as a percentage is pending a live print
    // (docs/TODO.md section 5).
    speed: null,
    fanPct: fanPercent(d),
    activeExt: null,
    plate: null // FlashForge's API has no documented exclude_object equivalent
  };
}

// ---- Job control ----
// jobID is documented as an empty string in the reference spec's own
// example payload — not something read back from /detail first.
const pause = p => ffControl(p, "jobCtl_cmd", { jobID: "", action: "pause" });
const resume = p => ffControl(p, "jobCtl_cmd", { jobID: "", action: "continue" });
const cancel = p => ffControl(p, "jobCtl_cmd", { jobID: "", action: "cancel" });
// A cancelled or completed job leaves an on-screen "clear the plate" dialog
// that blocks new jobs until dismissed — confirmed live: after cancelling,
// the printer stayed on printFileName/status "cancel" indefinitely (not the
// quick auto-transition to "ready" the docs describe) and refused a new
// print. stateCtrl_cmd/setClearPlatform is the documented dismiss-and-reset
// command (github.com/Parallel-7/flashforge-api-docs wiki, "HTTP REST API" —
// "Availability: 5M Series, AD5X"), so this is what eject() actually is here.
const eject = p => ffControl(p, "stateCtrl_cmd", { action: "setClearPlatform" });
// The HTTP API (port 8898) has no real emergency-stop endpoint — jobCtl_cmd
// "cancel" is a graceful cancel (finishes/retracts like a normal cancel),
// not an immediate halt, which is exactly why an AD5X e-stop wasn't
// stopping right away. A genuine immediate/irrecoverable stop only exists
// on the legacy raw G-code TCP control port (8899): per community docs
// (github.com/Parallel-7/flashforge-api-docs wiki "TCP Protocol"), ~M601 S1
// acquires the control session (printer replies "...Control Success...ok"),
// then ~M112 halts everything immediately. NOT yet verified against real
// hardware — M112 is destructive and irreversible, so this needs a
// deliberate real test with nothing valuable printing, not an incidental one.
function tcpHost(p) {
  try { return new URL(baseUrl(p)).hostname; }
  catch { return String(p.url).replace(/^https?:\/\//, "").split(":")[0].split("/")[0]; }
}
// Runs `commands` in order over ONE socket (the control session M601 grants
// is tied to that connection, not just a token) — waits for "ok" between
// each. The last command (M112) may never send a clean reply once the halt
// begins, so reaching it (idx > 0, meaning M601 itself was acknowledged) is
// treated as success even if the socket then times out or drops.
function sendTcpSequence(p, commands, ms = 4000) {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host: tcpHost(p), port: 8899 });
    let buf = "", idx = 0;
    const timer = setTimeout(() => { sock.destroy(); resolve({ ok: idx > 0 }); }, ms);
    const sendNext = () => sock.write("~" + commands[idx] + "\r\n");
    sock.on("connect", sendNext);
    sock.on("data", d => {
      buf += d.toString();
      if (/\bok\b/i.test(buf)) {
        idx++; buf = "";
        if (idx < commands.length) sendNext();
        else { clearTimeout(timer); sock.end(); resolve({ ok: true }); }
      }
    });
    sock.on("error", e => { clearTimeout(timer); if (idx === 0) reject(new Error("TCP control: " + e.message)); else resolve({ ok: true }); });
    sock.on("close", () => { clearTimeout(timer); resolve({ ok: idx > 0 }); });
  });
}
// NATIVE FLASHFORGE HAS NO WORKING EMERGENCY STOP. Verified live on a real
// 5M Pro (firmware 5.1.7) on 2026-09-09, three separate ways: idle via script,
// mid-print via script, and mid-print via SnapCon's own E-Stop button. The
// printer never halted in any of them; the operator had to cancel by hand.
//
// The raw TCP capture shows the firmware ACCEPTING M112 and ignoring it:
//
//   ~M601 S1  ->  CMD M601 Received. / Control Success V2.1. / ok
//   ~M112     ->  CMD M112 Received. / ok          <- acknowledged
//   ~M119     ->  MachineStatus: READY, MoveMode: READY   <- never halted
//
// sendTcpSequence's success rule was "M112 may never reply cleanly once the
// halt begins, so reaching it means it worked" — precisely inverted on this
// hardware, so the signal meant to PROVE the stop landed was being produced by
// a printer that did nothing.
//
// That was worse than a cosmetic lie. Both connectors wrap estop in a
// cross-transport retry (`try native, catch -> try moonraker`), so a native
// estop that RESOLVED meant the Moonraker fallback was never attempted — a ZMOD
// printer misdetected as native had its emergency stop silently swallowed.
// Throwing here restores that safety net as well as removing the lie.
//
// Deliberately NOT falling back to a graceful cancel: cancel has different
// semantics and timing, and quietly substituting it for an emergency stop would
// be its own kind of dishonesty. The operator is told plainly instead.
async function estop(p) {
  throw new Error("Emergency stop isn't available on this printer's stock firmware — "
    + "it acknowledges the command without halting. Cancel the print, or cut power to the printer.");
}

// -100 = off, -200 = "no change" (per temperatureCtl_cmd's documented args)
const NO_CHANGE = -200;
const bedTemp = (p, t) => ffControl(p, "temperatureCtl_cmd", { platform: Math.round(t), rightNozzle: NO_CHANGE, leftNozzle: NO_CHANGE, chamber: NO_CHANGE });

// /printGcode answers {"code":0,"message":"Success"} even when it silently
// discards the command. Confirmed live on a 5M Pro (firmware 3.1.5): a start
// issued 1ms after uploadFile() resolved was acknowledged and then ignored
// (the printer sat at "ready", never heated), while a byte-identical call
// 1857ms later actually printed. server.js's /api/print fires the start the
// instant the upload resolves, so Send to Printers landed inside that window
// every time — and because the response says Success, SnapCon reported the
// job done and wrote a "print-started" audit entry for a print that never
// happened. The silent false success was the more dangerous half of the bug.
//
// A fixed sleep would only ever be a guess: that measurement used a 1MB file,
// and the window plausibly scales with upload size. So the command is
// confirmed against the printer's OWN state instead and re-issued if it
// didn't take — self-calibrating, and free when the first attempt works
// (the common case, since /api/printfile starts prints with no upload
// before them and has never had this problem).
//
// Deliberately NOT retried when the printer is ALREADY behind an on-screen
// dialog before the start is issued: the "clear the plate" prompt after a
// finished/cancelled job (see eject()) leaves it busy/cancel and legitimately
// refusing new jobs until an operator presses OK — confirmed live. That is a
// human-blocked printer, not a dropped command, so it fails immediately with
// something actionable rather than firing print commands at a machine that is
// waiting on a person.
//
// That check is a PRE-FLIGHT ONLY and is deliberately never applied during
// the confirmation window. Confirmed live on a 5M Pro: the printer passes
// through a blocked-looking state on its way INTO a print — the window caught
// it there while it was in fact heating the bed toward 50C, and it went on to
// print the job normally. Failing on that transient reported a false failure
// for a print that was genuinely running, which is a worse bug than the one
// this function exists to fix. Inside the window, only reaching "printing"
// counts; every other state simply keeps polling.
// DEFAULT IS 1 — the start is verified but deliberately NOT re-issued.
//
// Re-issuing looked right on paper (the first /printGcode after an upload is
// provably inert: measured "ready" 1800ms after it) and the second command
// did make the printer report "printing". But confirmed live on a 5M Pro, it
// never actually printed: heaters reached 220C/50C, printDuration ticked up,
// and printProgress/currentPrintSpeed/coolingFanSpeed stayed at 0 with
// printLayer pinned at the layer TOTAL — a phantom job that sat at full
// temperature until cancelled. Reporting "printing" for that is worse than
// the silent no-op this function was written to fix, and re-sending a
// physical state-changing command to a machine whose API acknowledges
// commands it discards is not a safe thing to do blind.
//
// So: keep the verification (which is what stops SnapCon lying about a print
// that never began) and drop the automatic retry until the underlying
// sequencing is actually understood. The loop still honours a higher
// attempts override so the behaviour remains testable/measurable, but no
// production path re-issues a start today.
const PRINT_CONFIRM_ATTEMPTS = 1;
// How long a start may take to show as "printing". A healthy 5.1.7 start
// took 2674ms in all, past the old 2500ms window, which would have reported
// a real print as failed (docs/TODO.md §2). 15s leaves a wide margin, also
// for the AD5X's material station, which is unmeasured. Only a start that is
// slow or never shows costs the extra wait: the loop returns as soon as the
// printer reports printing, and the start sequence lock (STARTING in
// server.js) keeps any other start off this printer meanwhile.
const PRINT_CONFIRM_WINDOW_MS = 15000;
const PRINT_CONFIRM_POLL_MS = 500;
// Mapped states (STATE_MAP output) that mean "a person has to act", not
// "the command was dropped".
const PRINT_BLOCKED_STATES = new Set(["busy", "paused", "cancelled"]);

// opts is a named-option override for the three timings above; production
// callers pass nothing and get the measured defaults. It exists so the
// confirmation logic can be tested without spending its real wall-clock
// budget — the defaults are the contract, not the parameters.
async function issuePrintAndConfirm(p, body, opts = {}) {
  const attempts = opts.attempts || PRINT_CONFIRM_ATTEMPTS;
  const windowMs = opts.windowMs || PRINT_CONFIRM_WINDOW_MS;
  const pollMs = opts.pollMs || PRINT_CONFIRM_POLL_MS;
  // Pre-flight (see above): only a printer that is blocked BEFORE anything is
  // sent counts as human-blocked. A failed read here is not evidence of
  // anything, so it falls through and the start is attempted normally.
  let pre = "";
  try { pre = STATE_MAP[(await ffDetail(p)).status] || ""; } catch { /* not evidence */ }
  if (PRINT_BLOCKED_STATES.has(pre)) {
    throw new Error("The printer isn't ready for a new job — its screen is showing a dialog. Clear it on the printer, then try again.");
  }

  let seen = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const res = await ffPost(p, "/printGcode", body, 8000);
    const deadline = Date.now() + windowMs;
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, pollMs));
      let state;
      // A transient read failure is not evidence either way — keep polling
      // rather than treating it as a dropped command and re-issuing a start.
      try { state = STATE_MAP[(await ffDetail(p)).status] || ""; } catch { continue; }
      if (state === "printing") return res;
      seen = state;
    }
  }
  throw new Error("The printer acknowledged the print but never started it (still "
    + (seen === "standby" || !seen ? "idle" : seen) + " after " + attempts
    + " attempts) — this can happen right after a large upload. Try again.");
}

// levelingBeforePrint: the job's Auto-level choice, else the printer's own
// default (Settings > printer > Auto-level) — the U1's withPrefFallback rule.
// On a 5M PRO it adds about 4–5 min before the print (docs/TODO.md §40).
const startPrintFile = (p, filename, opts = {}) => {
  const asked = opts.prefs && opts.prefs.autoLevel;
  const levelingBeforePrint = asked !== undefined ? !!asked : !!p.autoLevel;
  return issuePrintAndConfirm(p, { fileName: filename, levelingBeforePrint });
};

// ---- File management ----
async function listFiles(p) {
  const j = await ffPost(p, "/gcodeList", {}, 8000);
  return (j.gcodeList || []).map(name => ({ path: name, size: null, modified: null }));
}

// Read back after an upload (docs/TODO.md §37 P2, decision D1). The stock API
// lists names only — no size, no ranged reads — so the most it can say is that
// the printer has a file by that name: "acknowledged", never "verified". Not
// listed after a few tries is "absent"; a list that cannot be read is
// "unverifiable". The server starts nothing on either.
// opts (tests shorten them): attempts, retryMs.
// The list is read from /gcodeList's gcodeList (a 5M PRO: names, newest
// first, ten of them — seen 2026-10-27, files uploaded and never printed
// included) or gcodeListDetail[].gcodeFileName (an AD5X). An answer with
// neither is not a listing. Each read has one deadline, body included: ffPost
// times the headers only.
const FF_LIST_CAP = 10;
async function verifyUpload(p, name, localPath, { attempts = 3, retryMs = 1500, readTimeoutMs = 10000 } = {}) {
  const base = s => String(s).replace(/\\/g, "/").split("/").pop();
  const read = async () => {
    let timer;
    const deadline = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`no answer within ${Math.round(readTimeoutMs / 1000)} s`)), readTimeoutMs); });
    try { return await Promise.race([ffPost(p, "/gcodeList", {}, readTimeoutMs), deadline]); }
    finally { clearTimeout(timer); }
  };
  let listed = false, lastError = null, lastLength = 0;
  for (let i = 0; i < attempts; i++) {
    if (i) await new Promise(r => setTimeout(r, retryMs));
    try {
      const j = await read();
      const names = Array.isArray(j.gcodeList) ? j.gcodeList
        : Array.isArray(j.gcodeListDetail) ? j.gcodeListDetail.map(d => d && d.gcodeFileName) : null;
      if (!names) { lastError = "the printer's answer is not a file list"; continue; }
      listed = true;
      lastLength = names.length;
      if (names.some(n => n != null && base(n) === name)) return { result: "acknowledged", basis: "name", evidence: `${name} is in the printer's file list (the stock firmware lists names only)` };
    } catch (e) { lastError = e.message; }
  }
  // Absent only from a list that is provably whole: a 5M PRO lists its ten
  // newest files, so a name missing from a full list may simply be older.
  if (listed && lastLength >= FF_LIST_CAP) return { result: "unverifiable", evidence: `the printer lists only its ${lastLength} newest files, and ${name} is not among them` };
  return listed
    ? { result: "absent", evidence: `${name} is not in the printer's file list` }
    : { result: "unverifiable", evidence: "the printer's file list could not be read" + (lastError ? ": " + lastError : "") };
}
async function getThumbnail(p, file) {
  const j = await ffPost(p, "/gcodeThumb", { fileName: file }, 8000);
  if (!j.imageData) { const e = new Error("No thumbnail"); e.status = 404; throw e; }
  const buffer = Buffer.from(j.imageData, "base64");
  // Confirmed live: this is actually BMP ("BM" magic bytes), not PNG despite
  // the field name — mislabeling it caused no visible failure (browsers
  // sniff content), but was still wrong.
  const contentType = buffer[0] === 0x42 && buffer[1] === 0x4D ? "image/bmp" : "image/png";
  return { contentType, buffer };
}
// There's no dedicated per-file metadata endpoint — /gcodeList's optional
// gcodeListDetail array is the only source, and it's only ever populated for
// AD5X multi-material (useMatlStation) jobs; confirmed live against a real
// 5M Pro that plain single-material files get no gcodeListDetail at all, so
// this degrades to an empty palette there rather than erroring.
async function getFileMetadata(p, file) {
  const j = await ffPost(p, "/gcodeList", {}, 8000);
  const detail = (j.gcodeListDetail || []).find(f => f.gcodeFileName === file);
  if (!detail) return { palette: [], estimatedTime: null, isFS: false, fsFork: null };
  // materialColor comes straight from the printer's own JSON with no format
  // guarantee — every other hex color in the codebase (parsed gcode files,
  // live head status, flashforge-ad5x.js's own materialColor uses) goes
  // through normHex(), which enforces a strict #RRGGBB/#RGB shape and
  // returns null on anything else. Skipping that here let an unvalidated
  // device-controlled string reach an unescaped `style="background:${...}"`
  // template in public/app.js.
  const palette = (detail.gcodeToolDatas || []).map((t, i) => ({
    i, hex: normHex(t.materialColor), type: t.materialName || "",
    wt: t.filamentWeight != null ? String(t.filamentWeight) : "",
    used: true
  }));
  return { palette, estimatedTime: detail.printingTime || null, isFS: false, fsFork: null };
}

// Upload: unlike Moonraker's plain multipart POST, FlashForge's /uploadGcode
// puts auth + print options in HEADERS (not form fields) alongside a
// multipart body carrying just the file bytes. The transfer itself, with its
// deadlines and cancel, is the shared one (http-utils sendMultipartUpload).
//
// The printer's answer is {code, message}: code 0 accepts the file, any other
// code refuses it. An answer that is not that JSON (empty, HTML, cut off) says
// nothing about the file, so it is Unknown, never success (docs/TODO.md §37 D1).
async function uploadFile(p, fp, name, job) {
  const fileSize = (await netfs.stat(fp)).size;   // the job file may be on a NAS — see http-utils
  return httpUtils.sendMultipartUpload({
    url: baseUrl(p) + "/uploadGcode", field: "gcodeFile", name, fp, job,
    headers: {
      serialNumber: p.serial || "", checkCode: p.verificationCode || "",
      fileSize: String(fileSize), printNow: "false", levelingBeforePrint: "false"
    },
    judge: (status, body) => {
      // UPLOAD_REJECTED: the printer answered and refused the file (see http-utils).
      if (status >= 300) throw httpUtils.uploadError("Upload " + status + ": " + body.slice(0, 160), "UPLOAD_REJECTED", "failed");
      let reply;
      try { reply = JSON.parse(body); } catch { reply = undefined; }
      if (!reply || typeof reply !== "object") {
        throw httpUtils.uploadError("The printer's answer to the upload could not be read: " + (body.slice(0, 80) || "(empty)"), "UPLOAD_UNCONFIRMED", "unknown", { reason: "unreadable-reply" });
      }
      if (reply.code !== 0) throw httpUtils.uploadError(reply.message || "Upload failed", "UPLOAD_REJECTED", "failed");
    },
  });
}

// ---- Camera: a SEPARATE MJPEG-Streamer instance (V4L2/FFmpeg on the
// printer) on port 8080, not reachable through the main JSON API port at
// all. /getThum looks like the obvious candidate (name matches, and it does
// return an image) but it's actually the CURRENT PRINT's thumbnail, not a
// camera frame — confirmed live: it errors whenever nothing is printing,
// camera or not.
//
// Confirmed live against a real 5M Pro: this build of MJPG-Streamer only
// implements the `?action=stream` plugin (continuous multipart
// `multipart/x-mixed-replace`), NOT `?action=snapshot` — so a single frame
// has to be pulled out of the live stream and the connection dropped
// immediately, rather than requesting one image directly. It also only
// accepts ONE viewer at a time (confirmed: a second connection attempt gets
// silently hung up while a browser tab is still open on the stream) — all
// the more reason to grab one frame and disconnect right away rather than
// leaving a connection open.
// A camera switched off in the printer's own settings means nothing is
// listening on :8080, so the snapshot dies with a bare "connect ECONNREFUSED
// <ip>:8080" — which reads as "the printer fell off the network" when the
// printer is online and perfectly healthy.
//
// /detail tells the two apart cleanly: cameraStreamUrl is "" when the camera is
// off and the full URL when it is on (confirmed both ways on a real 5M Pro,
// firmware 5.1.7). Consulted ONLY here on the failure path, so a working
// snapshot still costs exactly one request.
//
// It must never MASK a real fault. If /detail says the camera is on, or /detail
// itself cannot be reached, the original error is returned untouched — a failed
// diagnostic is not evidence, and sending an operator to "enable the camera"
// when the camera is already enabled is worse than the raw error.
async function cameraOffOrOriginal(p, err) {
  if (!err || err.code !== "ECONNREFUSED") return err;
  let d;
  try { d = await ffDetail(p); } catch { return err; }
  if (!d || typeof d.cameraStreamUrl !== "string" || d.cameraStreamUrl !== "") return err;
  return new Error("Camera is turned off on the printer — enable it in the printer's settings");
}

async function getCameraSnapshot(p) {
  const host = new URL(baseUrl(p)).hostname;
  const streamUrl = `http://${host}:8080/?action=stream`;
  await ffControl(p, "streamCtrl_cmd", { action: "open" }).catch(() => {});
  try {
    return await new Promise((resolve, reject) => {
      let settled = false;
      const done = (fn, arg) => { if (!settled) { settled = true; fn(arg); } };
      const req = http.get(streamUrl, { timeout: 8000 }, res => {
        if (res.statusCode !== 200) { req.destroy(); return done(reject, new Error("FlashForge camera HTTP " + res.statusCode)); }
        let buf = Buffer.alloc(0), dataStart = -1, contentLength = -1;
        res.on("data", chunk => {
          buf = Buffer.concat([buf, chunk]);
          if (dataStart === -1) {
            const headerEnd = buf.indexOf("\r\n\r\n");
            if (headerEnd === -1) return; // still waiting for the multipart part's headers
            const m = /Content-Length:\s*(\d+)/i.exec(buf.slice(0, headerEnd).toString("latin1"));
            if (!m) { req.destroy(); return done(reject, new Error("Malformed camera stream (no frame length)")); }
            contentLength = parseInt(m[1], 10);
            dataStart = headerEnd + 4;
          }
          if (contentLength !== -1 && buf.length >= dataStart + contentLength) {
            const frame = buf.slice(dataStart, dataStart + contentLength);
            req.destroy();
            done(resolve, { contentType: "image/jpeg", buffer: frame });
          }
        });
        res.on("end", () => done(reject, new Error("Camera stream ended with no frame — is another viewer already connected?")));
        res.on("error", e => done(reject, e));
      });
      req.on("timeout", () => { req.destroy(); done(reject, new Error("Camera stream timed out — is another viewer already connected?")); });
      req.on("error", e => done(reject, e));
    });
  } catch (e) {
    throw await cameraOffOrOriginal(p, e);
  } finally {
    ffControl(p, "streamCtrl_cmd", { action: "close" }).catch(() => {});
  }
}

module.exports = {
  // sendTcpSequence is RETAINED though estop no longer calls it: the protocol
  // knowledge (M601 acquires a control session scoped to the CONNECTION, not a
  // token) is hard-won and is the only known raw-gcode path into these
  // printers. It stays available for a future verified stop.
  _internal: { sendTcpSequence },
  baseUrl, fetchTimeout, ffPost, ffDetail, ffControl, STATE_MAP, decodeCommonStatus,
  pause, resume, cancel, eject, estop, bedTemp, startPrintFile, issuePrintAndConfirm,
  listFiles, verifyUpload, getThumbnail, getFileMetadata, uploadFile, getCameraSnapshot
};
