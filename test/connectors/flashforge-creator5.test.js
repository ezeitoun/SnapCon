// test/connectors/flashforge-creator5.test.js — the FlashForge Creator 5 /
// 5 Pro connector: four toolheads on FlashForge's own API (port 8898).
//
// The status answer below has the fields a real Creator 5 (firmware 2.0.0)
// sent on 2026-12-05, with made-up values: no serial, address or MAC of a
// real machine is in this file. Every test talks to a local fake printer.
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { CONNECTOR_TYPES, getConnector, getAddress, listConnectorTypes } = require("../../connectors");

const TYPE = "flashforge-creator5";
const c5 = () => getConnector(TYPE);

// The colours and materials a real Creator 5 reported, one by one, while its
// owner went through every choice on its screen (2026-12-06). Values only:
// the printer names none of its colours.
const PRINTER_COLOURS = ["#FFFFFF", "#FFF245", "#DEF578", "#21CC3D", "#167A4B", "#156682", "#24E4A0", "#7BD9F0", "#4CAAF8", "#2E54DD", "#48358C", "#A341F7",
  "#F435F6", "#D5B4DE", "#FA6173", "#F82D29", "#805003", "#F9903B", "#FCEBD7", "#D5C5A1", "#B17C38", "#8C8C89", "#BEBEBE", "#1B1B1B"];
const PRINTER_MATERIALS = ["PLA", "PETG", "PLA-CF", "PETG-CF", "ABS", "ASA", "SILK", "PET-CF", "PAHT-CF", "S-PAHT", "S-Multi", "PA-CF", "HIPS", "PVA",
  "TPU-90A", "TPU-95A", "TPU-64D", "BVOH", "ASA-CF", "ASA-GF", "ABS-GF", "PPA-CF", "PPS-CF"];

const slot = (slotId, hasFilament, materialColor = "", materialName = "") => ({ hasFilament, materialColor, materialName, slotId });
// What the printer answers when idle. Note what is NOT there: hasMatlStation
// (the AD5X sends it, this machine does not).
const idleDetail = () => ({
  status: "ready", printProgress: 0, printDuration: 0, printFileName: "", printLayer: 0, targetPrintLayer: 0,
  platTemp: 23, platTargetTemp: 0,
  nozzleCnt: 4, nozzleModel: "0.4mm;0.4mm;0.4mm;0.4mm", nozzleTemps: [45, 28, 25, 24], nozzleTargetTemps: [0, 0, 0, 0],
  rightTemp: 45, rightTargetTemp: 0, leftTemp: 28, leftTargetTemp: 0,
  chamberTemp: -109, chamberTargetTemp: 0, coolingFanSpeed: 0, errorCode: "",
  camera: 1, cameraStreamUrl: "http://127.0.0.1:8080/?action=stream",
  model: "Creator 5", name: "Creator 5", firmwareVersion: "2.0.0", measure: "256X256X256",
  matlStationInfo: {
    currentLoadSlot: 0, currentSlot: 0, slotCnt: 4, stateAction: 1, stateStep: 0,
    slotInfos: [slot(1, true, "#FFF245", "PLA"), slot(2, false), slot(3, false), slot(4, false)]
  }
});
const tool = (toolId, slotId, materialColor, filamentWeight, materialName = "PLA") => ({ filamentWeight, materialColor, materialName, slotId, toolId });

// A printer speaking FlashForge's API: every call is a POST carrying the
// serial and the access code, answered with { code, message, ... }.
async function fakePrinter(t, opts = {}) {
  const state = { detail: opts.detail || idleDetail(), files: opts.files || [], thumb: opts.thumb || null, seen: [], printingAfterStart: opts.printingAfterStart !== false, keepsSlotChanges: opts.keepsSlotChanges !== false };
  const srv = http.createServer((req, res) => {
    let raw = "";
    req.on("data", d => raw += d);
    req.on("end", () => {
      let body = {};
      try { body = JSON.parse(raw || "{}"); } catch { /* an upload is not JSON */ }
      const path = new URL(req.url, "http://x").pathname;
      state.seen.push({ method: req.method, path, body });
      res.setHeader("content-type", "appliation/json");   // the printer's own spelling
      const reply = o => res.end(JSON.stringify(o));
      if (body.serialNumber !== "SNTEST0001") return reply({ code: 1, message: "SN is different" });
      if (path === "/detail") return reply({ code: 0, message: "Success", detail: state.detail });
      if (path === "/gcodeList") return reply({ code: 0, message: "Success", gcodeList: state.files.map(f => f.gcodeFileName), gcodeListDetail: state.files });
      if (path === "/printGcode") { if (state.printingAfterStart) state.detail = { ...state.detail, status: "printing" }; return reply({ code: 0, message: "Success" }); }
      if (path === "/control") {
        const { cmd, args } = body.payload || {};
        // What a real Creator 5 did with msConfig_cmd on 2026-12-06: always
        // "Success"; the material is kept as sent; a colour it lists (written
        // with the leading #) is kept, any other becomes white.
        if (cmd === "msConfig_cmd" && state.keepsSlotChanges) {
          const s = state.detail.matlStationInfo.slotInfos.find(x => x.slotId === args.slot);
          if (s) { s.materialName = args.mt; s.materialColor = PRINTER_COLOURS.includes(args.rgb) ? args.rgb : "#FFFFFF"; }
        }
        return reply({ code: 0, message: "Success" });
      }
      if (path === "/gcodeThumb") return reply({ code: 0, message: "Success", imageData: state.thumb ? state.thumb.toString("base64") : "" });
      res.statusCode = 404; res.end("{}");
    });
  });
  await new Promise(r => srv.listen(0, "127.0.0.1", r));
  t.after(() => new Promise(r => { srv.closeAllConnections(); srv.close(r); }));
  // An explicit port in the URL is kept as it is, so the fake is reached.
  const p = { id: "p_c5_" + srv.address().port, name: "C5 test", url: "http://127.0.0.1:" + srv.address().port, serial: "SNTEST0001", verificationCode: "testcode", connector: TYPE };
  return { p, state, calls: path => state.seen.filter(s => s.path === path) };
}

// ---------------------------------------------------------------------------
// What the connector says about itself
// ---------------------------------------------------------------------------

test("it is registered, as a FlashForge machine with a fixed API port and no port field", () => {
  assert.ok(CONNECTOR_TYPES.includes(TYPE));
  const entry = listConnectorTypes().find(c => c.type === TYPE);
  assert.equal(entry.label, "FlashForge Creator 5 / 5 Pro");
  assert.equal(entry.brand, "FlashForge");
  assert.equal(entry.virtual, false);
  assert.deepEqual(getAddress(TYPE), { scheme: "http", defaultPort: 8898, portEditable: false, required: true });
});

test("it declares four real toolheads, and offers nothing it has no way to do", () => {
  const caps = c5().capabilities;
  // Four separate toolheads, each with its own spool: not one nozzle fed by
  // four slots, which is what singleToolhead means on the AD5X.
  assert.equal(caps.filamentHeads, true);
  assert.equal(caps.headMapping, true);
  assert.equal(caps.singleToolhead, false);
  assert.equal(caps.maxMapHeads, 4);
  // A toolhead choice is followed for a .3mf only (see the start tests).
  assert.equal(caps.headMappingFor, "3mf");
  assert.equal(caps.camera, true);
  assert.equal(caps.cameraSnapshot, true);
  // No stop path at all on this machine: the API has no halt and the older
  // control port is closed. Declared false, so the button explains itself.
  assert.equal(caps.estop, false);
  // Tried on the printer: a slot's colour and material can be set.
  assert.equal(caps.setColor, true);
  assert.equal(caps.setMaterial, true);
  // Its material list is its own screen's, not a table of tuned settings: the
  // page's note about the U1's table is not shown for it.
  assert.equal(caps.materialsFromScreenList, true);
  // The three options a print can be started with (see the start tests below).
  assert.deepEqual([caps.autoLevel, caps.flowCalibration, caps.timelapse], [true, true, true]);
  assert.ok(!caps.flowCalibrationPerExtruder, "flow calibration is one switch here, not one per toolhead");
  for (const off of ["excludeObject", "unloadFilament", "firmwareInfo", "health", "inventory", "discovery", "webUi", "fileSync", "jobHistory"]) {
    assert.ok(!caps[off], off + " is not offered");
  }
  // A capability that is not offered has no method either: the server's
  // unload route goes by the method, not by the flag.
  for (const m of ["unloadFilament", "getHealth", "getFirmwareInfo", "getPlate", "excludeObject"]) {
    assert.equal(typeof c5()[m], "undefined", m);
  }
});

test("E-Stop says why it cannot stop this printer instead of pretending", async () => {
  await assert.rejects(c5().estop({ name: "C5 test", url: "http://127.0.0.1:1" }), /Emergency stop isn't available/);
});

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

test("an idle printer: online, standby, its bed, four toolheads from the filament list, and no nozzle singled out", async t => {
  const f = await fakePrinter(t);
  const st = await c5().probe(f.p);
  assert.equal(st.online, true);
  assert.equal(st.state, "standby");
  assert.deepEqual(st.bed, { temp: 23, target: 0 });
  // The filament list is read although the printer sends no hasMatlStation.
  assert.equal(st.heads.length, 4);
  assert.deepEqual(st.heads[0], { loaded: true, hex: "#FFF245", material: "PLA", sub: null, official: false });
  for (const i of [1, 2, 3]) assert.deepEqual(st.heads[i], { loaded: false, hex: null, material: null, sub: null, official: false });
  assert.equal(st.activeExt, null);
  // Four nozzles, none in use: no one of them is "the" nozzle. The old
  // right/left fields (45 here) are not a substitute.
  assert.equal(st.hotend, null);
  // -109 is not a temperature; the connector reports no chamber at all.
  assert.equal("chamber" in st, false);
  // The request carried the serial and the access code, as every call must.
  assert.deepEqual(f.calls("/detail")[0].body, { serialNumber: "SNTEST0001", checkCode: "testcode" });
});

test("while printing, the nozzle shown is the active toolhead's", async t => {
  const d = idleDetail();
  Object.assign(d, { status: "printing", printFileName: "part.gcode.3mf", printProgress: 0.25, printLayer: 12, targetPrintLayer: 80,
    nozzleTemps: [150, 151, 218, 149], nozzleTargetTemps: [150, 150, 220, 150] });
  d.matlStationInfo.currentSlot = 3;
  const st = await c5().probe((await fakePrinter(t, { detail: d })).p);
  assert.equal(st.state, "printing");
  assert.equal(st.activeExt, 2);
  assert.deepEqual(st.hotend, { temp: 218, target: 220 });
  assert.equal(st.filename, "part.gcode.3mf");
  assert.equal(st.progress, 0.25);
  assert.deepEqual(st.layer, { current: 12, total: 80 });
});

test("while heating with no active toolhead named yet, the nozzle shown is the one being heated", async t => {
  const d = idleDetail();
  Object.assign(d, { status: "heating", nozzleTemps: [25, 180, 25, 25], nozzleTargetTemps: [0, 210, 0, 0] });
  const st = await c5().probe((await fakePrinter(t, { detail: d })).p);
  assert.equal(st.activeExt, null);
  assert.deepEqual(st.hotend, { temp: 180, target: 210 });
});

test("nozzle lists that are missing or malformed give no nozzle reading, and never an error", async t => {
  for (const patch of [{ nozzleTemps: undefined, nozzleTargetTemps: undefined }, { nozzleTemps: "45;28", nozzleTargetTemps: [0, 210] }, { nozzleTemps: [null, "x"], nozzleTargetTemps: [200, 200] }]) {
    const d = { ...idleDetail(), ...patch };
    d.matlStationInfo.currentSlot = 2;
    const st = await c5().probe((await fakePrinter(t, { detail: d })).p);
    assert.equal(st.online, true);
    assert.equal(st.hotend, null);
  }
});

test("a status word SnapCon does not know is passed on as it is, never as idle", async t => {
  // A real Creator 5 reported "loading"; what it means is not established.
  const st = await c5().probe((await fakePrinter(t, { detail: { ...idleDetail(), status: "loading" } })).p);
  assert.equal(st.state, "loading");
});

test("slot colours are normalised, and a colour that is not one is dropped", async t => {
  const d = idleDetail();
  d.matlStationInfo.slotInfos = [slot(1, true, "fff245", "PLA"), slot(2, true, "red; background:url(x)", "PETG"), slot(3, true, "#0080FF", ""), slot(4, false, "#FFFFFF", "PLA")];
  const st = await c5().probe((await fakePrinter(t, { detail: d })).p);
  assert.deepEqual(st.heads.map(h => h.hex), ["#FFF245", null, "#0080FF", null]);
  assert.deepEqual(st.heads.map(h => h.material), ["PLA", "PETG", null, null]);
  assert.deepEqual(st.heads.map(h => h.loaded), [true, true, true, false]);
});

test("the model the printer reports is kept for telling which machine it is", async t => {
  // One connector for two machines: which one a printer is comes from the
  // printer. The page compares it with the printer a file was sliced for.
  const f = await fakePrinter(t);
  assert.equal("model" in c5().getCapabilities(f.p), false, "nothing known before it has answered");
  await c5().probe(f.p);
  const caps = c5().getCapabilities(f.p);
  assert.equal(caps.model, "Creator 5");
  assert.equal(caps.setColor, true, "with everything the connector declares");
  // Another printer on the same connector is not given this one's model.
  assert.equal("model" in c5().getCapabilities({ ...f.p, id: "p_other" }), false);
  assert.equal(c5().getCapabilities(undefined), c5().capabilities);
  // A model that is not a short plain name is not passed on.
  const g = await fakePrinter(t, { detail: { ...idleDetail(), model: { toString: () => "x" } } });
  await c5().probe(g.p);
  assert.equal("model" in c5().getCapabilities(g.p), false);
});

test("a printer without a filament list has no toolheads to show", async t => {
  const d = idleDetail();
  delete d.matlStationInfo;
  const st = await c5().probe((await fakePrinter(t, { detail: d })).p);
  assert.deepEqual(st.heads, []);
  assert.equal(st.activeExt, null);
});

test("a wrong serial shows the printer's own words, and an unreachable printer is offline", async t => {
  const f = await fakePrinter(t);
  const wrong = await c5().probe({ ...f.p, serial: "SNTEST0OO1" });
  assert.deepEqual([wrong.online, wrong.error], [false, "SN is different"]);
  const gone = await c5().probe({ name: "C5 gone", url: "http://127.0.0.1:1", serial: "x", verificationCode: "y" });
  assert.equal(gone.online, false);
  assert.ok(String(gone.error).length > 5);
});

// ---------------------------------------------------------------------------
// Starting a print
// ---------------------------------------------------------------------------

const FILES = [{
  gcodeFileName: "four.gcode.3mf", gcodeToolCnt: 4, printingTime: 1065, totalFilamentWeight: 3.95, useMatlStation: true,
  gcodeToolDatas: [tool(0, 1, "#FFFF0A", 3.95), tool(1, 2, "#0080FF", 3.95), tool(2, 3, "#FFFFFF", 3.95), tool(3, 4, "#FB02FF", 3.95, "PETG")]
}];

test("a start with a toolhead choice sends it in the same request, with the file's and the toolheads' materials", async t => {
  const d = idleDetail();
  d.matlStationInfo.slotInfos = [slot(1, true, "#FFF245", "PLA"), slot(2, true, "#111111", "PLA"), slot(3, false), slot(4, true, "FB02FF", "PETG")];
  const f = await fakePrinter(t, { detail: d, files: FILES });
  // File colour 0 on toolhead 2, file colour 3 on toolhead 4 (SnapCon counts from 0, the printer's slots from 1).
  await c5().applyHeadMapping(f.p, [0, 3], { 0: 1, 3: 3 });
  await c5().startPrintFile(f.p, "four.gcode.3mf");
  const sent = f.calls("/printGcode");
  assert.equal(sent.length, 1);
  const { serialNumber, checkCode, ...body } = sent[0].body;
  assert.deepEqual([serialNumber, checkCode], ["SNTEST0001", "testcode"]);
  assert.deepEqual(body, {
    fileName: "four.gcode.3mf", levelingBeforePrint: false, flowCalibration: false, timeLapseVideo: false, useMatlStation: true, gcodeToolCnt: 2,
    materialMappings: [
      { toolId: 0, slotId: 2, materialName: "PLA", toolMaterialColor: "#FFFF0A", slotMaterialColor: "#111111" },
      { toolId: 3, slotId: 4, materialName: "PETG", toolMaterialColor: "#FB02FF", slotMaterialColor: "#FB02FF" }
    ]
  });
  // The printer's "Success" is not taken as proof: its state is read before
  // the start and again after it (FlashForge acknowledges starts it drops).
  const order = f.state.seen.map(s => s.path);
  const at = order.indexOf("/printGcode");
  assert.ok(order.slice(0, at).includes("/detail"), "state read before the start");
  assert.ok(order.slice(at + 1).includes("/detail"), "state read after the start");
});

test("a start without a toolhead choice sends none, and a choice is used for one start only", async t => {
  const f = await fakePrinter(t, { files: FILES });
  await c5().startPrintFile(f.p, "four.gcode.3mf");
  assert.deepEqual(Object.keys(f.calls("/printGcode")[0].body).sort(), ["checkCode", "fileName", "flowCalibration", "levelingBeforePrint", "serialNumber", "timeLapseVideo"]);

  f.state.detail = idleDetail();
  await c5().applyHeadMapping(f.p, [1], { 1: 0 });
  await c5().startPrintFile(f.p, "four.gcode.3mf");
  assert.equal(f.calls("/printGcode")[1].body.gcodeToolCnt, 1);

  f.state.detail = idleDetail();
  await c5().startPrintFile(f.p, "four.gcode.3mf");
  assert.equal("materialMappings" in f.calls("/printGcode")[2].body, false);
});

test("a plain .gcode takes no toolhead choice: one that would move a colour is refused, one that changes nothing is simply not sent", async t => {
  // The printer follows a choice for a .3mf only; a .gcode prints each colour
  // on the toolhead of the same number, whatever it is sent. A choice that
  // says otherwise must never look as if it had been applied.
  const plain = { gcodeFileName: "plain.gcode", gcodeToolCnt: 0, printingTime: 100, totalFilamentWeight: 0, useMatlStation: false, gcodeToolDatas: [] };
  const f = await fakePrinter(t, { files: [...FILES, plain] });

  await c5().applyHeadMapping(f.p, [0, 1], { 0: 1, 1: 0 });
  await assert.rejects(c5().startPrintFile(f.p, "plain.gcode"), /only for a \.3mf/);
  assert.equal(f.calls("/printGcode").length, 0, "nothing was started");

  // Colour 1 on toolhead 1, colour 3 on toolhead 3: what the printer does anyway.
  await c5().applyHeadMapping(f.p, [0, 2], { 0: 0, 2: 2 });
  await c5().startPrintFile(f.p, "plain.gcode");
  assert.equal(f.calls("/printGcode").length, 1);
  assert.equal("materialMappings" in f.calls("/printGcode")[0].body, false);
  assert.equal("useMatlStation" in f.calls("/printGcode")[0].body, false);

  // The refused choice was not kept for the next start, of any file.
  f.state.detail = idleDetail();
  await c5().applyHeadMapping(f.p, [0], { 0: 3 });
  await assert.rejects(c5().startPrintFile(f.p, "PLAIN.GCODE"), /only for a \.3mf/);
  await c5().startPrintFile(f.p, "four.gcode.3mf");
  assert.equal("materialMappings" in f.calls("/printGcode").at(-1).body, false);

  // A .3mf, however its name is written, takes the choice as before.
  for (const name of ["four.gcode.3mf", "FOUR.GCODE.3MF", "four.3mf"]) {
    f.state.detail = idleDetail();
    await c5().applyHeadMapping(f.p, [0], { 0: 3 });
    await c5().startPrintFile(f.p, name);
    assert.deepEqual(f.calls("/printGcode").at(-1).body.materialMappings.map(m => [m.toolId, m.slotId]), [[0, 4]], name);
  }
});

test("auto-level, flow calibration and time-lapse go with the start: the job's choice, else the printer's own default", async t => {
  const options = body => [body.levelingBeforePrint, body.flowCalibration, body.timeLapseVideo];
  const f = await fakePrinter(t, { files: FILES });
  const start = async (p, opts) => { f.state.detail = idleDetail(); await c5().startPrintFile(p, "four.gcode.3mf", opts); return options(f.calls("/printGcode").at(-1).body); };

  // Nothing chosen and no defaults on the printer: all three off, and all three always sent.
  assert.deepEqual(await start(f.p), [false, false, false]);
  assert.deepEqual(await start(f.p, {}), [false, false, false]);
  assert.deepEqual(await start(f.p, { prefs: {} }), [false, false, false]);
  // The job's choice, each on its own.
  assert.deepEqual(await start(f.p, { prefs: { autoLevel: true } }), [true, false, false]);
  assert.deepEqual(await start(f.p, { prefs: { flowCalibrate: true } }), [false, true, false]);
  assert.deepEqual(await start(f.p, { prefs: { timelapse: true } }), [false, false, true]);
  assert.deepEqual(await start(f.p, { prefs: { autoLevel: true, flowCalibrate: true, timelapse: true } }), [true, true, true]);
  // The printer's own defaults (Settings > Printers) when the job says nothing.
  const withDefaults = { ...f.p, autoLevel: true, flowCalibrate: true, timelapse: true };
  assert.deepEqual(await start(withDefaults), [true, true, true]);
  assert.deepEqual(await start(withDefaults, { prefs: {} }), [true, true, true]);
  // A job's explicit "off" wins over a default that is on.
  assert.deepEqual(await start(withDefaults, { prefs: { autoLevel: false, flowCalibrate: false, timelapse: false } }), [false, false, false]);
  // They are booleans on the wire, whatever was passed.
  assert.deepEqual(await start(f.p, { prefs: { autoLevel: 1, flowCalibrate: "yes", timelapse: 0 } }), [true, true, false]);
});

test("a .3mf is unpacked by the printer before it prints, so its start is given longer to show", async t => {
  // A real Creator 5 reported "unzipping" for about 12 s after a 35 MB .3mf was
  // started, against the shared 15 s wait; a larger file would be reported as
  // never started while the printer was still unpacking it.
  const ffu = require("../../connectors/flashforge-utils");
  const real = ffu.issuePrintAndConfirm;
  const seen = [];
  ffu.issuePrintAndConfirm = async (p, body, opts) => { seen.push({ file: body.fileName, opts }); return { code: 0 }; };
  t.after(() => { ffu.issuePrintAndConfirm = real; });
  const f = await fakePrinter(t, { files: FILES });
  await c5().startPrintFile(f.p, "four.gcode.3mf");
  await c5().startPrintFile(f.p, "FOUR.3MF");
  await c5().startPrintFile(f.p, "plain.gcode");
  assert.deepEqual(seen.map(s => [s.file, s.opts && s.opts.windowMs]), [["four.gcode.3mf", 120000], ["FOUR.3MF", 120000], ["plain.gcode", undefined]]);
});

test("while the printer unpacks a .3mf it reports numbers that mean nothing; none of them is shown", async t => {
  // Seen: status "unzipping", layer 797774 of 1179517074, a duration of 9043979 s, no file name.
  const d = { ...idleDetail(), status: "unzipping", printLayer: 797774, targetPrintLayer: 1179517074, printDuration: 9043979, printProgress: 0.42, printFileName: "" };
  const st = await c5().probe((await fakePrinter(t, { detail: d })).p);
  assert.equal(st.state, "unzipping", "the word is passed on; it is never called idle");
  assert.deepEqual([st.layer, st.elapsed, st.progress], [null, null, 0]);
  // Any other status keeps its readings.
  const p2 = await c5().probe((await fakePrinter(t, { detail: { ...idleDetail(), status: "printing", printLayer: 3, targetPrintLayer: 177, printDuration: 60, printProgress: 0.01 } })).p);
  assert.deepEqual([p2.layer, p2.elapsed, p2.progress], [{ current: 3, total: 177 }, 60, 0.01]);
});

test("a toolhead choice outside the machine's four toolheads is refused before anything is sent", async t => {
  const f = await fakePrinter(t, { files: FILES });
  for (const [tools, map] of [[[0], { 0: 4 }], [[0], { 0: -1 }], [[16], { 16: 0 }], [[0], { 0: "1; M112" }], [[0], {}], [[0.5], { 0.5: 1 }]]) {
    await assert.rejects(c5().applyHeadMapping(f.p, tools, map), /Invalid (tool|toolhead)/, JSON.stringify([tools, map]));
  }
  // Nothing was kept from the refused choices.
  await c5().startPrintFile(f.p, "four.gcode.3mf");
  assert.equal(f.calls("/printGcode").length, 1);
  assert.equal("materialMappings" in f.calls("/printGcode")[0].body, false);
});

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

test("a file's colours and time are read from the printer's list; a per-toolhead weight that is only the file's total is not shown", async t => {
  const real = { gcodeFileName: "real.gcode.3mf", gcodeToolCnt: 2, printingTime: 600, totalFilamentWeight: 10, useMatlStation: true, gcodeToolDatas: [tool(0, 1, "#FFFFFF", 4), tool(1, 2, "0080ff", 6)] };
  const single = { gcodeFileName: "single.gcode.3mf", gcodeToolCnt: 1, printingTime: 60, totalFilamentWeight: 2.5, useMatlStation: true, gcodeToolDatas: [tool(0, 1, "#FFFFFF", 2.5)] };
  const f = await fakePrinter(t, { files: [...FILES, real, single] });

  const demo = await c5().getFileMetadata(f.p, "four.gcode.3mf");
  assert.equal(demo.estimatedTime, 1065);
  assert.deepEqual(demo.palette.map(x => x.hex), ["#FFFF0A", "#0080FF", "#FFFFFF", "#FB02FF"]);
  assert.deepEqual(demo.palette.map(x => x.type), ["PLA", "PLA", "PLA", "PETG"]);
  // 3.95 g for each of four toolheads, in a file of 3.95 g: not a per-toolhead figure.
  assert.deepEqual(demo.palette.map(x => x.wt), ["", "", "", ""]);

  assert.deepEqual((await c5().getFileMetadata(f.p, "real.gcode.3mf")).palette.map(x => [x.hex, x.wt]), [["#FFFFFF", "4"], ["#0080FF", "6"]]);
  assert.deepEqual((await c5().getFileMetadata(f.p, "single.gcode.3mf")).palette.map(x => x.wt), ["2.5"]);
  assert.deepEqual(await c5().getFileMetadata(f.p, "absent.gcode.3mf"), { palette: [], estimatedTime: null, isFS: false, fsFork: null });

  assert.deepEqual((await c5().listFiles(f.p)).map(x => x.path), ["four.gcode.3mf", "real.gcode.3mf", "single.gcode.3mf"]);
  assert.equal((await c5().verifyUpload(f.p, "real.gcode.3mf", null, { attempts: 1 })).result, "acknowledged");
});

// ---------------------------------------------------------------------------
// A toolhead's colour and material
// ---------------------------------------------------------------------------

test("it offers exactly the printer's own colours and materials", () => {
  const c = c5();
  assert.deepEqual(c.colorPalette.map(x => x.hex), PRINTER_COLOURS);
  assert.ok(c.colorPalette.every(x => typeof x.name === "string" && x.name.length > 2));
  assert.equal(new Set(c.colorPalette.map(x => x.name)).size, 24, "each colour has its own name");
  // The printer stores a material's name and nothing else: no maker, no sub-type.
  assert.deepEqual(c.filamentMaterials, PRINTER_MATERIALS.map(type => ({ vendor: "", type, subType: "" })));
});

test("a material is accepted only as the table's own entry", () => {
  const c = c5();
  const petg = c.findFilamentMaterial({ vendor: "", type: "PETG", subType: "" });
  assert.equal(petg, c.filamentMaterials[1], "the table's object, never the caller's");
  assert.equal(c.findFilamentMaterial({ type: "TPU-95A" }), c.filamentMaterials[15]);
  for (const bad of [null, "PLA", {}, { type: "PLA+" }, { type: "pla" }, { vendor: "Generic", type: "PLA" }, { type: "PLA", subType: "HF" }, { type: "PLA\", \"rgb\": \"#000000" }]) {
    assert.equal(c.findFilamentMaterial(bad), null, JSON.stringify(bad));
  }
});

test("setting a colour sends the printer's command with the #, keeps the material, and is confirmed by reading the slot back", async t => {
  const f = await fakePrinter(t);
  const applied = await c5().setFilamentColor(f.p, 0, "#F82D29");
  assert.equal(applied, "#F82D29");
  assert.deepEqual(f.calls("/control").map(s => s.body.payload), [{ cmd: "msConfig_cmd", args: { slot: 1, mt: "PLA", rgb: "#F82D29" } }]);
  assert.deepEqual(f.state.detail.matlStationInfo.slotInfos[0], slot(1, true, "#F82D29", "PLA"));
  // Read before (may it be changed, and what is there) and after (did it take).
  const order = f.state.seen.map(s => s.path);
  assert.deepEqual([order.indexOf("/detail") < order.indexOf("/control"), order.lastIndexOf("/detail") > order.indexOf("/control")], [true, true]);
});

test("a colour the printer does not list is never sent as it is: the nearest of its own goes instead, and is what comes back", async t => {
  const f = await fakePrinter(t);
  // The AD5X's red. A real Creator 5 stored it as white; its own red is #F82D29.
  assert.equal(await c5().setFilamentColor(f.p, 0, "#F72224"), "#F82D29");
  assert.equal(await c5().setFilamentColor(f.p, 0, "21cc3d"), "#21CC3D");
  assert.deepEqual(f.calls("/control").map(s => s.body.payload.args.rgb), ["#F82D29", "#21CC3D"]);
  await assert.rejects(c5().setFilamentColor(f.p, 0, "red"), /Invalid colou?r/);
  assert.equal(f.calls("/control").length, 2);
});

test("setting a material sends its name with the colour", async t => {
  const f = await fakePrinter(t);
  const petg = c5().findFilamentMaterial({ vendor: "", type: "PETG", subType: "" });
  assert.equal(await c5().setFilamentColor(f.p, 0, "#FFF245", { material: petg }), "#FFF245");
  assert.deepEqual(f.calls("/control")[0].body.payload, { cmd: "msConfig_cmd", args: { slot: 1, mt: "PETG", rgb: "#FFF245" } });
  assert.deepEqual(f.state.detail.matlStationInfo.slotInfos[0], slot(1, true, "#FFF245", "PETG"));
  // Checked again where it leaves for the printer: a material that is not the table's is refused.
  await assert.rejects(c5().setFilamentColor(f.p, 0, "#FFF245", { material: { vendor: "", type: "PLA+", subType: "" } }), /not a material this printer lists/);
  assert.equal(f.calls("/control").length, 1);
});

test("nothing is sent while the printer is busy, for an empty toolhead, or for a toolhead it does not have", async t => {
  for (const status of ["printing", "pause", "heating", "busy", "loading", "error", "something-new"]) {
    const f = await fakePrinter(t, { detail: { ...idleDetail(), status } });
    await assert.rejects(c5().setFilamentColor(f.p, 0, "#F82D29"), /only be changed while (it|the printer) is idle/, status);
    assert.equal(f.calls("/control").length, 0, status);
  }
  for (const status of ["ready", "completed", "cancel"]) {
    const f = await fakePrinter(t, { detail: { ...idleDetail(), status } });
    assert.equal(await c5().setFilamentColor(f.p, 0, "#F82D29"), "#F82D29", status);
  }
  const f = await fakePrinter(t);
  await assert.rejects(c5().setFilamentColor(f.p, 1, "#F82D29"), /No filament/);   // slot 2 is empty
  for (const bad of [-1, 4, 1.5, "0; M112", undefined]) await assert.rejects(c5().setFilamentColor(f.p, bad, "#F82D29"), /Invalid toolhead/, String(bad));
  assert.equal(f.calls("/control").length, 0);
});

test("a change the printer answers Success to and does not keep is reported as not made", async t => {
  // The printer says Success whatever it does with the command.
  const f = await fakePrinter(t, { keepsSlotChanges: false });
  await assert.rejects(c5().setFilamentColor(f.p, 0, "#F82D29"), /not confirmed.*PLA #FFF245/i);
  const g = await fakePrinter(t, { keepsSlotChanges: false });
  await assert.rejects(c5().setFilamentColor(g.p, 0, "#FFF245", { material: c5().filamentMaterials[1] }), /not confirmed.*PLA #FFF245/i);
});

test("a loaded toolhead with no material set needs one chosen with the colour", async t => {
  const d = idleDetail();
  d.matlStationInfo.slotInfos[0] = slot(1, true, "#FFF245", "");
  const f = await fakePrinter(t, { detail: d });
  await assert.rejects(c5().setFilamentColor(f.p, 0, "#F82D29"), /choose a material/i);
  assert.equal(f.calls("/control").length, 0);
  assert.equal(await c5().setFilamentColor(f.p, 0, "#F82D29", { material: c5().filamentMaterials[0] }), "#F82D29");
});

// A PNG as far as its header goes: signature, then an IHDR giving the size.
function png(width, height, bytes) {
  const b = Buffer.alloc(bytes);
  Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13]).copy(b, 0);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(width, 16); b.writeUInt32BE(height, 20);
  return b;
}

test("a file's preview is passed on; the generic file icon the printer sends in its place is not", async t => {
  // Seen on a real Creator 5: while it reported "loading" it answered every
  // thumbnail request, Success, with one and the same file icon (a PNG of
  // 116x112 and 6473 bytes); once "ready", with each file's own 110x110 preview.
  const f = await fakePrinter(t, { files: FILES, thumb: png(110, 110, 9461) });
  const real = await c5().getThumbnail(f.p, "four.gcode.3mf");
  assert.deepEqual([real.contentType, real.buffer.length], ["image/png", 9461]);
  assert.deepEqual(f.calls("/gcodeThumb")[0].body, { serialNumber: "SNTEST0001", checkCode: "testcode", fileName: "four.gcode.3mf" });

  f.state.thumb = png(116, 112, 6473);
  await assert.rejects(c5().getThumbnail(f.p, "four.gcode.3mf"), e => e.status === 404 && /No thumbnail/.test(e.message));

  // Only that exact icon: the same size of picture with other content is a picture.
  f.state.thumb = png(116, 112, 7000);
  assert.equal((await c5().getThumbnail(f.p, "four.gcode.3mf")).buffer.length, 7000);
  f.state.thumb = png(110, 110, 6473);
  assert.equal((await c5().getThumbnail(f.p, "four.gcode.3mf")).buffer.length, 6473);

  // No picture at all is still "no thumbnail".
  f.state.thumb = null;
  await assert.rejects(c5().getThumbnail(f.p, "four.gcode.3mf"), e => e.status === 404);
});

// ---------------------------------------------------------------------------
// Controls go to the printer's own commands
// ---------------------------------------------------------------------------

test("pause, resume, cancel, clear the plate and bed temperature send FlashForge's own commands", async t => {
  const f = await fakePrinter(t);
  await c5().pause(f.p); await c5().resume(f.p); await c5().cancel(f.p); await c5().eject(f.p); await c5().bedTemp(f.p, 60);
  assert.deepEqual(f.calls("/control").map(s => s.body.payload), [
    { cmd: "jobCtl_cmd", args: { jobID: "", action: "pause" } },
    { cmd: "jobCtl_cmd", args: { jobID: "", action: "continue" } },
    { cmd: "jobCtl_cmd", args: { jobID: "", action: "cancel" } },
    { cmd: "stateCtrl_cmd", args: { action: "setClearPlatform" } },
    // Four nozzles: the list is always four long, each "no change", so that
    // heating the bed never touches a nozzle.
    { cmd: "temperatureCtl_cmd", args: { platform: 60, rightNozzle: -200, leftNozzle: -200, chamber: -200, nozzles: [-200, -200, -200, -200] } }
  ]);
  await c5().bedTemp(f.p, 0);
  assert.equal(f.calls("/control").at(-1).body.payload.args.platform, 0);
  await c5().bedTemp(f.p, 60.4);
  assert.equal(f.calls("/control").at(-1).body.payload.args.platform, 60);
});

// ---------------------------------------------------------------------------
// A file the printer would refuse is not sent
// ---------------------------------------------------------------------------

test("a new file is held back while the printer holds a cancelled or a finished job, and only then", () => {
  // Seen on the printer. 2026-12-06: four sends answered "Printer is busy"
  // while it reported "cancel", and the next one was accepted a second after
  // its plate was cleared. 2026-12-13: one answered "Printer is busy" while it
  // held a finished job with its pop-up up ("completed"). The server asks
  // before it sends (uploadBlocked).
  const p = { name: "C5 Lime" };
  const cancelled = c5().uploadBlocked(p, { online: true, state: "cancelled" });
  assert.match(cancelled, /^C5 Lime is holding a cancelled job/);
  assert.match(cancelled, /Eject/, "it says what to press");
  const finished = c5().uploadBlocked(p, { online: true, state: "complete" });
  assert.match(finished, /^C5 Lime is holding a finished job/);
  assert.match(finished, /Remove the print/, "Eject tells the printer its plate is clear: the print comes off first");
  assert.match(finished, /Eject/);
  // Nothing else is held back here: an idle printer takes a file, and what
  // becomes of a file for a printing one is the server's own rule.
  for (const st of [{ online: true, state: "standby" }, { online: true, state: "printing" }, { online: true, state: "paused" },
    { online: false, state: "cancelled" }, { online: false, state: "complete" }, {}, null, undefined]) {
    assert.equal(c5().uploadBlocked(p, st), null, JSON.stringify(st));
  }
  // Seen on this machine alone, so the other FlashForge printers have no such rule.
  for (const type of ["flashforge-ad5x", "flashforge-adventurer"]) assert.equal(getConnector(type).uploadBlocked, undefined, type);
});
