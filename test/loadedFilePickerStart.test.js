// test/loadedFilePickerStart.test.js — the card's toolhead picker starts from
// the choice kept with the printer's Loaded file, when the file selected in
// SnapCon is that file.
//
// Since a4e8184 the card's Print of a Loaded file sends what the picker shows
// when the selected file is that file. But the picker always started from
// SnapCon's own suggestion (the nearest colours), and the page was never told
// the choice kept with the file: upload with a choice, select another file,
// select the first again, and Print sent the suggestion, not what had been
// chosen. The fleet row now carries the kept choice and the picker starts from
// it; what the operator changes afterwards stays.
//
// The cards are built by the real builders (test/helpers/cardHarness.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { makeHarness } = require("./helpers/cardHarness");

const FILE = "Hognose.gcode.3mf";
const HEADS = [
  { loaded: true, hex: "#FFFFFF", material: "PLA" }, { loaded: true, hex: "#FF0000", material: "PLA" },
  { loaded: true, hex: "#00FF00", material: "PLA" }, { loaded: true, hex: "#0000FF", material: "PLA" },
];
// The file's colours: white, red, green. SnapCon's suggestion is the same-coloured toolheads 0, 1, 2.
const MAP = { palette: [{ i: 0, hex: "#FFFFFF", type: "PLA", used: true }, { i: 1, hex: "#FF0000", type: "PLA", used: true }, { i: 2, hex: "#00FF00", type: "PLA", used: true }], physicalHeads: 4 };
const SUGGESTION = { 0: 0, 1: 1, 2: 2 };
const printer = (queuedFile, o = {}) => ({
  id: 34, name: "C5 Mint", brand: "FlashForge", url: "http://192.0.2.34", online: true, state: "standby",
  filename: "", progress: 0, elapsed: null, heads: HEADS.map(h => ({ ...h })), capabilities: { filamentHeads: true, headMapping: true },
  ...(queuedFile ? { queuedFile } : {}), ...o,
});
const loaded = (map, o = {}) => ({ name: FILE, status: "ready", ts: 1000, ...(map ? { map } : {}), ...o });
function page({ selected = "Snakes/" + FILE, plate = 1 } = {}) {
  const h = makeHarness({ view: "regular" });
  h.ctx.__map = MAP;
  h.run(`ALLOW_MAPPING=true; SELECTED=${JSON.stringify(selected)}; MAP=__map; MAPSEL={}; var SEND_PLATE=${plate}, SUGGEST_MATCHING=true, FLEET=[];`);
  return h;
}
// What the picker of a built card shows, { colour: toolhead }, and what it would send.
const shown = html => {
  const out = {};
  for (const m of html.matchAll(/<button class="hs-sq([^"]*)"[^>]*data-pi="(\d+)" data-hi="(\d+)"/g)) if (/\bselected\b/.test(m[1])) out[m[2]] = Number(m[3]);
  return out;
};
const sent = (h, p) => { h.ctx.__p = p; return JSON.parse(JSON.stringify(h.run("pickerMap(__p.id, __p.queuedFile ? __p.queuedFile.name : SELECTED)"))); };
const draw = (h, p) => { h.ctx.__p = p; h.run("FLEET=[__p]"); return shown(h.card(p)); };

test("the picker starts from the choice kept with the Loaded file, and that is what Print sends", () => {
  const h = page(), p = printer(loaded({ 0: 0, 1: 3, 2: 2 }));
  assert.deepEqual(draw(h, p), { 0: 0, 1: 3, 2: 2 }, "not the suggestion 0, 1, 2");
  assert.deepEqual(sent(h, p), { 0: 0, 1: 3, 2: 2 });
});

test("with no kept choice, another file selected, or a file that is not ready, it starts from the suggestion as before", () => {
  assert.deepEqual(draw(page(), printer(loaded(null))), SUGGESTION, "nothing was chosen with the file");
  assert.deepEqual(draw(page(), printer(null)), SUGGESTION, "no Loaded file");
  assert.deepEqual(draw(page({ selected: "Other.gcode.3mf" }), printer(loaded({ 0: 3, 1: 3, 2: 3 }))), SUGGESTION, "the picker is about another file");
  assert.deepEqual(draw(page(), printer(loaded({ 0: 3, 1: 3, 2: 3 }, { status: "error" }))), SUGGESTION, "the Loaded file is not ready");
});

test("what the operator changes in the picker afterwards stays, through redraws", () => {
  const h = page(), p = printer(loaded({ 0: 0, 1: 3, 2: 2 }));
  draw(h, p);
  h.run('MAPSEL["34:1"]="1"');                       // a click on toolhead 2 for the second colour
  assert.deepEqual(draw(h, p), { 0: 0, 1: 1, 2: 2 });
  assert.deepEqual(draw(h, p), { 0: 0, 1: 1, 2: 2 });
  assert.deepEqual(sent(h, p), { 0: 0, 1: 1, 2: 2 });
});

test("a file sent again with another choice: the picker starts again, from the new one", () => {
  const h = page();
  draw(h, printer(loaded({ 0: 0, 1: 3, 2: 2 })));
  h.run('MAPSEL["34:1"]="1"');
  assert.deepEqual(draw(h, printer(loaded({ 0: 2, 1: 0, 2: 1 }, { ts: 2000 }))), { 0: 2, 1: 0, 2: 1 });
});

test("selecting the file again starts from the kept choice again, not from the suggestion", () => {
  const h = page(), p = printer(loaded({ 0: 0, 1: 3, 2: 2 }));
  draw(h, p);
  h.run("MAPSEL={}");                                 // what selecting a file does
  assert.deepEqual(draw(h, p), { 0: 0, 1: 3, 2: 2 });
});

test("a kept toolhead that is empty now is not shown as chosen: that colour starts from the suggestion", () => {
  const h = page(), p = printer(loaded({ 0: 0, 1: 3, 2: 2 }));
  p.heads[3] = { loaded: false, hex: null, material: null };
  assert.deepEqual(draw(h, p), { 0: 0, 1: 1, 2: 2 });
});

test("a choice kept for another plate of the project is not this plate's", () => {
  assert.deepEqual(draw(page({ plate: 1 }), printer(loaded({ 0: 3, 1: 3, 2: 3 }, { plate: 2 }))), SUGGESTION);
  assert.deepEqual(draw(page({ plate: 2 }), printer(loaded({ 0: 0, 1: 3, 2: 2 }, { plate: 2 }))), { 0: 0, 1: 3, 2: 2 });
});

test("when the selected file's colours arrive, the picker starts afresh", () => {
  // Between the click on a file and its colours arriving, a redraw still has
  // the previous file's colours: anything the picker took up then, and the
  // note of which sending it started from, belongs to those. selectFile clears
  // it again once the new colours are in (as loadMap does for another plate).
  const { appSrc } = require("./helpers/cardHarness");
  const at = appSrc.indexOf("async function selectFile(");
  const fn = appSrc.slice(at, appSrc.indexOf("\n}", at));
  assert.match(fn, /MAP=m; MAPSEL=\{\}; if\(m\.plate\) SEND_PLATE=m\.plate;/);
});

test("the fleet row gives the page the choice kept with a Loaded file", () => {
  const serverSrc = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  const at = serverSrc.indexOf("if (qf) row.queuedFile = {");
  assert.ok(at > 0);
  const line = serverSrc.slice(at, serverSrc.indexOf("};", at));
  assert.match(line, /\.\.\.\(qf\.map \? \{ map: qf\.map \} : \{\}\)/);
  assert.match(line, /\.\.\.\(qf\.plate != null \? \{ plate: qf\.plate \} : \{\}\)/, "and the plate it was sent for, as before");
});
