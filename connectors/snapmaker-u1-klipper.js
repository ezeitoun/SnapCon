// connectors/snapmaker-u1-klipper.js — Snapmaker U1 running its stock
// ("vanilla") firmware, a Moonraker fork with U1-specific extras layered on
// top of stock Klipper: 4-toolhead print_task_config (filament/color state),
// structured error codes, print-preference/head-mapping macros, a camera
// plugin RPC, and product_info/serial fields not present on vanilla Moonraker.
//
// NOT a selectable connector any more — it isn't in connectors/index.js's
// REGISTRY, so no printer can be configured with it and this label never
// reaches the UI. The module itself is still live on every U1:
// snapmaker-u1-klipper-ws.js requires it directly, delegates every export
// but probe() to it, and falls back to this probe() whenever its WebSocket
// is unhealthy. Kept intact for that, and as the reference implementation
// for future investigation — do not treat it as dead code.
const http = require("./http-utils");

exports.label = "SnapMaker U1 (Old)";
exports.brand = "SnapMaker";
// This connector only ever drives one machine, so it names it for
// public/printer-identity.js (which a fleet row resolves through).
exports.printerFamily = "snapmaker-u1";
// Address contract (see connectors/index.js): the U1 serves Moonraker on
// the plain HTTP port, so there is no port for the user to set — the
// stored URL stays host-only and this connector never adds one.
exports.address = { scheme: "http", defaultPort: 80, portEditable: false, required: true };
exports.capabilities = {
  camera: true, cameraSnapshot: true, filamentHeads: true, excludeObject: true, autoLevel: true,
  unloadFilament: true, firmwareInfo: true, inventory: true, discovery: true, health: true, fileSync: true, deleteFile: true,
  // SET_PRINT_FILAMENT_CONFIG (see setFilamentColor below) really does write
  // filament_color_rgba back to the printer — the same command the
  // touchscreen itself issues. Verified against dlgambill/u1hub (the
  // project this codebase forked from), whose implementation was checked
  // against real U1 hardware.
  // setMaterial: the same SET_PRINT_FILAMENT_CONFIG command also writes a
  // slot's vendor/type/sub-type. Declared separately from setColor because a
  // connector can have one without the other (AD5X writes colour only), and
  // because it needs data setColor doesn't — see filamentMaterials below.
  webUi: true, setColor: true, setMaterial: true, singleToolhead: false,
  // Moonraker's job history, read for fleet utilization (fetchJobHistory).
  jobHistory: true,
  // A file's logical colors and the physical heads they map to (server.js checkToolMap).
  maxMapTools: 32, maxMapHeads: 4,
  // filamentHeads means "show per-slot status" (colors/materials/active
  // lane); headMapping means "assigning a model color to a slot in the
  // print/send UI actually does something" — only true here because
  // applyHeadMapping below really sends that assignment to the printer.
  // Kept as a separate flag since a connector can have the former without
  // the latter (Creality's CFS: real status, no confirmed print-start
  // slot-selection mechanism to apply a mapping through).
  headMapping: true,
  // Firmware flashing over the LAN, implemented in the separate
  // connectors/snapmaker-u1-firmware.js (see that file's header for why it
  // is not part of this module's own exports). U1-ONLY: the protocol talks
  // to unisrv over the printer's internal MQTT bus and is verified on this
  // hardware alone. Other brands are not missing a feature here — they
  // expose no equivalent network flashing API for SnapCon to drive.
  firmwareDeploy: true,
  // A U1 update flashes the mainboard and all four toolhead MCUs together,
  // so every board really does report the same version — verified across a
  // 15-printer fleet on four different releases (1.4.0 through 1.6.0): one
  // distinct MCU version per printer, every time. That is what makes a board
  // that disagrees worth flagging: it means one missed an update.
  //
  // It is a CAPABILITY rather than a brand check because the assumption is
  // false elsewhere: a Creality machine reports its mainboard, nozzle, bed
  // and host as independently-built components with different versions and
  // build dates, and highlighting those as outliers is a false alarm. A
  // connector that does not declare this simply gets its components listed.
  uniformMcuVersions: true,
  // Per-print options sent via SET_PRINT_PREFERENCES (see applyHeadMapping) —
  // real, registered U1 firmware parameters (print_task_config.py), not a
  // guess: BED_LEVEL/FLOW_CALIBRATE/TIME_LAPSE_CAMERA are each an optional

  // 0/1 int stored into that print's task config and acted on at print start.
  flowCalibration: true, timelapse: true,
  // print_task_config.py's SET_PRINT_PREFERENCES also takes a real
  // FLOW_CALIBRATE_EXTRUDERS='0,2' parameter (confirmed against the actual
  // Snapmaker/u1-klipper source) restricting which of the 4 physical
  // extruders get calibrated — the firmware's own flow_calib_extruders
  // config field defaults to all four, this just lets a job narrow it down
  // (e.g. only the one toolhead whose filament was just swapped). Not
  // confirmed for any other connector, so this is its own flag rather than
  // implied by flowCalibration.
  flowCalibrationPerExtruder: true,
  // Stock U1 firmware rejects a bed target above 100°C.
  maxBedTemp: 100
};

// ---- Fleet status ----
// Colors come from print_task_config (the touchscreen-assigned filament, which
// persists with the physical spools until unloaded). filament_detect was wrong:
// it only reports RFID-tagged official spools, so third-party heads read blank.
function decodeHeads(ptc) {
  const ex   = ptc.filament_exist || [];
  const rgba = ptc.filament_color_rgba || [];
  const ven  = ptc.filament_vendor || [];
  const typ  = ptc.filament_type || [];
  const sub  = ptc.filament_sub_type || [];
  const off  = ptc.filament_official || [];
  return [0, 1, 2, 3].map(i => {
    const loaded = !!ex[i];
    let hex = null;
    if (loaded && rgba[i]) {
      const m = /^#?([0-9a-fA-F]{6})/.exec(rgba[i]);
      if (m) hex = "#" + m[1].toUpperCase();
    }
    return {
      loaded,
      hex,
      // vendor completes the (vendor, type, sub-type) triple the printer
      // actually stores — type alone is ambiguous, since the same type and
      // sub-type exist under more than one vendor (Generic vs Snapmaker
      // PETG HF). "NONE" is the firmware's empty-slot filler, not a vendor.
      vendor: (loaded && ven[i] && ven[i] !== "NONE") ? ven[i] : null,
      material: loaded ? (typ[i] || null) : null,
      sub: (loaded && sub[i] && sub[i] !== "NONE") ? sub[i] : null,
      official: !!off[i]
    };
  });
}

async function probe(p) {
  const url = http.baseUrl(p) + "/printer/objects/query?print_task_config&print_stats&display_status&virtual_sdcard&heater_bed&extruder&extruder1&extruder2&extruder3&fan&gcode_move&toolhead&exclude_object&webhooks";
  try {
    const { ok, status, json: j } = await http.fetchJSONTimeout(url, 3500);
    if (!ok) return { name: p.name, online: false, error: "HTTP " + status };
    const st = (j.result && j.result.status) || {};
    const ptc = st.print_task_config || {};
    const heads = decodeHeads(ptc);
    const ps = st.print_stats || {};
    const ds = st.display_status || {};
    const hb = st.heater_bed || {};
    const extKeys = ["extruder", "extruder1", "extruder2", "extruder3"];
    let hotend = null;
    for (const k of extKeys) {
      const e = st[k];
      if (e && typeof e.temperature === "number" && e.target > 80 && (e.temperature - e.target) <= 5) {
        // Whole degrees only (the UI never shows finer) — sensor jitter would
        // otherwise make every fleet payload unique and defeat the client's
        // skip-render-when-unchanged check.
        hotend = { temp: Math.round(e.temperature), target: Math.round(e.target) };
        break;
      }
    }
    const th = st.toolhead || {};
    const activeExt = typeof th.extruder === "string" ? parseInt(th.extruder.replace("extruder", "") || "0", 10) : null;
    const fan = st.fan || {};
    const gm = st.gcode_move || {};
    const psi = ps.info || {};
    const eo = st.exclude_object || {};
    const plate = (eo.objects && eo.objects.length)
      ? { total: eo.objects.length, excluded: (eo.excluded_objects || []).length, current: eo.current_object || null }
      : null;
    // Decode Snapmaker structured error from print_stats.exception / print_stats.message (JSON)
    let errorCode = "", errorMsg = "";
    if (ps.exception && typeof ps.exception === "object") {
      const { level = 0, id = 0, index = 0, code = 0, message: exMsg = "" } = ps.exception;
      const candidate = [level, id, index, code].map(n => String(n).padStart(4, "0")).join("-");
      if (candidate !== "0000-0000-0000-0000") { errorCode = candidate; errorMsg = exMsg; }
    } else if (ps.message) {
      try {
        const parsed = JSON.parse(ps.message);
        if (parsed.coded) errorCode = parsed.coded.split("-").map(g => g.trim().padStart(4, "0")).join("-");
        if (parsed.msg) errorMsg = parsed.msg;
      } catch { errorMsg = ps.message; }
    }
    // Klippy machine health outranks everything below. webhooks rides the
    // same query (no extra request); http.klipperFault() is the one shared
    // rule -- see its comment for why a shutdown must beat a frozen
    // print_stats. Stale filename/progress are deliberately left on the
    // payload as diagnostics; suppressing the active-print UI is the
    // frontend's job, driven by message/errorCode.
    const fault = http.klipperFault(st);
    // A code the printer itself reported is more specific than the generic
    // Klipper one, so it is never overwritten -- only the state is.
    const useFault = fault && !errorCode;
    return {
      name: p.name, online: true,
      state: fault ? fault.state : (ps.state || "unknown"),
      message: useFault ? fault.message : errorMsg,
      errorCode: errorCode || (fault ? fault.errorCode : ""),
      filename: ps.filename || "",
      progress: typeof (st.virtual_sdcard || {}).progress === "number" ? st.virtual_sdcard.progress : (typeof ds.progress === "number" ? ds.progress : 0),
      elapsed: typeof ps.print_duration === "number" ? ps.print_duration : null,
      filamentUsed: typeof ps.filament_used === "number" ? ps.filament_used : null,
      bed: (typeof hb.temperature === "number") ? { temp: Math.round(hb.temperature), target: Math.round(hb.target || 0) } : null,
      hotend,
      layer: (psi.current_layer != null) ? { current: psi.current_layer, total: psi.total_layer || 0 } : null,
      speed: (typeof gm.speed_factor === "number") ? Math.round(gm.speed_factor * 100) : null,
      fanPct: (typeof fan.speed === "number") ? Math.round(fan.speed * 100) : null,
      activeExt,
      plate,
      heads
    };
  } catch (e) {
    return { name: p.name, online: false, error: e.name === "AbortError" ? "timeout" : e.message };
  }
}
exports.probe = probe;

// ---- which firmware this printer runs: stock, or a custom build ----
// For the fleet row's `customFirmware` (the card's tag). getFirmwareIdentity()
// is called while a fleet answer is being put together, so it never waits: it
// answers from what was last read and, when that is missing or old, starts
// one read of Moonraker's printer/info in the background. Read again every
// ten minutes (a printer can be reflashed); a printer that does not answer
// keeps its last answer and is tried again a minute later; a printer moved to
// another address is asked at once. Nothing is ever guessed: until a printer
// has answered there is no answer (null), and null means "not known to be
// custom", which draws no tag.
const { customFirmware } = require("./firmwareImage");
function firmwareIdentityFor({ now = Date.now, read, freshMs = 10 * 60 * 1000, retryMs = 60 * 1000 }) {
  const known = new Map();   // printer id -> { url, version, askedAt, okAt, pending }
  return function getFirmwareIdentity(p) {
    const key = p.id;
    let e = known.get(key);
    if (!e || e.url !== p.url) { e = { url: p.url, version: null, askedAt: 0, okAt: 0, pending: false }; known.set(key, e); }
    const t = now();
    const due = e.okAt && e.okAt >= e.askedAt ? t - e.okAt > freshMs : t - e.askedAt > retryMs;
    if (!e.pending && (!e.askedAt || due)) {
      e.pending = true; e.askedAt = t;
      // read() answers the version text, or { version, cameras }.
      Promise.resolve().then(() => read(p)).then(v => {
        if (known.get(key) !== e) return;
        const o = v && typeof v === "object" ? v : { version: v };
        e.version = typeof o.version === "string" ? o.version : null;
        e.cameras = Array.isArray(o.cameras) ? o.cameras.filter(c => typeof c === "string") : [];
        e.okAt = now();
      }, () => {}).then(() => { e.pending = false; });
    }
    const custom = customFirmware(e.version);
    return custom && e.cameras && e.cameras.length ? { ...custom, liveCameras: e.cameras.slice() } : custom;
  };
}
// ---- live video on custom firmware (paxx12) ----
// Read from a real printer (2026-11-29): paxx12 firmware serves one WebRTC
// service per camera and lists it in Moonraker's webcams: the case camera at
// /webcam/webrtc, a USB camera at /webcam2/webrtc, service
// "webrtc-camerastreamer". Stock firmware lists no webcam. A browser cannot
// call the service from SnapCon's page (the printer answers no cross-site
// request, and refuses the preflight), so the two messages that set a
// connection up pass through here; the video itself goes from the printer to
// the browser.
const LIVE_CAMERA_PATHS = { case: "/webcam/webrtc", usb: "/webcam2/webrtc" };
function liveCamerasFrom(webcams) {
  if (!Array.isArray(webcams)) return [];
  return Object.keys(LIVE_CAMERA_PATHS).filter(key => webcams.some(w => w && typeof w === "object" && w.enabled !== false
    && w.service === "webrtc-camerastreamer" && w.stream_url === LIVE_CAMERA_PATHS[key]));
}
// The message for the printer, rebuilt from the only things a browser may ask
// for: a new connection, or its answer to the printer's offer. Nothing a
// browser sends is passed on as it came.
function liveCameraMessage(msg) {
  if (!msg || typeof msg !== "object") return null;
  if (msg.type === "request") return { type: "request", keepAlive: true, iceServers: [] };
  if (msg.type === "answer") {
    if (typeof msg.id !== "string" || !/^[\w.:-]{1,80}$/.test(msg.id)) return null;
    if (typeof msg.sdp !== "string" || !msg.sdp || msg.sdp.length > 20000) return null;
    return { type: "answer", id: msg.id, sdp: msg.sdp };
  }
  return null;
}
function liveCameraSignalWith(fetchTimeout) {
  return async function liveCameraSignal(p, camera, msg) {
    const path = Object.prototype.hasOwnProperty.call(LIVE_CAMERA_PATHS, camera) ? LIVE_CAMERA_PATHS[camera] : null;
    const body = liveCameraMessage(msg);
    if (!path || !body) { const e = new Error("not a live camera request"); e.status = 400; e.publicMessage = "That is not a live camera request"; throw e; }
    const r = await fetchTimeout(http.baseUrl(p) + path, 6000, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error("camera HTTP " + r.status);
    const text = await r.text();
    if (body.type !== "request") return { ok: true };
    if (text.length > 40000) throw new Error("camera answer too long");
    let j; try { j = JSON.parse(text); } catch { throw new Error("camera answer unreadable"); }
    if (!j || j.type !== "offer" || typeof j.sdp !== "string" || typeof j.id !== "string" || !/^[\w.:-]{1,80}$/.test(j.id)) throw new Error("camera gave no offer");
    return { type: "offer", id: j.id, sdp: j.sdp };
  };
}
exports.liveCameraSignal = liveCameraSignalWith(http.fetchTimeout);
exports._liveCamerasFrom = liveCamerasFrom;            // for the tests
exports._liveCameraMessage = liveCameraMessage;
exports._liveCameraSignalWith = liveCameraSignalWith;

async function readSoftwareVersion(p) {
  const { ok, json } = await http.fetchJSONTimeout(http.baseUrl(p) + "/printer/info", 3500);
  if (!ok) throw new Error("printer/info not answered");
  const version = (json && json.result && json.result.software_version) || null;
  // Only a custom build is asked for its cameras; a stock printer has none.
  let cameras = [];
  if (customFirmware(version)) {
    try {
      const w = await http.fetchJSONTimeout(http.baseUrl(p) + "/server/webcams/list", 3500);
      if (w.ok) cameras = liveCamerasFrom(w.json && w.json.result && w.json.result.webcams);
    } catch { /* no list: no live camera is offered */ }
  }
  return { version, cameras };
}
exports.getFirmwareIdentity = firmwareIdentityFor({ read: readSoftwareVersion });
exports._firmwareIdentityFor = firmwareIdentityFor;   // for the test

// ---- Print control ----
exports.uploadFile = http.uploadFile;
exports.startPrintFile = http.startPrintFile;
// Ordinary print-control commands get an explicit bound, not moonrakerPost's
// 8s fast-command default. /printer/gcode/script BLOCKS until the script
// finishes, and CANCEL_PRINT runs the printer's whole end-of-print routine --
// park the toolhead, cut heaters, retract -- which routinely runs past 8s. The
// command lands and completes; SnapCon just gave up waiting and reported
// "did not respond within 8000ms" for a cancel that had actually worked.
// Reported live on a U1; measured on a SPARKX i7 where Moonraker accepted
// CANCEL_PRINT at 00:57:05 and Klipper executed it at 00:57:51.
//
// estop is the deliberate exception and stays on the short default: in a real
// emergency the operator needs to know FAST that the command is not landing,
// so they can pull power, rather than have SnapCon wait a minute hoping.
// Same value and same reasoning as creality-klipper.js, kept local to each
// connector rather than hoisted into http-utils -- a shared-utility refactor
// is not something to bundle into a bug fix.
const CONTROL_TIMEOUT_MS = 60 * 1000;
exports.pause = p => http.sendGcode(p, "PAUSE", CONTROL_TIMEOUT_MS);
exports.resume = p => http.sendGcode(p, "RESUME", CONTROL_TIMEOUT_MS);
exports.cancel = p => http.sendGcode(p, "CANCEL_PRINT", CONTROL_TIMEOUT_MS);
exports.eject = p => http.sendGcode(p, "SDCARD_RESET_FILE", CONTROL_TIMEOUT_MS);
exports.estop = http.estop; // deliberately unchanged — see above
exports.bedTemp = (p, t) => http.sendGcode(p, "M140 S" + Math.round(t), CONTROL_TIMEOUT_MS);

// Toolhead/color mapping + print preferences (auto-level, flow-calibrate,
// timelapse) — U1-only macros, sent once before a print starts. Called even
// when `tools` is empty (no color mapping to apply) so the preferences line
// still goes out; only the extruder-map macros are conditional on there
// actually being a mapping (SET_PRINT_USED_EXTRUDERS with an empty EXTRUDERS=
// list isn't a meaningful thing to send).
//
// `prefs` (optional): { autoLevel, flowCalibrate, timelapse } booleans from
// the per-job checkboxes (pfilemodal in app.js — an explicit choice for one
// print) or a bulk send (sendmodal — always sends explicit values, since
// there's no single target printer's default to fall back to). Any field
// left undefined here falls back to that printer's own configured default
// (Settings > printer > Behavior: Auto-level / Flow calibration / Time-lapse).
function withPrefFallback(prefValue, printerDefault) {
  return prefValue !== undefined ? !!prefValue : !!printerDefault;
}
async function applyHeadMapping(p, tools, map, prefs = {}) {
  // These reach G-code. Requests are checked on arrival (server.js checkToolMap);
  // this also covers what was saved before that, such as a queue item's map.
  for (const t of tools) {
    if (!/^\d+$/.test(String(t)) || Number(t) > 31 || !/^[0-3]$/.test(String(map[t]))) throw new Error(`That toolhead mapping is not valid for ${p.name}: colors are 0-31 and heads 0-3.`);
  }
  const lines = tools.map(t => `SET_PRINT_EXTRUDER_MAP CONFIG_EXTRUDER=${t} MAP_EXTRUDER=${map[t]}`);
  if (tools.length) {
    const usedHeads = [...new Set(tools.map(t => map[t]))];
    lines.push("SET_PRINT_USED_EXTRUDERS EXTRUDERS=" + usedHeads.join(","));
  }
  const bedLevel = withPrefFallback(prefs.autoLevel, p.autoLevel);
  const flowCalibrate = withPrefFallback(prefs.flowCalibrate, p.flowCalibrate);
  const timelapse = withPrefFallback(prefs.timelapse, p.timelapse);
  let prefsLine = "SET_PRINT_PREFERENCES BED_LEVEL=" + (bedLevel ? "1" : "0") +
    " FLOW_CALIBRATE=" + (flowCalibrate ? "1" : "0") +
    " TIME_LAPSE_CAMERA=" + (timelapse ? "1" : "0");
  // FLOW_CALIBRATE_EXTRUDERS restricts calibration to specific physical
  // extruders (0-3) — irrelevant, and omitted, unless flow calibration is
  // actually on for this print. No entry (or an empty list) means "leave the
  // firmware's own flow_calib_extruders as-is" (defaults to all four), same
  // as never having sent the parameter at all.
  if (flowCalibrate && Array.isArray(prefs.flowCalibrateExtruders)) {
    const idxs = [...new Set(prefs.flowCalibrateExtruders.map(n => parseInt(n, 10)).filter(n => n >= 0 && n <= 3))];
    if (idxs.length) prefsLine += " FLOW_CALIBRATE_EXTRUDERS='" + idxs.join(",") + "'";
  }
  lines.push(prefsLine);
  // Generous explicit bound, not the default 8s fast-command timeout —
  // whether SET_PRINT_PREFERENCES BED_LEVEL=1 merely stores a flag for the
  // print-start macro to consult later, or synchronously triggers physical
  // leveling itself, isn't confirmed from source (see CODE_AUDIT.md P1-2);
  // this is a safety ceiling for an unconfirmed-duration call, not a claim
  // that it should ever actually take this long.
  await http.sendGcode(p, lines.join("\n"), 5 * 60 * 1000);
}
exports.applyHeadMapping = applyHeadMapping;

async function unloadFilament(p, extruders) {
  for (const e of extruders) {
    // AUTO_FEEDING ... UNLOAD=1 is a physical retract/feed operation of
    // unconfirmed real-world duration — generous explicit bound rather than
    // the default 8s fast-command timeout or leaving it fully unbounded.
    await http.sendGcode(p, "AUTO_FEEDING EXTRUDER=" + parseInt(e, 10) + " UNLOAD=1", 5 * 60 * 1000);
  }
}
exports.unloadFilament = unloadFilament;

// ---- The filaments this printer has tuned print settings for ----
// Captured from a live U1 (firmware 1.6.0) via FILAMENT_PARA_GET_ALL_INFO, a
// read-only firmware command that dumps the filament_parameters tables. Held
// as a static list rather than queried per request on purpose: that command
// answers by writing ~55KB across ~177 entries into Moonraker's gcode_store
// ring buffer, which evicts the printer's real command history every time.
//
// The dump's KEYS are lookup patterns of the form
// `<vendor>_<type>_<subType>_<param>`, in which a lowercase `generic` token
// means "any" (see print_task_config.py's _search_filament_param_value,
// default_fill='generic'). The values a slot actually STORES spell those two
// wildcards differently — vendor "Generic", subType "" — which is what is
// recorded here. Confirmed by reading print_task_config off 16 live printers:
// Generic/PLA/"" fleet-wide, plus a human-set Polymaker/PLA/PolyTerra and
// RFID-set Snapmaker/PLA/Silk and Snapmaker/PLA/SnapSpeed, each matching its
// table key exactly.
//
// NOT the same list as the touchscreen's material picker — the screen offers
// BVOH, which has no tuned profile, and omits several engineering materials
// that do. This is "what the printer has settings for", which is the useful
// question when choosing what to load. The firmware validates none of these
// strings and falls back to generic parameters for an unknown one, so a
// filament missing here is a missing tuning profile, not a blocked material.
const FILAMENT_MATERIALS = [
  { vendor: "Generic", type: "ABS", subType: "" },
  { vendor: "Generic", type: "ASA", subType: "" },
  { vendor: "Generic", type: "PA", subType: "" },
  { vendor: "Generic", type: "PA-CF", subType: "" },
  { vendor: "Generic", type: "PA-GF", subType: "" },
  { vendor: "Generic", type: "PA6-CF", subType: "" },
  { vendor: "Generic", type: "PA6-GF", subType: "" },
  { vendor: "Generic", type: "PC", subType: "" },
  { vendor: "Generic", type: "PC-ABS", subType: "" },
  { vendor: "Generic", type: "PEBA", subType: "" },
  { vendor: "Generic", type: "PETG", subType: "" },
  { vendor: "Generic", type: "PETG", subType: "HF" },
  { vendor: "Generic", type: "PETG-CF", subType: "" },
  { vendor: "Generic", type: "PLA", subType: "" },
  { vendor: "Generic", type: "PLA-CF", subType: "" },
  { vendor: "Generic", type: "PVA", subType: "" },
  { vendor: "Generic", type: "TPU", subType: "" },
  { vendor: "Generic", type: "TPU", subType: "90A" },
  { vendor: "Generic", type: "TPU", subType: "95A HF" },
  { vendor: "Polymaker", type: "ABS", subType: "PolyLite" },
  { vendor: "Polymaker", type: "PETG", subType: "PolyLite" },
  { vendor: "Polymaker", type: "PLA", subType: "PolyLite" },
  { vendor: "Polymaker", type: "PLA", subType: "PolySonic" },
  { vendor: "Polymaker", type: "PLA", subType: "PolyTerra" },
  { vendor: "Snapmaker", type: "ABS", subType: "" },
  { vendor: "Snapmaker", type: "ASA", subType: "" },
  { vendor: "Snapmaker", type: "PEBA", subType: "90A" },
  { vendor: "Snapmaker", type: "PETG", subType: "" },
  { vendor: "Snapmaker", type: "PETG", subType: "HF" },
  { vendor: "Snapmaker", type: "PETG", subType: "Translucent" },
  { vendor: "Snapmaker", type: "PETG-CF", subType: "" },
  { vendor: "Snapmaker", type: "PLA", subType: "Basic" },
  { vendor: "Snapmaker", type: "PLA", subType: "Full Spectrum" },
  { vendor: "Snapmaker", type: "PLA", subType: "Matte" },
  { vendor: "Snapmaker", type: "PLA", subType: "Silk" },
  { vendor: "Snapmaker", type: "PLA", subType: "SnapSpeed" },
  { vendor: "Snapmaker", type: "PLA", subType: "Translucent" },
  { vendor: "Snapmaker", type: "PLA", subType: "Wood" },
  { vendor: "Snapmaker", type: "PLA-CF", subType: "" },
  { vendor: "Snapmaker", type: "TPU", subType: "90A" },
  { vendor: "Snapmaker", type: "TPU", subType: "95A HF" },
];
exports.filamentMaterials = FILAMENT_MATERIALS;

// Resolves a requested {vendor, type, subType} to the table's OWN entry, or
// null. Callers must write the returned object rather than what they were
// given: these values are interpolated into a gcode line and the firmware
// validates none of them, so identity against this table is the only thing
// standing between a request body and the printer's command parser.
function findFilamentMaterial(m) {
  if (!m || typeof m !== "object") return null;
  return FILAMENT_MATERIALS.find(x =>
    x.vendor === m.vendor && x.type === m.type && x.subType === (m.subType || "")) || null;
}
exports.findFilamentMaterial = findFilamentMaterial;

// ---- Set a slot's stored color and/or material on the printer itself ----
// SET_PRINT_FILAMENT_CONFIG is a real, registered print_task_config.py
// gcode command — the exact one the touchscreen itself issues — confirmed
// against dlgambill/u1hub's implementation (this codebase's origin) and
// re-read from Snapmaker/u1-klipper's own source. Deliberately mirrors that
// implementation closely rather than reinventing it:
//  - idle-only: the firmware has no documented "change color mid-print"
//    story, and there's no reason to risk finding out live.
//  - a slot with nothing loaded has no color to correct.
//  - an official Snapmaker RFID spool's color comes from the tag itself —
//    firmware refuses this write outright unless FORCE=1 is also passed,
//    which u1hub deliberately never does (forcing it also flips that slot's
//    filament_official to false). This does the same: block, don't bypass.
//  - after sending, re-query and confirm the printer actually reports back
//    the values just sent.
//
// The material parameters are VENDOR / FILAMENT_TYPE / FILAMENT_SUBTYPE —
// NOT the filament_vendor / filament_sub_type spellings the STATUS fields
// use. A wrong name is not a silent no-op: the firmware raises a gcode error
// and the touchscreen shows the user "System Anomaly". The three are also
// all-or-nothing (cmd_SET_PRINT_FILAMENT_CONFIG raises "incomplete
// parameters" if FILAMENT_TYPE arrives without the other two), so they are
// always written as one group.
//
// Colour and material are separate branches of the same firmware command and
// are deliberately sent together in a single call, because every accepted
// call also runs FLOW_RESET_K on that extruder — splitting them into two
// writes would reset that extruder's flow calibration twice.
//
// SAVE='1' is inherited from u1hub and kept for continuity. It is a no-op:
// cmd_SET_PRINT_FILAMENT_CONFIG never reads a SAVE parameter and persists
// unconditionally via update_snapmaker_config_file. Harmless, since Klipper
// ignores unrecognised parameters — left in place rather than removed as an
// unrelated change to a working write path.
async function setFilamentColor(p, ext, hex, opts) {
  const slot = parseInt(ext, 10);
  if (!(slot >= 0 && slot <= 3)) throw new Error("Slot must be 0–3");
  const m = /^#?([0-9a-fA-F]{6})$/.exec(String(hex || ""));
  if (!m) throw new Error("Color must be RRGGBB hex");
  const rgba = m[1].toUpperCase() + "FF";

  // Resolved before anything is sent, so an unknown material costs the
  // printer nothing at all.
  const requested = (opts || {}).material;
  const material = requested ? findFilamentMaterial(requested) : null;
  if (requested && !material) {
    throw new Error(
      (requested.vendor || "?") + " " + (requested.type || "?") +
      " is not a filament this printer has settings for");
  }

  const { ok, status, json } = await http.fetchJSONTimeout(http.baseUrl(p) + "/printer/objects/query?print_stats&print_task_config", 3500);
  if (!ok) throw new Error("Moonraker " + status);
  const st = (json.result || {}).status || {};
  const state = (st.print_stats || {}).state || "unknown";
  if (state === "printing" || state === "paused") throw new Error("Printer is " + state + " — colors can only be changed while idle");
  const ptc = st.print_task_config || {};
  if (!(ptc.filament_exist || [])[slot]) throw new Error("No filament loaded in slot T" + (slot + 1));
  if ((ptc.filament_edit || [])[slot] === false) throw new Error("T" + (slot + 1) + " is an official Snapmaker RFID spool — its color comes from the tag and can't be changed");

  let line = `SET_PRINT_FILAMENT_CONFIG CONFIG_EXTRUDER='${slot}'`;
  if (material) line += ` VENDOR='${material.vendor}' FILAMENT_TYPE='${material.type}' FILAMENT_SUBTYPE='${material.subType}'`;
  line += ` FILAMENT_COLOR_RGBA='${rgba}' SAVE='1'`;
  await http.sendGcode(p, line);

  const confirm = await http.fetchJSONTimeout(http.baseUrl(p) + "/printer/objects/query?print_task_config", 3500);
  if (!confirm.ok) throw new Error("Write sent but read-back failed: Moonraker " + confirm.status);
  const gotPtc = ((confirm.json.result || {}).status || {}).print_task_config || {};
  const got = (gotPtc.filament_color_rgba || [])[slot];
  if (String(got || "").toUpperCase() !== rgba) throw new Error("Write not confirmed — printer reports " + (got || "nothing"));
  if (material) {
    const gotType = (gotPtc.filament_type || [])[slot];
    const gotVendor = (gotPtc.filament_vendor || [])[slot];
    const gotSub = (gotPtc.filament_sub_type || [])[slot];
    if (gotVendor !== material.vendor || gotType !== material.type || gotSub !== material.subType) {
      const reported = [gotVendor, gotType, gotSub].filter(Boolean).join(" ").trim();
      throw new Error("Material not confirmed — printer reports " + (reported || "nothing"));
    }
  }
  return "#" + m[1].toUpperCase();
}
exports.setFilamentColor = setFilamentColor;

// exported for tests only — decodeHeads is the printer-data normalization
// this connector and its WebSocket variant must keep agreeing on.
exports._internal = { decodeHeads };

// ---- Exclude-object (stock Klipper module — identical to generic Klipper) ----
exports.getPlate = http.getPlate;
exports.excludeObject = http.excludeObject;

// ---- File management (stock Moonraker — identical to generic Klipper) ----
exports.listFiles = http.listFiles;
// "Does the printer already have this exact file?" — same shared Moonraker
// implementation for every connector that stores files through it, so the
// identity rules cannot drift between them.
exports.compareRemoteFile = http.compareRemoteFile;
// Read back after an upload, before a start (docs/TODO.md §37 P2).
exports.verifyUpload = http.verifyUpload;
exports.fetchJobHistory = http.fetchJobHistory;
exports.getThumbnail = http.getThumbnail;
exports.getFileMetadata = http.getFileMetadata;

// ---- Firmware (generic Moonraker query, reused as-is) ----
exports.getFirmwareInfo = http.queryFirmwareInfo;
exports.getHealth = http.queryHealth;
exports.querySyncFiles = http.querySyncFiles;
exports.downloadSyncFile = http.downloadSyncFile;
exports.deleteSyncFile = http.deleteSyncFile;
exports.deleteFile = http.deleteFile;

// ---- Camera: Snapmaker U1 monitor.jpg via Moonraker WebSocket RPC ----
// Mirrors the Python camera-proxy logic: start_monitor → fetch JPEG → idle
// stop_monitor. This start/stop-cooldown state machine is a quirk of
// Snapmaker's own camera plugin (it misbehaves if start_monitor is hammered),
// not a generic "camera" concept, so it lives entirely inside this connector —
// a future brand with a persistent RTSP/MJPEG stream wouldn't need anything
// like it. Keyed by p.url (not fleet array index, which server.js no longer
// threads through to connector calls).
const CAM_START_COOLDOWN = 5;   // seconds between repeated start_monitor calls
const CAM_IDLE_STOP      = 60;  // seconds of inactivity before stop_monitor
const camState = new Map();     // printer url -> { lastStart, lastRequest, stopTimer }

function getCamState(url) {
  if (!camState.has(url)) camState.set(url, { lastStart: 0, lastRequest: 0, stopTimer: null });
  return camState.get(url);
}

// Send a single JSON-RPC call over Moonraker's WebSocket then close immediately.
function cameraRpc(p, method, params = {}) {
  return new Promise(resolve => {
    if (typeof WebSocket === "undefined") return resolve(); // Node <21: skip silently
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    try {
      const ws   = new WebSocket(http.websocketUrl(p));
      const payload = JSON.stringify({ id: Date.now(), jsonrpc: "2.0", method, params });
      const timer = setTimeout(() => { try { ws.close(); } catch {} finish(); }, 3000);
      ws.onopen    = () => ws.send(payload);
      ws.onmessage = () => { clearTimeout(timer); try { ws.close(); } catch {} finish(); };
      ws.onerror   = () => { clearTimeout(timer); finish(); };
      ws.onclose   = () => { clearTimeout(timer); finish(); };
    } catch { finish(); }
  });
}

async function ensureCameraRunning(printer) {
  const st     = getCamState(printer.url);
  const domain = printer.cameraDomain || "lan";
  const now    = Date.now() / 1000;

  if (now - st.lastStart >= CAM_START_COOLDOWN) {
    st.lastStart = now;
    await cameraRpc(printer, "camera.start_monitor", { domain, interval: 0 });
    // Give the camera a moment to capture and write the first frame
    await new Promise(r => setTimeout(r, 1200));
  }

  st.lastRequest = now;
  if (st.stopTimer) clearTimeout(st.stopTimer);
  st.stopTimer = setTimeout(async () => {
    st.stopTimer = null;
    await cameraRpc(printer, "camera.stop_monitor", { domain });
  }, CAM_IDLE_STOP * 1000);
}

// Grab one camera frame as a JPEG buffer. Throws with a user-showable message.
async function getCameraSnapshot(p) {
  await ensureCameraRunning(p);
  const snapUrl = http.baseUrl(p) + "/server/files/camera/monitor.jpg";
  let r = await http.fetchTimeout(snapUrl, 6000);
  // If still 404 after the initial wait, retry once after another second
  if (r.status === 404) {
    await new Promise(ok => setTimeout(ok, 1000));
    r = await http.fetchTimeout(snapUrl, 6000);
  }
  if (!r.ok) throw new Error("Camera HTTP " + r.status + " — is the camera connected?");
  return { contentType: "image/jpeg", buffer: Buffer.from(await r.arrayBuffer()) };
}
exports.getCameraSnapshot = getCameraSnapshot;

// ---- Network inventory: device name / IP / MAC / serial (Snapmaker/
// Moonraker-fork-specific product_info block, not vanilla Moonraker) ----
async function getInventory(p) {
  try {
    const { ok, status, json } = await http.fetchJSONTimeout(http.baseUrl(p) + "/machine/system_info", 3500);
    if (!ok) return { name: p.name, online: false, error: "HTTP " + status };
    const si = json.result.system_info || {};
    const pi = si.product_info || {};
    const { iface, mac, ip } = http.pickIface(si.network || {});
    return {
      name: p.name, online: true,
      device_name: pi.device_name || null,
      machine_type: pi.machine_type || null,
      serial: pi.serial_number || null,
      iface, mac, ip
    };
  } catch (e) {
    return { name: p.name, online: false, error: e.name === "AbortError" ? "timeout" : e.message };
  }
}
exports.getInventory = getInventory;

// ---- Discovery: subnet scan fingerprinting this connector's product_info
// shape. Module-level (no configured printer yet), used by /api/discover. ----
async function discoverAt(base) {
  const { ok, json } = await http.fetchJSONTimeout(`${base}/machine/system_info`, 900);
  if (!ok) return null;
  const si = (json.result || {}).system_info;
  if (!si) return null;
  const pi = si.product_info || {};
  const { mac } = http.pickIface(si.network || {});
  return { url: base, device_name: pi.device_name || null, machine_type: pi.machine_type || null, serial: pi.serial_number || null, mac };
}
exports.discoverAt = discoverAt;
