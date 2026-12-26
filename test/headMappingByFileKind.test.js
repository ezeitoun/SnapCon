// test/headMappingByFileKind.test.js — a toolhead choice is offered, and sent,
// only for a file the printer will follow it for.
//
// The FlashForge Creator 5 follows a toolhead choice for a .3mf and ignores it
// for a plain .gcode, which prints each colour on the toolhead of the same
// number (its owner: the printer's own screen offers the choice for a .3mf and
// not for a .gcode). SnapCon offered its picker for both, pre-filled by colour,
// so a .gcode could be shown going to one toolhead and print on another.
//
// Extracted from public/app.js and run in a sandbox (the pattern
// test/fleet-eject.test.js documents) — app.js is browser code with no exports.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const appSrc = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
function extractFn(name) {
  const start = appSrc.indexOf("function " + name + "(");
  assert.ok(start > 0, name + " must exist in public/app.js");
  return appSrc.slice(start, appSrc.indexOf("\n}", start) + 2);
}
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(extractFn("headMappingApplies"), sandbox);
const fn = vm.runInContext("headMappingApplies", sandbox);
const applies = (caps, file) => fn(caps === null ? null : { capabilities: caps }, file);

test("a printer that follows a choice for every file is asked for every file", () => {
  for (const file of ["part.gcode", "part.gcode.3mf", "part.3mf", "part.gx", "", null, undefined]) {
    assert.equal(applies({ headMapping: true }, file), true, String(file));
  }
});

test("a printer that follows a choice for a .3mf only: offered for a .3mf, not for a plain .gcode", () => {
  const caps = { headMapping: true, headMappingFor: "3mf" };
  for (const file of ["part.gcode.3mf", "part.3mf", "PART.GCODE.3MF", "a folder/part v2.3mf"]) assert.equal(applies(caps, file), true, file);
  for (const file of ["part.gcode", "part.3mf.gcode", "part.gx", "part", "", null, undefined]) assert.equal(applies(caps, file), false, String(file));
});

test("a printer that follows no choice is never asked", () => {
  for (const caps of [{}, { headMapping: false }, { headMapping: false, headMappingFor: "3mf" }, null]) {
    assert.equal(applies(caps, "part.gcode.3mf"), false);
  }
  assert.equal(fn({}, "part.3mf"), false);
  assert.equal(fn(undefined, "part.3mf"), false);
});

test("every place that offers or sends a choice asks that one question", () => {
  // The card's picker, and the note that stands in for it.
  assert.match(appSrc, /if\(canSend && ALLOW_MAPPING && headMappingApplies\(p, SELECTED\)\)\{/);
  assert.match(appSrc, /else if\(canSend && ALLOW_MAPPING && p\.capabilities\?\.headMapping\)\{\n\s+\/\/[^\n]*\n(?:\s+\/\/[^\n]*\n)*\s+mapHtml=`<div class="cmap"><div class="settings-help">\$\{esc\(t\("fleet\.card\.map_by_number_note"\)\)\}<\/div><\/div>`;/);
  // What a send carries: nothing for a file the choice does not apply to, even
  // if a choice made for another file is still remembered for that printer.
  assert.match(extractFn("pushTo"), /pickerMap\(printer, file\)/);
  assert.match(extractFn("pickerMap"), /if\(ALLOW_MAPPING && headMappingApplies\(FLEET\.find\(f=>f\.id===printerId\), file\)\) neededColorsOrSlot\(\)/);
  // A file already on the printer: no default choice, no picker, nothing sent.
  assert.match(appSrc, /PFILE_MAP=headMappingApplies\(p, file\)\?pfileDefaultMap\(p, meta\.palette\.filter\(s=>s\.used\)\):\{\};/);
  const render = extractFn("renderPfileMap");
  assert.match(render, /if\(!headMappingApplies\(p, PFILE_SELECTED\)\)\{ wrap\.innerHTML=`<div class="settings-help">\$\{esc\(t\("fleet\.card\.map_by_number_note"\)\)\}<\/div>`; return; \}/);
  assert.match(extractFn("doPrintFile"), /map:\(ALLOW_MAPPING&&headMappingApplies\(FLEET\.find\(f=>f\.id===PFILE_PRINTER\), PFILE_SELECTED\)\)\?PFILE_MAP:\{\}/);
  // No other place reads the bare capability to decide on a picker.
  const bare = [...appSrc.matchAll(/capabilities\??\.headMapping\b(?!For)/g)].length;
  assert.equal(bare, 3, "the card's note, unmatchedFilaments (already .3mf only) and renderPfileMap's own first check");
});

test("the note exists in both bundled languages", () => {
  for (const loc of ["en", "es"]) {
    const s = JSON.parse(fs.readFileSync(path.join(ROOT, "locales-default", loc + ".json"), "utf8"));
    assert.ok(s.fleet.card.map_by_number_note && s.fleet.card.map_by_number_note.includes(".gcode") && s.fleet.card.map_by_number_note.includes(".3mf"), loc);
  }
});
