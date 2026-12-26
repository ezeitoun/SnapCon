// test/loadedFilePrintPicker.test.js — the toolhead choice sent when the card
// prints a file that was uploaded earlier (its Loaded file).
//
// The card's Print of a Loaded file sent no choice, so the server used the one
// saved when the file was uploaded. The picker on the card stays editable after
// an upload, and a change made there went nowhere: on a FlashForge Creator 5
// the owner moved a colour to another toolhead, pressed Print, and the print
// used the toolheads chosen at upload (2026-12-06). The same code serves every
// printer that maps toolheads.
//
// Now: when the file selected in SnapCon is the Loaded file, Print sends what
// the picker shows. The server already lets a choice given with the Print
// replace the saved one. In every other case nothing is sent, as before.
//
// Extracted from public/app.js and run in a sandbox (the pattern
// test/fleet-eject.test.js documents) — app.js is browser code with no exports.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("node:vm");

const appSrc = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
function extractFn(name) {
  const start = appSrc.search(new RegExp("(?:async )?function " + name + "\\("));
  assert.ok(start > 0, name + " must exist in public/app.js");
  return appSrc.slice(start, appSrc.indexOf("\n}", start) + 2);
}

// One printer with a Loaded file, and the page's state around it.
function world({ selected = "Creator 5/part.gcode.3mf", caps = { headMapping: true }, allow = true, mapsel = { "7:0": "2", "7:1": "0" }, colours = [{ i: 0 }, { i: 1 }], map = {} } = {}) {
  const sent = [];
  const sandbox = {
    FLEET: [{ id: 7, name: "P", capabilities: caps, queuedFile: { name: "part.gcode.3mf", status: "ready" } }],
    SELECTED: selected, MAP: selected ? map : null, MAPSEL: mapsel, ALLOW_MAPPING: allow,
    neededColorsOrSlot: () => colours,
    postJSON: async (url, body) => { sent.push({ url, body }); return { ok: true, json: async () => ({ jobId: "j1", mapped: Object.keys(body.map || {}).length }) }; },
    pollJob: async () => true, setCardStatus() {}, loadFleet() {}, t: k => k, parseInt, String, Object,
  };
  vm.createContext(sandbox);
  for (const fn of ["headMappingApplies", "pickerMap", "selectedIsFile", "printQueuedFile"]) vm.runInContext(extractFn(fn), sandbox);
  const print = (opts) => vm.runInContext("printQueuedFile", sandbox)(7, "part.gcode.3mf", undefined, opts).then(() => JSON.parse(JSON.stringify(sent.at(-1).body)));
  return { sandbox, sent, print };
}

test("the selected file is the Loaded file: Print sends what the picker shows", async () => {
  const body = await world().print();
  assert.deepEqual(body, { printer: 7, filename: "part.gcode.3mf", map: { 0: 2, 1: 0 }, loaded: true });
  // The file's folder in SnapCon is not part of its name on the printer.
  for (const selected of ["part.gcode.3mf", "a/b/part.gcode.3mf", "a\\b\\part.gcode.3mf"]) {
    assert.deepEqual((await world({ selected }).print()).map, { 0: 2, 1: 0 }, selected);
  }
});

test("any other case sends no choice, and the server uses the one kept with the Loaded file", async () => {
  // Another file is selected, or none: the picker is not about the Loaded file.
  assert.deepEqual((await world({ selected: "other.gcode.3mf" }).print()).map, {});
  assert.deepEqual((await world({ selected: "Creator 5/part.gcode" }).print()).map, {});
  assert.deepEqual((await world({ selected: null }).print()).map, {});
  // Mapping switched off in Settings.
  assert.deepEqual((await world({ allow: false }).print()).map, {});
  // A printer that maps nothing, or follows no choice for this kind of file.
  assert.deepEqual((await world({ caps: {} }).print()).map, {});
  assert.deepEqual((await world({ caps: { headMapping: false } }).print()).map, {});
  // No picker was drawn for this printer (it holds no choice).
  assert.deepEqual((await world({ mapsel: {} }).print()).map, {});
  assert.deepEqual((await world({ mapsel: { "8:0": "1" } }).print()).map, {}, "another printer's choice is not this one's");
  // A reprint of the last job is not the card's Loaded file.
  const reprint = await world().print({ loaded: false });
  assert.deepEqual([reprint.map, reprint.loaded], [{}, false]);
});

test("a .3mf-only printer: its picker is sent for a Loaded .3mf, never for a .gcode", async () => {
  const caps = { headMapping: true, headMappingFor: "3mf" };
  assert.deepEqual((await world({ caps }).print()).map, { 0: 2, 1: 0 });
  const w = world({ caps, selected: "part.gcode" });
  w.sandbox.FLEET[0].queuedFile.name = "part.gcode";
  await vm.runInContext("printQueuedFile", w.sandbox)(7, "part.gcode");
  assert.deepEqual(JSON.parse(JSON.stringify(w.sent[0].body.map)), {});
});

test("one way of reading the picker, for a new send and for the Loaded file's Print", () => {
  const pushTo = extractFn("pushTo");
  assert.match(pushTo, /const map=resend \? \{ \.\.\.resend\.map \} : pickerMap\(printer, file\);/);
  assert.doesNotMatch(pushTo, /MAPSEL\[/, "pushTo no longer reads the picker by itself");
  assert.match(extractFn("printQueuedFile"), /const map=\(loaded&&selectedIsFile\(filename\)\)\?pickerMap\(printerId, filename\):\{\};/);
});
