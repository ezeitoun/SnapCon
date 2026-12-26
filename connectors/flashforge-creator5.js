// connectors/flashforge-creator5.js — FlashForge Creator 5 and Creator 5 Pro:
// four independent toolheads, each with its own spool, on the same native API
// as the Adventurer 5M and the AD5X (flashforge-utils.js: port 8898, JSON,
// serialNumber + checkCode on every call).
//
// Same config fields as the other FlashForge connectors: url (host only),
// serial, verificationCode. The serial the API accepts is "SN" followed by the
// serial on the machine's label; the access code is the id the printer shows
// on its LAN-only screen. A wrong serial is answered "SN is different".
//
// WHAT THIS IS BUILT FROM. One Creator 5 (firmware 2.0.0), read on 2026-12-05:
// its /detail and /gcodeList answers, and which ports it has open. What has
// been tried on it since is listed below, with what has not. No Creator 5 Pro
// has been seen at all.
//
//   Read from the printer:
//     - /detail and /gcodeList answer in the AD5X's shape, with these
//       differences: nozzleCnt (4), nozzleTemps and nozzleTargetTemps (lists
//       of four), nozzleModel; no hasMatlStation; matlStationInfo is present
//       with four slots.
//     - rightTemp equalled nozzleTemps[0] and leftTemp nozzleTemps[1]: the
//       two-nozzle fields are leftovers here, not "the" nozzle.
//     - chamberTemp read -109 on the open-frame Creator 5. Not a reading.
//     - status read "loading" from 00:52 to 02:05 with nothing heating, and
//       "ready" from 02:06. Over that time the filament it reported changed
//       (two more slots loaded, two colours changed). So "loading" looks like
//       its filament screen, which the owner has yet to confirm; it is passed
//       on as it is.
//     - while it reported "loading", /gcodeThumb answered every file with one
//       generic file icon; once "ready", with each file's own preview (see
//       getThumbnail below).
//     - a stored file lists gcodeToolDatas (toolId 0-3, each with a slotId
//       1-4). The per-tool filamentWeight equalled the file's total for every
//       tool of both stored files, so it is not a per-tool figure there.
//     - 8898 and 8080 accept connections; 8899 (the older control port),
//       7125 and 80 refuse them.
//
//   Tried on the printer through SnapCon, 2026-12-05:
//     - upload: a 105 MB plain .gcode sliced for this machine arrived, is in
//       the printer's list with its print time, and was read back by name.
//       The printer lists a plain .gcode with gcodeToolCnt 0 and no tool data
//       (its own .gcode.3mf files carry both).
//     - file thumbnails: each file's own preview, a 110x110 PNG.
//
//   Tried on the printer through SnapCon, 2026-12-06 and 2026-12-07 (its
//   owner watching the machine):
//     - starting a sliced .3mf with a toolhead choice: accepted, and the
//       printer printed from the toolheads chosen (1, 4, 3 in one print and
//       3, 4, 3 in the next; the colour came out as assigned). "printing"
//       covers about eight minutes of preparation at layer 0 before the
//       first layer.
//     - cancel, and clearing the plate (the next start was accepted). While
//       it holds a cancelled job it answers an upload "Printer is busy"
//       (uploadBlocked below holds such a send back).
//     - matlStationInfo.currentSlot does name the toolhead in use while
//       printing.
//     - a print started with auto-level and flow calibration on ran to its
//       end; it took 26 minutes to reach its first layer, against 8 without
//       them. The status names neither step.
//
//   Tried on the printer through SnapCon, 2026-12-11 (its owner):
//     - bed temperature: set to 30; the bed then read 31 at target 30, the
//       printer idle. The four nozzle targets were not read at the time.
//     - pause and resume, about 3% into a print: both accepted. Paused, the
//       printer set the nozzle target to 0 and the nozzle cooled (from about
//       210 to 134 in under a minute). After the resume command it went on
//       reporting "paused" for about 50 seconds, then "printing" while the
//       nozzle reheated, and the print moved on about a minute and a half
//       after the command.
//     - a start with time-lapse on (and auto-level and flow calibration):
//       accepted, the print ran to its end, and the printer has a
//       time-lapse recording of it (its owner, 2026-12-12).
//     - the camera picture, while printing: a 640x480 JPEG from the stream
//       on port 8080, in about a second.
//
//   Seen on the printer through SnapCon, 2026-12-12 (its owner):
//     - an upload while it was printing: refused, "Printer is busy". The
//       print went on undisturbed.
//
//   Tried on the printer through SnapCon, 2026-12-13 (on its owner's word):
//     - an upload while it held a finished job, its pop-up not dismissed:
//       refused at once, "Printer is busy"; its state did not change
//       (uploadBlocked below now holds such a send back too).
//
//   Tried on the printer through SnapCon, 2026-12-25 (its owner at the machine):
//     - a held finished job answered at a print start, with "Clear the plate
//       prompt when I start a print" on and a file sent from SnapCon: the
//       plate confirmation, "ready" within a second, then the upload and the
//       start, about 24 seconds in all. An upload on its own was still
//       refused with the switch on. The same from the printer's own file
//       list, and from Reprint: not tried on the machine.
//     - Eject from the card after a finished job: "ready" within a second.
//     - a print of a file already on the printer, with a toolhead choice:
//       accepted in 1.3 seconds.
//     - a cancel while it was heating for a print: it kept the nozzle at 220
//       and the bed at 40 behind the cancelled-job prompt, and set both
//       targets to 0 by itself ten minutes after the cancel.
//
//   Taken from the shared FlashForge code, NOT yet tried on this machine:
//     a start with no toolhead choice. It is to be tried on the printer and
//     this list corrected from what it does.
//
//   From the community documentation's Creator 5 page (github.com/Parallel-7/
//   flashforge-api-docs, wiki "Creator 5 Series", read 2026-12-06). A lead,
//   not a reading of this printer; it describes firmware 1.7 to 1.9 and says
//   2.0.0 is not verified on hardware:
//     - /printGcode reads fileName, levelingBeforePrint (required),
//       flowCalibration, timeLapseVideo and materialMappings; it does not read
//       useMatlStation, gcodeToolCnt or firstLayerInspection. Whether the
//       printer acts on flowCalibration and timeLapseVideo is not said.
//     - a toolhead choice takes effect for a .3mf only; for a plain .gcode it
//       is ignored and each tool prints from the slot of its own number.
//     - temperatureCtl_cmd takes a `nozzles` list that is always four long
//       (a negative value: no change); rightNozzle and leftNozzle are unused.
//     - there is no ms_cmd (no load or unload command), and a command the
//       printer does not have is answered Success all the same.
//     - no confirmed signal for the toolhead in use; "loading" is probably a
//       filament load or unload.
//   What agrees with this printer's own answers: the colours and the #, an
//   unknown colour stored as white, no hasMatlStation, the nozzle lists.
//
//   Tried on the printer directly, 2026-12-06 (setFilamentColor below):
//     setting a slot's colour and material with the AD5X's msConfig_cmd.
//
//   Left out until tried directly on the printer: unloading filament (the
//   AD5X's ms_cmd). The server's route for it goes by whether the method
//   exists, so there is none here.
const ff = require("./flashforge-utils");
const { normHex } = require("../parser");

exports.label = "FlashForge Creator 5 / 5 Pro";
exports.brand = "FlashForge";
// No printerFamily: this connector drives two machines, and which one a
// printer is comes from the printer (its /detail `model`), not from here.
// See getCapabilities below.

// The stock API's port is fixed and flashforge-utils applies it, so a stored
// URL stays host-only and Settings shows no port field. No firmware mod that
// moves the API is known for this machine (7125 refused connections).
exports.address = { scheme: "http", defaultPort: 8898, portEditable: false, required: true };

exports.capabilities = {
  camera: true, cameraSnapshot: true,
  // Four physical toolheads, each holding one filament: two colours cannot
  // share one, and the wording is "head", not the AD5X's "slot".
  filamentHeads: true, headMapping: true, singleToolhead: false,
  // Tools are the slicer's filament indexes (the AD5X's bound); heads are the
  // machine's four.
  maxMapTools: 16, maxMapHeads: 4,
  // The choice is followed for a .3mf only. A plain .gcode prints each colour
  // on the toolhead of the same number: the printer's own screen offers the
  // choice for a .3mf and not for a .gcode (its owner's reading, 2026-12-06),
  // as the community documentation says. The page offers its picker
  // accordingly, and startPrintFile below refuses a choice a .gcode cannot take.
  headMappingFor: "3mf",
  // A slot's colour and material can be set: see setFilamentColor below.
  setColor: true, setMaterial: true,
  // The material list is the one the printer's own screen offers, not a table
  // of tuned settings as the U1's is: the page then leaves out its note about
  // that table and about flow calibration, neither of which is known here.
  materialsFromScreenList: true,
  // A print is started with three options (startPrintFile below): leveling
  // before the print, flow calibration and a time-lapse. The printer offers
  // all three on its own screen. One switch each: no per-toolhead choice.
  autoLevel: true, flowCalibration: true, timelapse: true,
  // After a finished print it waits for its plate to be confirmed clear and
  // takes no file until then (uploadBlocked); eject is that confirmation
  // [seen on the printer, 2026-12-13: Eject from SnapCon closed the pop-up of
  // a finished job]. Its owner may let SnapCon give it when a print is
  // started (server.js clearPlatePromptForPrint; Settings offers the switch
  // where this is true) [seen on the printer, 2026-12-25].
  plateClearPrompt: true,
  excludeObject: false, unloadFilament: false,
  firmwareInfo: false, inventory: false, discovery: false, webUi: false,
  // There is no stop path at all here: the HTTP API has only a graceful
  // cancel, and the raw control port the other models have is closed.
  estop: false
  // No maxBedTemp: the two models differ and neither limit has been read off
  // a printer, so the server's own 0-120 bound applies.
};

// ---- which machine a printer is ----
// The model each printer last reported about itself, kept in memory by
// printer id. It rides on the capabilities as `model`, where the server reads
// a printer's own word for what it is (public/printer-identity.js: a Creator 5
// reported "Creator 5"). Nothing is known until the printer has answered once
// since the server started, and then nothing is said.
const REPORTED_MODEL = new Map();
const modelKey = p => (p && (p.id != null ? "id:" + p.id : p.url ? "url:" + p.url : null));
function noteReportedModel(p, d) {
  const key = modelKey(p);
  if (!key) return;
  const m = typeof d.model === "string" ? d.model.trim() : "";
  if (m && m.length <= 60) REPORTED_MODEL.set(key, m); else REPORTED_MODEL.delete(key);
}
function getCapabilities(p) {
  const model = REPORTED_MODEL.get(modelKey(p));
  return model ? { ...exports.capabilities, model } : exports.capabilities;
}
exports.getCapabilities = getCapabilities;

const NOZZLES = 4;
const num = v => typeof v === "number" && Number.isFinite(v);
const EMPTY_HEAD = () => ({ loaded: false, hex: null, material: null, sub: null, official: false });
const colour = v => typeof v === "string" ? normHex(v) : null;

// The one nozzle reading SnapCon's status has room for. With four nozzles it
// is the active toolhead's; before the printer names one, the first nozzle
// being heated; with none in use, no reading rather than an arbitrary one.
function nozzleInUse(d, activeExt) {
  const temps = Array.isArray(d.nozzleTemps) ? d.nozzleTemps : [];
  const targets = Array.isArray(d.nozzleTargetTemps) ? d.nozzleTargetTemps : [];
  const at = i => num(temps[i]) ? { temp: Math.round(temps[i]), target: Math.round(num(targets[i]) ? targets[i] : 0) } : null;
  if (activeExt != null) return at(activeExt);
  for (let i = 0; i < NOZZLES; i++) if (num(targets[i]) && targets[i] > 0) return at(i);
  return null;
}

async function probe(p) {
  try {
    const d = await ff.ffDetail(p);
    noteReportedModel(p, d);
    const base = ff.decodeCommonStatus(p, d);
    const ms = d.matlStationInfo;
    // Read whenever the list is there: this machine sends no hasMatlStation.
    if (ms && Array.isArray(ms.slotInfos)) {
      const bySlot = new Map(ms.slotInfos.map(s => [s && s.slotId, s]));
      base.heads = Array.from({ length: NOZZLES }, (_, i) => {
        const s = bySlot.get(i + 1);   // slots are 1-based, heads 0-based
        if (!s || !s.hasFilament) return EMPTY_HEAD();
        return { loaded: true, hex: colour(s.materialColor), material: (typeof s.materialName === "string" && s.materialName) || null, sub: null, official: false };
      });
      base.activeExt = (Number.isInteger(ms.currentSlot) && ms.currentSlot >= 1 && ms.currentSlot <= NOZZLES) ? ms.currentSlot - 1 : null;
    } else {
      base.heads = [];
      base.activeExt = null;
    }
    base.hotend = nozzleInUse(d, base.activeExt);
    // While it unpacks a .3mf before printing, the printer reports numbers that
    // mean nothing (seen: layer 797774 of 1179517074, a duration of 9043979 s).
    // The status word is passed on; the numbers are not.
    if (d.status === "unzipping") { base.layer = null; base.elapsed = null; base.progress = 0; }
    return base;
  } catch (e) {
    // The printer's own words ("SN is different", "check code error") are the
    // one thing that tells the user what to fix, so they are passed on.
    return { name: p.name, online: false, error: e.name === "AbortError" ? "timeout" : e.message };
  }
}
exports.probe = probe;

exports.uploadFile = ff.uploadFile;
exports.verifyUpload = ff.verifyUpload;
exports.listFiles = ff.listFiles;
exports.getCameraSnapshot = ff.getCameraSnapshot;
exports.pause = ff.pause;
exports.resume = ff.resume;
exports.cancel = ff.cancel;
exports.eject = ff.eject;
// Whether the printer would refuse a new file as it is now, and if so why, in
// words for the operator; null when it would not, or when nothing says so. The
// server asks before a send (POST /api/print) with the printer's status and
// refuses the send up front, so that a file is not sent only to be refused.
// [seen on the printer, 2026-12-06] While it held a cancelled job (status
// "cancel", "cancelled" here) it answered four uploads "Printer is busy"; a
// second after its plate was cleared it took the same file.
// [seen on the printer, 2026-12-13] While it held a finished job with its
// pop-up up (status "completed", "complete" here) it answered an upload
// "Printer is busy" as well. Eject (setClearPlatform) tells the printer its
// plate is clear, so for a finished job the message says to take the print
// off first. While it prints it refuses a file too (2026-12-12), and that is
// not held back here: what becomes of a file sent to a printing printer
// (sent, kept waiting or refused) is the server's own rule, for every printer.
exports.uploadBlocked = (p, st) => {
  if (!st || !st.online) return null;
  if (st.state === "cancelled") return `${p.name} is holding a cancelled job and takes no new file until its plate is cleared. Press Eject on its card, or clear the plate on the printer, then send again.`;
  if (st.state === "complete") return `${p.name} is holding a finished job and takes no new file until its plate is cleared. Remove the print, then press Eject on its card or confirm on the printer's screen, and send again.`;
  return null;
};
// The bed alone. The shared command names two nozzles; this machine has four,
// in a list that (per the community documentation) must always be four long,
// each -200 here: no change, so that heating the bed never touches a nozzle.
const NO_CHANGE = -200;
exports.bedTemp = (p, t) => ff.ffControl(p, "temperatureCtl_cmd", {
  platform: Math.round(t), rightNozzle: NO_CHANGE, leftNozzle: NO_CHANGE, chamber: NO_CHANGE,
  nozzles: Array(NOZZLES).fill(NO_CHANGE)
});
// Never sent anywhere: see the capability above. It says so in its own words,
// since the shared FlashForge sentence ("acknowledges the command without
// halting") describes machines that have a control port to acknowledge on.
exports.estop = async () => {
  throw new Error("Emergency stop isn't available on this printer — its interface has no stop command. "
    + "Cancel the print, or cut power to the printer.");
};

// ---- starting a print ----
// FlashForge's /printGcode takes the toolhead choice in the same request that
// starts the print; SnapCon calls applyHeadMapping() and then startPrintFile()
// (server.js). So the choice waits here for the start that follows it, for a
// short time only, so that it can never be picked up by a later, unrelated
// print. Same arrangement, same request body, as the AD5X's stock-firmware
// path (flashforge-ad5x.js), kept apart from it so that neither machine's
// start can be changed by work on the other.
const PENDING_TTL_MS = 5 * 60 * 1000;
const START_WINDOW_3MF_MS = 120 * 1000;
const pendingMapping = new Map(); // p.url -> { pairs: [{ tool, head }], ts }

// The server has already checked the choice (checkToolMap); checked again
// here because this is where it leaves for the printer.
function wholeNumber(v, lo, hi, what) {
  const n = typeof v === "number" ? v : (typeof v === "string" && /^\d+$/.test(v)) ? Number(v) : NaN;
  if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(`Invalid ${what}: ${v}`);
  return n;
}

async function applyHeadMapping(p, tools, map) {
  const list = Array.isArray(tools) ? tools : [];
  const checked = list.map(t => ({
    tool: wholeNumber(t, 0, exports.capabilities.maxMapTools - 1, "tool"),
    head: wholeNumber((map || {})[t], 0, NOZZLES - 1, "toolhead")
  }));
  if (!checked.length) { pendingMapping.delete(p.url); return; }
  pendingMapping.set(p.url, { pairs: checked, ts: Date.now() });
}
exports.applyHeadMapping = applyHeadMapping;

// The job's choice for an option, else the printer's own default (Settings >
// Printers): the rule the U1 and the 5M use.
const chosen = (asked, printerDefault) => (asked !== undefined ? !!asked : !!printerDefault);

// opts.prefs: { autoLevel, flowCalibrate, timelapse }. All three are always
// sent, as booleans: levelingBeforePrint is required by the printer, and the
// other two are named in its request (what it does with them is to be seen on
// the machine).
async function startPrintFile(p, filename, opts = {}) {
  const prefs = (opts && opts.prefs) || {};
  const body = {
    fileName: filename,
    levelingBeforePrint: chosen(prefs.autoLevel, p.autoLevel),
    flowCalibration: chosen(prefs.flowCalibrate, p.flowCalibrate),
    timeLapseVideo: chosen(prefs.timelapse, p.timelapse)
  };
  const pending = pendingMapping.get(p.url);
  pendingMapping.delete(p.url);
  const chose = !!(pending && Date.now() - pending.ts < PENDING_TTL_MS && pending.pairs.length);
  const takesChoice = /\.3mf$/i.test(String(filename));
  if (chose && !takesChoice) {
    // A plain .gcode: the printer would ignore the choice and print each
    // colour on the toolhead of its own number. A choice that says exactly
    // that changes nothing and is simply not sent; any other would be shown as
    // applied and printed otherwise, so nothing is started.
    if (pending.pairs.some(({ tool, head }) => tool !== head)) {
      throw new Error("This printer follows a toolhead choice only for a .3mf file. A .gcode prints each color on the toolhead of the same number, so nothing was started.");
    }
  }
  if (chose && takesChoice) {
    // materialName and toolMaterialColor: what THIS FILE expects for each tool
    // (/gcodeList). slotMaterialColor: what the chosen toolhead holds now
    // (/detail). Neither read is required for the start to be sent.
    const [files, detail] = await Promise.all([
      ff.ffPost(p, "/gcodeList", {}, 8000).catch(() => null),
      ff.ffDetail(p).catch(() => null)
    ]);
    const file = files && Array.isArray(files.gcodeListDetail) ? files.gcodeListDetail.find(f => f && f.gcodeFileName === filename) : null;
    const fileTools = (file && Array.isArray(file.gcodeToolDatas)) ? file.gcodeToolDatas : [];
    const slots = (detail && detail.matlStationInfo && Array.isArray(detail.matlStationInfo.slotInfos)) ? detail.matlStationInfo.slotInfos : [];
    body.useMatlStation = true;
    body.gcodeToolCnt = pending.pairs.length;
    body.materialMappings = pending.pairs.map(({ tool, head }) => {
      const slotId = head + 1;
      const inFile = fileTools.find(t => t && t.toolId === tool) || {};
      const onHead = slots.find(s => s && s.slotId === slotId) || {};
      return {
        toolId: tool, slotId,
        materialName: (typeof inFile.materialName === "string" && inFile.materialName) || (typeof onHead.materialName === "string" && onHead.materialName) || "PLA",
        toolMaterialColor: colour(inFile.materialColor) || "",
        slotMaterialColor: colour(onHead.materialColor) || ""
      };
    });
  }
  // Confirmed against the printer's own state, never taken from the answer:
  // /printGcode says Success for starts it drops (flashforge-utils).
  // A .3mf is unpacked on the printer first: it reported "unzipping" for about
  // 12 s for a 35 MB file before "printing", against the shared wait of 15 s, so
  // a larger file would be called "never started" while still unpacking. The
  // wait ends as soon as the printer says it is printing; only a start that
  // truly fails costs the longer one.
  return ff.issuePrintAndConfirm(p, body, takesChoice ? { windowMs: START_WINDOW_3MF_MS } : undefined);
}
exports.startPrintFile = startPrintFile;

// ---- thumbnails ----
// While a real Creator 5 (firmware 2.0.0) reported "loading", /gcodeThumb
// answered Success for every file, its own two included, with one and the same
// picture: a generic file icon, a PNG of 116x112 and 6473 bytes. Two minutes
// later, "ready", it sent each file's own preview (110x110). The icon is not
// the file's picture, and the server lets a browser keep a thumbnail for a
// year, so it is answered as no thumbnail; the page then shows none and asks
// again another time. Told apart by all three of its measures, so that no
// real preview is taken for it.
const GENERIC_ICON = { bytes: 6473, width: 116, height: 112 };
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
function isGenericFileIcon(buf) {
  return Buffer.isBuffer(buf) && buf.length === GENERIC_ICON.bytes
    && buf.subarray(0, 8).equals(PNG_SIGNATURE) && buf.toString("latin1", 12, 16) === "IHDR"
    && buf.readUInt32BE(16) === GENERIC_ICON.width && buf.readUInt32BE(20) === GENERIC_ICON.height;
}
async function getThumbnail(p, file) {
  const picture = await ff.getThumbnail(p, file);
  if (isGenericFileIcon(picture.buffer)) { const e = new Error("No thumbnail"); e.status = 404; throw e; }
  return picture;
}
exports.getThumbnail = getThumbnail;

// ---- files ----
// Colours, materials and time from /gcodeList's gcodeListDetail. The per-tool
// filamentWeight is shown only when it can be one: on the stored files of a
// real Creator 5 every tool carried the whole file's weight, which summed over
// four tools is four times the file. A figure like that is left out.
async function getFileMetadata(p, file) {
  const j = await ff.ffPost(p, "/gcodeList", {}, 8000);
  const detail = (Array.isArray(j.gcodeListDetail) ? j.gcodeListDetail : []).find(f => f && f.gcodeFileName === file);
  if (!detail) return { palette: [], estimatedTime: null, isFS: false, fsFork: null };
  const tools = Array.isArray(detail.gcodeToolDatas) ? detail.gcodeToolDatas : [];
  const total = detail.totalFilamentWeight;
  const everyToolIsTheTotal = tools.length > 1 && num(total)
    && tools.every(t => t && num(t.filamentWeight) && Math.abs(t.filamentWeight - total) < 1e-6);
  const palette = tools.map((t, i) => ({
    i, hex: colour(t && t.materialColor), type: (t && typeof t.materialName === "string" && t.materialName) || "",
    wt: (!everyToolIsTheTotal && t && num(t.filamentWeight)) ? String(t.filamentWeight) : "",
    used: true
  }));
  return { palette, estimatedTime: num(detail.printingTime) && detail.printingTime > 0 ? detail.printingTime : null, isFS: false, fsFork: null };
}
exports.getFileMetadata = getFileMetadata;

// ---- a toolhead's colour and material ----
// msConfig_cmd { slot, mt, rgb } relabels a slot; no filament moves. Tried on
// a real Creator 5 (firmware 2.0.0, slot 1, 2026-12-06):
//   - it answers Success whatever it does with the command;
//   - the material is kept as sent (PLA to PETG and back);
//   - a colour is kept only if it is one of the printer's own, written with
//     the leading #. The AD5X list's red (#F72224), with or without the #,
//     was stored as white (#FFFFFF);
//   - afterwards the printer's screen showed the slot as written (the owner's
//     reading); on the AD5X the screen's icon goes black after such a write.
//     One limit, also the owner's reading: while the printer's own spool
//     screen is open it does not redraw; the change shows there after leaving
//     that screen and coming back. The slot itself is changed at once (it is
//     what /detail reports straight away).
//
// The two lists below are the printer's: its owner went through every colour
// and every material on its screen while its status was read once a second,
// and each value here is one it then reported. The colours are the AD5X's 24
// with slightly different values (only white is the same), so they are in
// the AD5X list's order under its names, except its two browns, called Dark
// Brown and Brown here. The printer itself names none of them.
// Never tried: a listed colour written without the #, a slot with no filament,
// or a change while the printer is doing anything but waiting.
const COLOR_PALETTE = [
  { name: "White", hex: "#FFFFFF" }, { name: "Yellow", hex: "#FFF245" }, { name: "Light Green", hex: "#DEF578" },
  { name: "Green", hex: "#21CC3D" }, { name: "Dark Green", hex: "#167A4B" }, { name: "Teal", hex: "#156682" },
  { name: "Cyan", hex: "#24E4A0" }, { name: "Light Blue", hex: "#7BD9F0" }, { name: "Blue", hex: "#4CAAF8" },
  { name: "Dark Blue", hex: "#2E54DD" }, { name: "Purple", hex: "#48358C" }, { name: "Violet", hex: "#A341F7" },
  { name: "Magenta", hex: "#F435F6" }, { name: "Pink", hex: "#D5B4DE" }, { name: "Coral", hex: "#FA6173" },
  { name: "Red", hex: "#F82D29" }, { name: "Dark Brown", hex: "#805003" }, { name: "Orange", hex: "#F9903B" },
  { name: "Cream", hex: "#FCEBD7" }, { name: "Tan", hex: "#D5C5A1" }, { name: "Brown", hex: "#B17C38" },
  { name: "Gray", hex: "#8C8C89" }, { name: "Light Gray", hex: "#BEBEBE" }, { name: "Black", hex: "#1B1B1B" }
];
exports.colorPalette = COLOR_PALETTE;

// The printer stores a material's name and nothing else, so each entry has no
// maker and no sub-type (the shape is the U1 table's, which the page's picker
// and the server's route already work with). In the order its owner went
// through them.
const FILAMENT_MATERIALS = ["PLA", "PETG", "PLA-CF", "PETG-CF", "ABS", "ASA", "SILK", "PET-CF", "PAHT-CF", "S-PAHT", "S-Multi", "PA-CF",
  "HIPS", "PVA", "TPU-90A", "TPU-95A", "TPU-64D", "BVOH", "ASA-CF", "ASA-GF", "ABS-GF", "PPA-CF", "PPS-CF"]
  .map(type => Object.freeze({ vendor: "", type, subType: "" }));
exports.filamentMaterials = FILAMENT_MATERIALS;

// The server resolves a request's material through this and forwards only the
// entry it returns, so a name can reach the printer only if it is in the table.
function findFilamentMaterial(m) {
  if (!m || typeof m !== "object") return null;
  if ((m.vendor || "") !== "" || (m.subType || "") !== "") return null;
  return FILAMENT_MATERIALS.find(x => x.type === m.type) || null;
}
exports.findFilamentMaterial = findFilamentMaterial;

function nearestListedColour(hex) {
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const [r, g, b] = rgb(hex);
  let best = COLOR_PALETTE[0].hex, bestDist = Infinity;
  for (const { hex: c } of COLOR_PALETTE) {
    const [cr, cg, cb] = rgb(c);
    const dist = (r - cr) ** 2 + (g - cg) ** 2 + (b - cb) ** 2;
    if (dist < bestDist) { bestDist = dist; best = c; }
  }
  return best;
}

// States in which a slot may be relabelled: the printer is waiting, not
// working. Everything else, a status word this file does not know included,
// is refused: the command has only ever been tried on a waiting printer.
const MAY_RELABEL = new Set(["standby", "complete", "cancelled"]);
const CONFIRM_READS = 3, CONFIRM_EVERY_MS = 400;

// Returns the colour that was applied, which is the nearest of the printer's
// own when another was asked for (the page offers only the printer's own).
async function setFilamentColor(p, extruderIndex, hex, opts) {
  const head = wholeNumber(extruderIndex, 0, NOZZLES - 1, "toolhead");
  const asked = colour(hex);
  if (!asked) throw new Error("Invalid colour: " + hex);
  const wanted = nearestListedColour(asked.length === 4 ? "#" + [...asked.slice(1)].map(ch => ch + ch).join("") : asked);
  const requested = (opts || {}).material;
  const material = requested ? findFilamentMaterial(requested) : null;
  if (requested && !material) throw new Error(String((requested && requested.type) || "That") + " is not a material this printer lists");

  const slotOf = d => ((d.matlStationInfo && Array.isArray(d.matlStationInfo.slotInfos)) ? d.matlStationInfo.slotInfos : []).find(s => s && s.slotId === head + 1) || null;
  const before = await ff.ffDetail(p);
  const state = ff.STATE_MAP[before.status] || before.status || "unknown";
  if (!MAY_RELABEL.has(state)) throw new Error("The printer is " + (before.status || "not answering with a status") + " — a toolhead's filament can only be changed while the printer is idle");
  const current = slotOf(before);
  if (!current || !current.hasFilament) throw new Error("No filament is loaded in that toolhead");
  const mt = material ? material.type : (typeof current.materialName === "string" ? current.materialName : "");
  if (!mt) throw new Error("That toolhead has no material set — choose a material as well as the colour");

  await ff.ffControl(p, "msConfig_cmd", { slot: head + 1, mt, rgb: wanted });

  // The answer was Success either way, so the slot itself is read back.
  let seen = null;
  for (let i = 0; i < CONFIRM_READS; i++) {
    if (i) await new Promise(r => setTimeout(r, CONFIRM_EVERY_MS));
    try { seen = slotOf(await ff.ffDetail(p)); } catch { continue; }
    if (seen && seen.materialName === mt && colour(seen.materialColor) === wanted) return wanted;
  }
  throw new Error("Not confirmed — the printer reports "
    + (seen ? [seen.materialName, colour(seen.materialColor) || seen.materialColor].filter(Boolean).join(" ") || "nothing" : "nothing") + " for that toolhead");
}
exports.setFilamentColor = setFilamentColor;

// No getPlate/excludeObject, getHealth, getFirmwareInfo, getInventory,
// discoverAt or unloadFilament: see the top of this file.
