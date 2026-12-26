// test/spoolDialogColourOnly.test.js — the filament dialog on a printer that
// can relabel a spool (colour, material) but cannot unload it.
//
// The dialog began as "Unload filament?", with the colour editor as a second
// view reached from it, and a spool was clickable only where the printer could
// unload. The FlashForge Creator 5 can set a slot's colour and material and
// has no unload command (not built: never tried on the machine), so its spools
// did nothing when clicked. Such a printer's spool now opens the dialog
// straight in its colour view, and Cancel closes it: there is no unload view
// to go back to.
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
  const start = appSrc.indexOf("function " + name + "(");
  assert.ok(start > 0, name + " must exist in public/app.js");
  return appSrc.slice(start, appSrc.indexOf("\n}", start) + 2);
}

const printer = caps => ({ id: 7, name: "C5", online: true, state: "standby", capabilities: caps,
  heads: [{ loaded: true, hex: "#21CC3D", material: "PLA" }, { loaded: false, hex: null, material: null }] });

// The dialog's world: every element by id, and the helpers the three functions
// call, as stand-ins that only record that they ran.
function world(p) {
  const els = {};
  const el = id => els[id] || (els[id] = { id, style: {}, textContent: "", innerHTML: "", checked: false, disabled: false, onclick: null,
    shown: false, classList: { add() { els[id].shown = true; }, remove() { els[id].shown = false; } }, setAttribute() {} });
  const sandbox = { $: el, FLEET: [p], t: (k, v) => k + (v ? " " + JSON.stringify(v) : ""), headLabel: i => String(i + 1),
    nameForHex: hex => (hex === "#C0392B" ? "Brick red" : null), UNLOAD_LOCK_ICON: "", esc: s => String(s) };
  vm.createContext(sandbox);
  vm.runInContext(`var UNLOAD_DIALOG_MODE="unload", SPOOL_MODAL_PRINTER=null, SPOOL_MODAL_EXT=null, SPOOL_MODAL_CURRENT=null, SPOOL_MODAL_PENDING=null,
    SPOOL_MODAL_TAB="palette", SPOOL_MODAL_DIRTY=false, SPOOL_MODAL_FIXED_PALETTE=null, SPOOL_MODAL_MATERIALS=null, SPOOL_MODAL_MATERIAL_IDX=-1,
    SPOOL_MODAL_MATERIAL_BASE=-1, SPOOL_MODAL_MATERIAL_TEXT=null, SPOOL_MODAL_MATERIAL_DEFAULT=-1, SPOOL_MODAL_COLOR_ONLY=false;
    function renderUnloadPrintWarning(){} function updateUnloadConfirmLabel(){} function renderUnloadMaterial(){} function updateUnloadApplyState(){}
    function updateUnloadCompareSwatches(){} function renderUnloadColorTabs(){} function renderUnloadPaletteGrid(){} function syncCustomFieldsFromPending(){}
    function doUnload(){}`, sandbox);
  for (const fn of ["spoolActionable", "currentMaterialIndex", "materialIsUnset", "defaultMaterialIndex", "materialOptionsHtml", "materialLabel", "colorModeTitleKey", "closeUnload", "unloadCancelClicked", "enterColorMode", "exitColorMode", "openUnload"]) {
    vm.runInContext(extractFn(fn), sandbox);
  }
  const run = code => vm.runInContext(code, sandbox);
  return { els, el, run, sandbox, open: () => run("openUnload(7, 0)"), shown: () => el("unloadmodal").shown, mode: () => run("UNLOAD_DIALOG_MODE") };
}

test("a spool can be clicked when the printer can unload it or relabel it, and not otherwise", () => {
  const w = world(printer({}));
  const can = caps => w.run(`spoolActionable(${JSON.stringify({ capabilities: caps })})`);
  assert.equal(can({ unloadFilament: true, setColor: true }), true, "U1, AD5X");
  assert.equal(can({ unloadFilament: true, setColor: false }), true);
  assert.equal(can({ unloadFilament: false, setColor: true }), true, "FlashForge Creator 5");
  assert.equal(can({ unloadFilament: false, setColor: false }), false);
  assert.equal(can({}), false);
  assert.equal(w.run("spoolActionable({})"), false);
  assert.equal(w.run("spoolActionable(null)"), false);
  // Both card kinds ask that one question, in both designs.
  for (const fn of ["cardLanesHtml", "compactLanesHtml"]) {
    const body = extractFn(fn);
    // Once for each design, and once for the nozzle-row display of a printer that swaps nozzles.
    assert.equal(body.split("spoolActionable(p)").length - 1, 3, fn + " asks it for each design and for the nozzle-row display");
    assert.equal(/capabilities\?\.unloadFilament/.test(body), false, fn + " no longer asks about unloading alone");
  }
});

test("a printer that can only relabel: the dialog opens in its colour view, and Cancel closes it", () => {
  const w = world(printer({ unloadFilament: false, setColor: true }));
  w.open();
  assert.equal(w.shown(), true);
  assert.equal(w.mode(), "color");
  assert.equal(w.el("unloadColorMode").style.display, "", "the colour view is shown");
  assert.equal(w.el("unloadModeBody").style.display, "none", "the unload question is not");
  assert.equal(w.el("unloadYes").style.display, "none", "no Unload button");
  assert.equal(w.el("unloadSaveColorBtn").style.display, "", "the save button is");
  assert.match(w.el("unloadtitle").textContent, /^fleet\.modal\.unload\.color_mode_title/);
  w.run("unloadCancelClicked()");
  assert.equal(w.shown(), false, "Cancel closes the dialog");
  assert.equal(w.el("unloadModeBody").style.display, "none", "and never shows an unload view the printer has none of");
});

test("a printer that can unload: the dialog opens on the unload question as before, and Cancel in the colour view goes back to it", () => {
  const w = world(printer({ unloadFilament: true, setColor: true }));
  w.open();
  assert.deepEqual([w.shown(), w.mode()], [true, "unload"]);
  assert.equal(w.el("unloadModeBody").style.display, "");
  assert.equal(w.el("unloadYes").style.display, "");
  assert.equal(w.el("unloadEditColorBtn").style.display, "", "the colour editor is offered from there");
  w.run("enterColorMode()");
  assert.equal(w.mode(), "color");
  w.run("unloadCancelClicked()");
  assert.deepEqual([w.shown(), w.mode()], [true, "unload"], "back to the unload question, dialog still open");
  w.run("unloadCancelClicked()");
  assert.equal(w.shown(), false);
});

test("one dialog after another: a relabel-only printer does not change how the next printer's dialog behaves", () => {
  const p = printer({ unloadFilament: false, setColor: true });
  const w = world(p);
  w.open(); w.run("unloadCancelClicked()");
  p.capabilities = { unloadFilament: true, setColor: true };
  w.open();
  assert.equal(w.mode(), "unload");
  w.run("enterColorMode(); unloadCancelClicked()");
  assert.deepEqual([w.shown(), w.mode()], [true, "unload"]);
});

test("nothing opens for a printer that can do neither, for an empty toolhead, or for an official spool it cannot relabel", () => {
  const neither = world(printer({ unloadFilament: false, setColor: false }));
  neither.open();
  assert.equal(neither.shown(), false);

  const empty = world(printer({ unloadFilament: false, setColor: true }));
  empty.run("openUnload(7, 1)");
  assert.equal(empty.shown(), false);

  // An official (RFID) spool's colour comes from its tag: the colour editor is
  // not offered for it, so on a relabel-only printer there is nothing to open.
  const p = printer({ unloadFilament: false, setColor: true });
  p.heads[0].official = true;
  const rfid = world(p);
  rfid.open();
  assert.equal(rfid.shown(), false);
});

test("the loaded colour is named from the printer's own colour list where it has one", () => {
  // A printer with a fixed list (AD5X, Creator 5) names its own colours; SnapCon's
  // general list does not know their values, and the dialog said "Custom".
  const own = printer({ unloadFilament: true, setColor: true });
  own.colorPalette = [{ name: "White", hex: "#FFFFFF" }, { name: "Green", hex: "#21cc3d" }];
  const w = world(own);
  w.open();
  assert.equal(w.run("JSON.stringify(SPOOL_MODAL_CURRENT)"), '{"hex":"#21CC3D","name":"Green"}');
  assert.match(w.el("unloadLine1").textContent, /^Green · PLA$/);

  // No list of its own: SnapCon's general list names it, as before.
  const general = printer({ unloadFilament: true, setColor: true });
  general.heads[0].hex = "#c0392b";
  const g = world(general);
  g.open();
  assert.equal(g.run("SPOOL_MODAL_CURRENT").name, "Brick red");

  // In neither list: no name (the dialog then says Custom).
  const none = printer({ unloadFilament: true, setColor: true });
  none.colorPalette = [{ name: "White", hex: "#FFFFFF" }];
  const n = world(none);
  n.open();
  assert.equal(n.run("SPOOL_MODAL_CURRENT").name, null);
});

test("the note about tuned settings and flow calibration is shown only where it is true", () => {
  // The helper under the material list describes the U1's table (not its
  // touchscreen's list; changing it resets flow calibration). A printer whose
  // list is simply what its own screen offers says so and gets no such note.
  const materials = [{ vendor: "", type: "PLA", subType: "" }, { vendor: "", type: "PETG", subType: "" }];
  const c5 = printer({ unloadFilament: false, setColor: true, setMaterial: true, materialsFromScreenList: true });
  c5.filamentMaterials = materials;
  const w = world(c5);
  vm.runInContext(extractFn("renderUnloadMaterial"), w.sandbox);
  w.open();
  assert.equal(w.el("unloadMaterialRow").style.display, "", "the list is shown");
  assert.equal(w.el("unloadMaterialHelper").style.display, "none", "the U1's note is not");
  assert.match(w.el("unloadMaterialSelect").innerHTML, /<option value="0" selected>PLA<\/option><option value="1">PETG<\/option>/);

  const u1 = printer({ unloadFilament: true, setColor: true, setMaterial: true });
  u1.heads[0].vendor = "Generic";
  u1.filamentMaterials = [{ vendor: "Generic", type: "PLA", subType: "" }];
  const u = world(u1);
  vm.runInContext(extractFn("renderUnloadMaterial"), u.sandbox);
  u.open(); u.run("enterColorMode()");
  assert.equal(u.el("unloadMaterialHelper").style.display, "", "shown for a printer it describes");
});
