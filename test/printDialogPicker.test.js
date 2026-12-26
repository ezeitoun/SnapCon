// test/printDialogPicker.test.js — the toolhead picker inside the print
// options dialog, in the views whose card shows no picker.
//
// What Print sent depended on the view. Full: the picker on the card. Camera:
// the picker is hidden by CSS, but the suggestion it held was sent all the
// same. Compact and List: nothing, so the printer used the file's own
// toolheads. The owner (2026-12-12): a "card that dont have a picker, should
// get it in the print options card", starting from SnapCon's suggestion as
// Full view does. So wherever the card shows no picker and a toolhead choice
// applies to the file, Print opens the dialog with the picker in it, for every
// printer: with "Force default behavior" on, or with no print option at all,
// the dialog shows the picker alone and the options stay the printer's own.
//
// One picker, two places: the dialog's rows are the card's rows
// (toolheadPickerHtml) over the same state (MAPSEL), so what the dialog shows
// is what is sent, and is what the Full card shows afterwards.
//
// The cards and the dialog are built by the real functions
// (test/helpers/cardHarness.js), with stand-ins for the dialog's elements.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { makeHarness, appSrc } = require("./helpers/cardHarness");

const FILE = "Hognose.gcode.3mf";
const HEADS = [
  { loaded: true, hex: "#FFFFFF", material: "PLA" }, { loaded: true, hex: "#FF0000", material: "PLA" },
  { loaded: true, hex: "#00FF00", material: "PLA" }, { loaded: true, hex: "#0000FF", material: "PLA" },
];
// The file's colours: white, red, green; the suggestion is the same-coloured toolheads 0, 1, 2.
const MAP = { palette: [{ i: 0, hex: "#FFFFFF", type: "PLA", used: true }, { i: 1, hex: "#FF0000", type: "PLA", used: true }, { i: 2, hex: "#00FF00", type: "PLA", used: true }], physicalHeads: 4 };
const OPTIONS = { autoLevel: true, flowCalibration: true, timelapse: true };
const printer = (o = {}) => ({
  id: 34, name: "C5 Mint", brand: "FlashForge", url: "http://192.0.2.34", online: true, state: "standby",
  filename: "", progress: 0, elapsed: null, heads: HEADS.map(h => ({ ...h })),
  capabilities: { filamentHeads: true, headMapping: true, ...OPTIONS }, forceDefaults: false, autoLevel: true, flowCalibrate: false, timelapse: false, ...o,
});
// The dialog's elements, by id: enough of an element for the dialog's own code.
function page({ view = "compact", selected = "Snakes/" + FILE, mapping = true } = {}) {
  const h = makeHarness({ view });
  const els = {};
  h.ctx.$ = id => els[id] || (els[id] = { id, innerHTML: "", textContent: "", className: "", title: "", disabled: false, style: {}, dataset: {},
    classList: { add() { els[id].shown = true; }, remove() { els[id].shown = false; }, contains: () => !!els[id].shown, toggle() {} },
    addEventListener() {}, querySelectorAll: () => [], querySelector: () => null });
  h.ctx.__map = MAP;
  h.run(`ALLOW_MAPPING=${mapping}; SELECTED=${JSON.stringify(selected)}; MAP=${selected ? "__map" : "null"}; MAPSEL={};
    var SEND_PLATE=1, SUGGEST_MATCHING=true, FLEET=[], QP_PRINTER=null, QP_MODE=null, QP_QUEUED_NAME=null, QP_LOADED=true, QP_PREFS={}, QP_EXT_SELECTED=new Set(), QP_ASK_OPTIONS=false, QP_UPLOAD_JOB=null;`);
  h.el = id => h.ctx.$(id);
  h.use = p => { h.ctx.__p = p; h.run("FLEET=[__p]"); return p; };
  h.needs = (p, mode = "push", name, loaded) => { h.use(p); h.ctx.__a = [mode, name, loaded]; return h.run("printNeedsDialog(__p, __a[0], __a[1], __a[2])"); };
  h.open = (p, mode = "push", name, opts) => { h.use(p); h.ctx.__a = [mode, name, opts]; h.run("openQuickPrintModal(__p.id, __a[0], __a[1], __a[2] || undefined)"); return h; };
  return h;
}
// What a picker's html shows as chosen, { colour: toolhead }.
const shown = html => {
  const out = {};
  for (const m of String(html).matchAll(/<button class="hs-sq([^"]*)"[^>]*data-pi="(\d+)" data-hi="(\d+)"/g)) if (/\bselected\b/.test(m[1])) out[m[2]] = Number(m[3]);
  return out;
};
const SUGGESTION = { 0: 0, 1: 1, 2: 2 };
const VIEWS_WITHOUT_A_PICKER = ["compact", "list", "camera"];

test("where the card shows no picker and a toolhead choice applies, Print opens the dialog, whatever the printer's settings", () => {
  for (const view of VIEWS_WITHOUT_A_PICKER) {
    assert.equal(page({ view }).needs(printer()), true, view + ": options asked and a choice applies");
    assert.equal(page({ view }).needs(printer({ forceDefaults: true })), true, view + ": Force default behavior on");
    assert.equal(page({ view }).needs(printer({ forceDefaults: undefined })), true, view + ": the setting never saved (on)");
    assert.equal(page({ view }).needs(printer({ capabilities: { filamentHeads: true, headMapping: true } })), true, view + ": a printer with no print option at all");
  }
});

test("in Full view the picker is on the card: the dialog opens only to ask for the options, as before", () => {
  assert.equal(page({ view: "regular" }).needs(printer()), true);
  assert.equal(page({ view: "regular" }).needs(printer({ forceDefaults: true })), false);
  assert.equal(page({ view: "regular" }).needs(printer({ capabilities: { filamentHeads: true, headMapping: true } })), false);
});

test("where no toolhead choice applies nothing changes: no dialog that was not there before", () => {
  for (const view of VIEWS_WITHOUT_A_PICKER) {
    const plain = (p, opts) => page({ view, ...opts }).needs(p);
    const forced = { forceDefaults: true };
    assert.equal(plain(printer(forced), { mapping: false }), false, view + ": toolhead mapping is off in Settings");
    assert.equal(plain(printer({ ...forced, capabilities: { filamentHeads: true, ...OPTIONS } })), false, view + ": the printer follows no choice");
    assert.equal(plain(printer({ ...forced, capabilities: { filamentHeads: true, headMapping: true, headMappingFor: "3mf", ...OPTIONS } }), { selected: "Part.gcode" }), false, view + ": a plain .gcode on a printer that follows a choice for a .3mf only");
    assert.equal(plain(printer({ ...forced, heads: HEADS.map(() => ({ loaded: false, hex: null, material: null })) })), false, view + ": nothing is loaded to choose from");
    // And where the options are asked anyway, they still are.
    assert.equal(plain(printer(), { mapping: false }), true, view);
  }
});

test("a Loaded file: the picker is about the file selected in SnapCon, so only when that is the Loaded file; never for Reprint", () => {
  const p = printer({ forceDefaults: true, queuedFile: { name: FILE, status: "ready", ts: 1000 } });
  assert.equal(page().needs(p, "queued", FILE, true), true, "the Loaded file is the file selected");
  assert.equal(page({ selected: "Other.gcode.3mf" }).needs(p, "queued", FILE, true), false, "another file is selected: its colours are not this file's");
  assert.equal(page({ selected: null }).needs(p, "queued", FILE, true), false, "no file selected");
  assert.equal(page().needs(p, "queued", FILE, false), false, "Reprint sends no choice, so it shows none");
});

test("the dialog shows the options and, under them, the picker, starting from the suggestion", () => {
  for (const view of VIEWS_WITHOUT_A_PICKER) {
    const h = page({ view }).open(printer());
    assert.equal(h.el("quickPrintModal").shown, true, view);
    assert.match(h.el("qpOpts").innerHTML, /qpopt-autoLevel/, view + ": the options are asked");
    assert.match(h.el("qpPicker").innerHTML, /class="cmap"/, view);
    assert.deepEqual(shown(h.el("qpPicker").innerHTML), SUGGESTION, view);
    assert.deepEqual(JSON.parse(JSON.stringify(h.run("pickerMap(34, SELECTED)"))), SUGGESTION, view + ": and that is what is sent");
  }
});

test("Force default behavior on, or no print option at all: the picker alone; the options are the printer's own and are not asked", () => {
  for (const p of [printer({ forceDefaults: true }), printer({ capabilities: { filamentHeads: true, headMapping: true } })]) {
    const h = page().open(p);
    assert.equal(h.el("qpOpts").innerHTML, "", "no option switches");
    assert.equal(h.el("qpExtruderWrap").style.display, "none", "and no which-toolheads-to-calibrate");
    assert.deepEqual(shown(h.el("qpPicker").innerHTML), SUGGESTION);
    assert.equal(h.run("quickPrintPrefs()"), undefined, "nothing is sent for the options: the printer's defaults apply, as with no dialog");
    assert.equal(h.el("qpPrint").disabled, false);
  }
});

test("the options asked are sent as before", () => {
  const h = page().open(printer({ capabilities: { filamentHeads: true, headMapping: true, ...OPTIONS, flowCalibrationPerExtruder: true }, flowCalibrate: true }));
  assert.deepEqual(JSON.parse(JSON.stringify(h.run("quickPrintPrefs()"))), { autoLevel: true, flowCalibrate: true, timelapse: false, flowCalibrateExtruders: [0, 1, 2, 3] });
  const noFlow = page().open(printer());
  assert.deepEqual(JSON.parse(JSON.stringify(noFlow.run("quickPrintPrefs()"))), { autoLevel: true, flowCalibrate: false, timelapse: false });
});

test("in Full view the dialog has no picker of its own", () => {
  const h = page({ view: "regular" }).open(printer());
  assert.match(h.el("qpOpts").innerHTML, /qpopt-autoLevel/);
  assert.equal(h.el("qpPicker").innerHTML, "");
});

test("a pick in the dialog is the choice: shown at once, sent, and what the Full card shows afterwards", () => {
  const h = page().open(printer());
  h.run('quickPrintPick("34", "1", "3")');
  assert.deepEqual(shown(h.el("qpPicker").innerHTML), { 0: 0, 1: 3, 2: 2 });
  assert.deepEqual(JSON.parse(JSON.stringify(h.run("pickerMap(34, SELECTED)"))), { 0: 0, 1: 3, 2: 2 });
  h.run('VIEW_MODE="regular"');
  assert.deepEqual(shown(h.card(h.ctx.__p)), { 0: 0, 1: 3, 2: 2 }, "the card's picker is the same picker");
  // A pick for a printer the dialog is not open for changes nothing.
  h.run('quickPrintPick("99", "0", "3")');
  assert.deepEqual(shown(h.el("qpPicker").innerHTML), { 0: 0, 1: 3, 2: 2 });
});

test("a Loaded file's Print starts from the choice kept with the file, in the dialog as on the card", () => {
  const p = printer({ queuedFile: { name: FILE, status: "ready", ts: 1000, map: { 0: 0, 1: 3, 2: 2 } } });
  const h = page().open(p, "queued", FILE);
  assert.deepEqual(shown(h.el("qpPicker").innerHTML), { 0: 0, 1: 3, 2: 2 });
  // Another file selected: the dialog is not about those colours, and Print sends nothing (the kept choice applies).
  const other = page({ selected: "Other.gcode.3mf" }).open(p, "queued", FILE);
  assert.equal(other.el("qpPicker").innerHTML, "");
  // Reprint: no picker.
  assert.equal(page().open(p, "queued", FILE, { loaded: false }).el("qpPicker").innerHTML, "");
});

test("a printer that follows a choice for a .3mf only: with a .gcode selected the dialog says so instead of offering one", () => {
  const p = printer({ capabilities: { filamentHeads: true, headMapping: true, headMappingFor: "3mf", ...OPTIONS } });
  const h = page({ selected: "Part.gcode" }).open(p);
  assert.equal(h.el("qpPicker").innerHTML, '<div class="cmap"><div class="settings-help">fleet.card.map_by_number_note</div></div>');
});

test("the card's picker is the same html as before, now from one function the dialog shares", () => {
  const h = page({ view: "regular" });
  const p = h.use(printer());
  const card = h.card(p);
  const picker = h.run("toolheadPickerHtml(__p, true)");
  assert.match(picker, /^<div class="cmap"><div class="cmaphdr-row">/);
  assert.ok(card.includes(picker), "the card holds exactly what the function gives");
  assert.deepEqual(shown(card), SUGGESTION);
  // A printing printer's card offers no picker, as before; nor does the dialog.
  assert.equal(/class="cmap"/.test(h.card(h.use(printer({ state: "printing" })))), false);
  assert.equal(h.run("toolheadPickerHtml(__p, false)"), "");
  const compact = page();
  for (const state of ["printing", "paused", "maintenance"]) assert.equal(compact.needs(printer({ forceDefaults: true, state })), false, state);
  assert.equal(compact.needs(printer({ forceDefaults: true, online: false })), false, "offline");
});

test("every Print on a card goes through the one decision, and the dialog has its place for the picker", () => {
  assert.equal(appSrc.split("if(printNeedsDialog(p,'queued',qf.name,true)) openQuickPrintModal(id,'queued',qf.name);").length - 1, 1, "the Loaded file's Print");
  assert.equal(appSrc.split("if(start&&printNeedsDialog(p,'push')){ openQuickPrintModal(id,'push'); return; }").length - 1, 1, "Print of the file selected");
  const html = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");
  const at = html.indexOf('id="quickPrintModal"');
  const box = html.slice(at, html.indexOf('id="qpStatus"', at));
  assert.ok(box.indexOf('id="qpOpts"') < box.indexOf('id="qpPicker"') && box.indexOf('id="qpPicker"') > box.indexOf('id="qpExtruderWrap"'), "options, which toolheads to calibrate, then the picker");
  assert.match(appSrc, /\$\("qpPicker"\)\.addEventListener\("click"/, "picks are taken by one listener on the picker's place");
});
