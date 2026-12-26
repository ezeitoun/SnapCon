// test/pickerPullDown.test.js — the toolhead picker for a printer that offers
// more choices than four squares hold.
//
// The picker drew one square for each toolhead and cut the list to four. A
// Bambu Lab P3C has seven lanes (an H3C nine), and a Bambu with two AMS units
// eight trays. The owner (2026-12-13): seven or nine squares would make the
// card too big, "maybe we should have a Pull Down With the head/color?".
//
// Up to four choices are the squares, exactly as before. More than four are
// one pull-down for each colour of the file, listing every lane with its
// number, material and colour. Decided by the number offered, never by a
// brand or a model. Same state (MAPSEL), same places (the Full card, the
// print options dialog elsewhere).
//
// Built by the real functions (test/helpers/cardHarness.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { makeHarness, appSrc } = require("./helpers/cardHarness");

const LANES = ["#FFFFFF", "#68724D", "#AE835B", "#4D3324", "#F7D959", "#DE4343", "#000000", "#2E7DD1", "#8E44AD"];
const lanes = (n, o = {}) => LANES.slice(0, n).map((hex, i) => ({ loaded: true, hex, material: "PLA", label: String(i + 1), mappable: true, tray: null, lane: { unit: 33, slot: i }, ...(o[i] || {}) }));
// A file with three colours: black, red, white. Nearest lanes: 7, 6, 1.
const MAP3 = { palette: [{ i: 0, hex: "#000000", type: "PLA", used: true }, { i: 1, hex: "#DE4343", type: "PLA", used: true }, { i: 2, hex: "#FFFFFF", type: "PLA", used: true }], physicalHeads: 4 };
const printer = (heads, o = {}) => ({ id: 36, name: "P3C", brand: "Bambu Lab", url: "http://192.0.2.36", online: true, state: "standby",
  filename: "", progress: 0, elapsed: null, heads, capabilities: { filamentHeads: true, headMapping: true, nozzleRack: true }, ...o });
function page({ view = "regular", map = MAP3 } = {}) {
  const h = makeHarness({ view });
  h.ctx.__map = map;
  h.run(`ALLOW_MAPPING=true; SELECTED="Cow.gcode.3mf"; MAP=__map; MAPSEL={}; var SEND_PLATE=1, SUGGEST_MATCHING=true, FLEET=[];`);
  h.picker = p => { h.ctx.__p = p; h.run("FLEET=[__p]"); return h.run("toolheadPickerHtml(__p, true)"); };
  h.sent = p => JSON.parse(JSON.stringify(h.run("pickerMap(__p.id, SELECTED)")));
  return h;
}
// The pull-downs of a picker: for each colour, its options and the one chosen.
const selects = html => [...html.matchAll(/<select class="field hp-select" data-card="(\d+)" data-pi="(\d+)"[^>]*>([\s\S]*?)<\/select>/g)].map(m => ({
  card: m[1], pi: Number(m[2]),
  options: [...m[3].matchAll(/<option value="([^"]*)"([^>]*)>([^<]*)<\/option>/g)].map(o => ({ value: o[1], text: o[3], selected: /\bselected\b/.test(o[2]), disabled: /\bdisabled\b/.test(o[2]), hex: (/data-hex="([^"]*)"/.exec(o[2]) || [])[1], ok: (/data-ok="([^"]*)"/.exec(o[2]) || [])[1] })),
}));
const chosen = html => Object.fromEntries(selects(html).map(s => [s.pi, (s.options.find(o => o.selected) || {}).value]));

test("up to four choices: the squares, as before, and no pull-down", () => {
  const h = page();
  const html = h.picker(printer(lanes(4)));
  assert.equal(/<select/.test(html), false);
  assert.equal((html.match(/class="hs-sq/g) || []).length, 12, "four squares for each of the three colours");
});

test("more than four: one pull-down for each colour, with every lane in it and no squares", () => {
  for (const n of [5, 7, 9]) {
    const html = page().picker(printer(lanes(n)));
    const s = selects(html);
    assert.equal(s.length, 3, n + " lanes: a pull-down for each colour of the file");
    assert.equal(/class="hs-sq/.test(html), false, "no squares");
    for (const one of s) assert.deepEqual(one.options.filter(o => o.value !== "").map(o => o.value), Array.from({ length: n }, (_, i) => String(i)), "every lane, none cut off");
  }
});

test("each lane is listed with its number, material and colour, and starts on SnapCon's suggestion", () => {
  const h = page(), p = printer(lanes(7));
  const html = h.picker(p), s = selects(html);
  // The colour is named by the nearest of SnapCon's own thirty colour names: a
  // list cannot show colours on every browser and phone, and a value such as
  // #AE835B tells nobody which spool it is.
  assert.deepEqual(s[0].options.map(o => o.text), ["1 · PLA · White", "2 · PLA · Olive", "3 · PLA · Copper", "4 · PLA · Maroon", "5 · PLA · Yellow", "6 · PLA · Red", "7 · PLA · Black"]);
  // Where the browser draws a list's colours, each lane is in its own.
  assert.match(html, /<option value="2" style="background:#AE835B;color:#[0-9a-f]{3,6}" data-hex="#AE835B" data-ok="1">3 · PLA · Copper<\/option>/);
  assert.deepEqual(chosen(html), { 0: "6", 1: "5", 2: "0" }, "black, red, white: lanes 7, 6, 1");
  assert.deepEqual(h.sent(p), { 0: 6, 1: 5, 2: 0 }, "and that is what is sent");
  // The colour of the lane chosen is shown beside the pull-down.
  assert.deepEqual([...html.matchAll(/<span class="hp-dot" style="background:([^"]*)"/g)].map(m => m[1]), ["#000000", "#DE4343", "#FFFFFF"]);
  // Named for a screen reader: which colour of the file it is for.
  assert.match(html, /<select class="field hp-select" data-card="36" data-pi="0" aria-label="fleet\.card\.printer_toolheads_header: T1">/);
});

test("an empty lane is listed, says so, and cannot be chosen", () => {
  const html = page().picker(printer(lanes(7, { 6: { loaded: false, hex: null, material: null } })));
  const last = selects(html)[0].options.at(-1);
  assert.deepEqual([last.text, last.disabled], ["7 · fleet.card.lane_empty", true]);
  assert.notEqual(chosen(html)[0], "6", "and the suggestion does not land on it");
});

test("a lane of another material is listed and marked: chosen, the row shows the cross the squares show", () => {
  const h = page(), p = printer(lanes(7, { 6: { material: "PETG" } }));
  let html = h.picker(p);
  const of = value => selects(html)[0].options.find(o => o.value === value);
  assert.equal(of("6").ok, "0", "PETG for a PLA colour");
  assert.equal(of("0").ok, "1");
  h.run('MAPSEL["36:0"]="6"');
  html = h.picker(p);
  assert.match(html.split('<div class="cmaprow">')[1], /<span class="arrow">❌<\/span>/);
});

test("a pick in a pull-down is the choice: kept, sent, and the row follows without being drawn again", () => {
  const h = page(), p = printer(lanes(7));
  h.picker(p);
  const dot = { style: {} }, arrow = { textContent: "➜" };
  h.ctx.__sel = { dataset: { card: "36", pi: "1" }, value: "2", selectedOptions: [{ dataset: { hex: "#AE835B", ok: "0" } }],
    closest: () => ({ querySelector: q => (q === ".hp-dot" ? dot : arrow) }) };
  h.run("headSelectChanged(__sel)");
  assert.deepEqual(h.sent(p), { 0: 6, 1: 2, 2: 0 });
  assert.equal(dot.style.background, "#AE835B");
  assert.equal(arrow.textContent, "❌");
  assert.deepEqual(chosen(h.picker(p)), { 0: "6", 1: "2", 2: "0" }, "drawn again later, it shows the pick");
});

test("a colour with nothing suggested starts on no lane, and none is sent for it", () => {
  // Every lane is PETG and the file is PLA: nothing is pre-filled (as with squares).
  const h = page(), p = printer(lanes(7, Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map(i => [i, { material: "PETG" }]))));
  const html = h.picker(p), first = selects(html)[0];
  assert.deepEqual([first.options[0].value, first.options[0].text, first.options[0].selected, first.options[0].disabled], ["", "—", true, true]);
  assert.deepEqual(h.sent(p), {});
});

test("more colours than loaded lanes: the colour left over starts on no lane, not on an empty one", () => {
  // With squares, a colour left over is put on the toolhead of its own number,
  // empty or not. In a pull-down that would read as a choice of an empty lane.
  const seven = { palette: LANES.slice(0, 7).map((hex, i) => ({ i, hex, type: "PLA", used: true })), physicalHeads: 4 };
  const h = page({ map: seven }), p = printer(lanes(7, { 4: { loaded: false, hex: null, material: null } }));
  const html = h.picker(p);
  assert.equal(chosen(html)[4], "", "the yellow has no lane: its own is empty");
  assert.equal(Object.values(chosen(html)).filter(v => v !== "").length, 6);
  assert.equal(4 in h.sent(p), false, "and none is sent for it");
});

test("the choice kept with a Loaded file is where the pull-downs start", () => {
  const h = page(), p = printer(lanes(7), { queuedFile: { name: "Cow.gcode.3mf", status: "ready", ts: 5, map: { 0: 3, 1: 4, 2: 1 } } });
  assert.deepEqual(chosen(h.picker(p)), { 0: "3", 1: "4", 2: "1" });
});

test("a Bambu with two AMS units: eight trays under their own names, where the squares showed four", () => {
  const trays = ["A1", "A2", "A3", "A4", "B1", "B2", "B3", "B4"].map((label, i) => ({ loaded: true, hex: LANES[i], material: "PLA", label, mappable: true, tray: i }));
  const html = page().picker(printer([...trays, { loaded: true, hex: "#123456", material: "PLA", label: "Ext", mappable: false, tray: null }], { name: "X1C" }));
  const s = selects(html);
  assert.deepEqual(s[0].options.map(o => o.text.split(" · ")[0]), ["A1", "A2", "A3", "A4", "B1", "B2", "B3", "B4"], "the external spool is not offered, as before");
  assert.deepEqual(s[0].options.map(o => o.value), ["0", "1", "2", "3", "4", "5", "6", "7"]);
});

test("in the print options dialog the same pull-downs are shown, and Print opens it for them", () => {
  const h = page({ view: "compact" });
  h.ctx.$ = () => ({ innerHTML: "", style: {}, classList: { add() {}, remove() {}, contains: () => false }, addEventListener() {} });
  const p = printer(lanes(7), { forceDefaults: true });
  h.ctx.__p = p; h.run("FLEET=[__p]; var QP_PRINTER=null, QP_MODE=null, QP_QUEUED_NAME=null, QP_LOADED=true, QP_PREFS={}, QP_EXT_SELECTED=new Set(), QP_ASK_OPTIONS=false;");
  assert.equal(h.run("printNeedsDialog(__p, 'push')"), true);
  assert.equal(selects(h.run("dialogPickerHtml(__p, 'push')")).length, 3);
  assert.match(appSrc, /\$\("qpPicker"\)\.addEventListener\("change"/, "the dialog takes a pull-down's change");
});

test("a colour is named by the nearest of SnapCon's own colour names, exactly where it is one of them", () => {
  const h = makeHarness();
  const name = hex => { h.ctx.__x = hex; return h.run("nearestColorName(__x)"); };
  assert.deepEqual(["#FFFFFF", "#ffffff", "#F5D629", "#000000", "#DE4343", "#2E7DD1"].map(name), ["White", "White", "Yellow", "Black", "Red", "Blue"]);
  assert.equal(name(""), "");
  assert.equal(name(null), "");
  assert.equal(name("not a colour"), "");
});

// ---- the suggestion, for many lanes ----
// It tried every pairing: fine for four toolheads (24), 5,040 for seven lanes,
// 362,880 for nine, and beyond counting for sixteen trays. Past a bound it now
// finds the same best total another way.
test("the suggestion for four toolheads is what it always was", () => {
  const h = makeHarness();
  h.run("var SUGGEST_MATCHING=true;");
  h.ctx.__need = [{ i: 0, hex: "#FF0000" }, { i: 1, hex: "#00FF00" }, { i: 2, hex: "#0000FF" }];
  h.ctx.__heads = [{ loaded: true, hex: "#0000F0" }, { loaded: true, hex: "#F00000" }, { loaded: false }, { loaded: true, hex: "#00F000" }];
  assert.deepEqual(JSON.parse(JSON.stringify(h.run("defaultMapping(__need, __heads)"))), { 0: 1, 1: 3, 2: 0 });
});

test("with many lanes the suggestion is still the best pairing, and it is found quickly", () => {
  const h = makeHarness();
  h.run("var SUGGEST_MATCHING=true;");
  const dist = (a, b) => { h.ctx.__a = a; h.ctx.__b = b; return h.run("colorDist(__a, __b)"); };
  const total = (need, heads, map) => need.reduce((s, n) => s + dist(n.hex, heads[map[n.i]].hex), 0);
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const hex = () => "#" + [0, 0, 0].map(() => Math.floor(rnd() * 256).toString(16).padStart(2, "0")).join("").toUpperCase();
  // Seven colours on nine lanes is past the bound (181,440 pairings). The result
  // must cost no more than the best pairing, found here by a pruned search.
  for (let round = 0; round < 6; round++) {
    const need = Array.from({ length: 7 }, (_, i) => ({ i, hex: hex() })), heads = Array.from({ length: 9 }, () => ({ loaded: true, hex: hex() }));
    h.ctx.__need = need; h.ctx.__heads = heads;
    const map = JSON.parse(JSON.stringify(h.run("defaultMapping(__need, __heads)")));
    assert.equal(new Set(Object.values(map)).size, 7, "seven different lanes");
    const d = need.map(n => heads.map(hd => dist(n.hex, hd.hex)));
    let best = Infinity;
    const walk = (i, used, sum) => { if (sum >= best) return; if (i === 7) { best = sum; return; } for (let j = 0; j < 9; j++) if (!(used & (1 << j))) walk(i + 1, used | (1 << j), sum + d[i][j]); };
    walk(0, 0, 0);
    assert.ok(Math.abs(total(need, heads, map) - best) < 1e-6, "round " + round + ": the best total");
  }
  // Nine colours on nine lanes, and eight colours on sixteen trays: at once.
  for (const [n, m] of [[9, 9], [8, 16], [16, 16], [9, 4]]) {
    h.ctx.__need = Array.from({ length: n }, (_, i) => ({ i, hex: hex() })); h.ctx.__heads = Array.from({ length: m }, () => ({ loaded: true, hex: hex() }));
    const t0 = Date.now();
    const map = JSON.parse(JSON.stringify(h.run("defaultMapping(__need, __heads)")));
    assert.ok(Date.now() - t0 < 1500, `${n} colours on ${m} lanes took ${Date.now() - t0} ms`);
    assert.equal(Object.keys(map).length, n, "every colour has an answer");
    if (n <= m) assert.equal(new Set(Object.values(map)).size, n, "all different");
  }
});

// ---- the list of a printer's own files ("Print from printer") ----
// That dialog has a picker of its own, older than the card's: four squares for
// the printer's first four toolheads, named T1 to T4. On a P3C the lanes 5 to
// 7 could not be chosen there, and a suggestion that fell on one of them was
// sent without showing. It now offers what the card offers, by the same rule:
// more than four that can be printed from, a pull-down; up to four, its
// squares exactly as they were.
function pfile(p, { meta = MAP3, map = null } = {}) {
  const h = makeHarness({ view: "regular" });
  const els = {};
  h.ctx.$ = id => els[id] || (els[id] = { id, innerHTML: "", textContent: "", style: {}, dataset: {}, querySelectorAll: () => [], querySelector: () => null, addEventListener() {} });
  h.ctx.__p = p; h.ctx.__meta = meta; h.ctx.__map = map;
  h.run(`ALLOW_MAPPING=true; MAPSEL={}; var SUGGEST_MATCHING=true, FLEET=[__p], PFILE_PRINTER=__p.id, PFILE_SELECTED="Cow.gcode.3mf", PFILE_META=__meta, PFILE_MAP={};`);
  h.run("PFILE_MAP = __map || pfileDefaultMap(__p, PFILE_META.palette.filter(s => s.used))");
  h.run("renderPfileMap()");
  h.html = () => h.ctx.$("pfilemap").innerHTML;
  h.map = () => JSON.parse(JSON.stringify(h.run("PFILE_MAP")));
  return h;
}

test("the printer's own files: seven lanes are a pull-down for each colour, every lane in it, starting on the same suggestion as the card", () => {
  const h = pfile(printer(lanes(7)));
  const s = selects(h.html());
  assert.equal(s.length, 3, "a pull-down for each colour of the file");
  assert.equal(/class="hs-sq/.test(h.html()), false, "no squares");
  assert.deepEqual(s[0].options.map(o => o.text), ["1 · PLA · White", "2 · PLA · Olive", "3 · PLA · Copper", "4 · PLA · Maroon", "5 · PLA · Yellow", "6 · PLA · Red", "7 · PLA · Black"]);
  assert.deepEqual(chosen(h.html()), { 0: "6", 1: "5", 2: "0" }, "black, red, white: lanes 7, 6, 1");
  assert.deepEqual(h.map(), { 0: 6, 1: 5, 2: 0 }, "and that is what is sent");
});

test("the printer's own files: a pick sets that lane for that colour, and leaves the card's own choice alone", () => {
  const h = pfile(printer(lanes(7)));
  const row = { dot: { style: {} }, arrow: { textContent: "" } };
  h.ctx.__sel = { dataset: { card: "36", pi: "1" }, value: "3", selectedOptions: [{ dataset: { hex: "#4D3324", ok: "1" } }],
    closest: () => ({ querySelector: q => (q === ".hp-dot" ? row.dot : row.arrow) }) };
  h.run("pfileSelectChanged(__sel)");
  assert.deepEqual(h.map(), { 0: 6, 1: 3, 2: 0 });
  assert.deepEqual([row.dot.style.background, row.arrow.textContent], ["#4D3324", "➜"], "the row is updated where it stands");
  assert.deepEqual(JSON.parse(JSON.stringify(h.run("MAPSEL"))), {}, "the card's picker has its own state");
});

test("the printer's own files: an empty lane is listed and cannot be chosen, and no colour starts on one", () => {
  // Lane 7 (black) is empty: black is left to be chosen, not sent to an empty lane.
  const h = pfile(printer(lanes(7, { 6: { loaded: false, hex: null, material: null } })));
  const s = selects(h.html());
  assert.deepEqual(s[0].options.filter(o => o.disabled && o.value !== "").map(o => o.text), ["7 · fleet.card.lane_empty"]);
  assert.equal(h.map()[0] === 6, false, "black is not started on the empty lane");
  assert.equal(Object.values(h.map()).includes(6), false);
});

test("the printer's own files: up to four toolheads keep the four squares, named T1 to T4 as before", () => {
  const u1 = { id: 4, name: "U1 A", brand: "Snapmaker", url: "http://192.0.2.4", online: true, state: "standby", capabilities: { filamentHeads: true, headMapping: true },
    heads: ["#000000", "#DE4343", "#FFFFFF", "#2E7DD1"].map(hex => ({ loaded: true, hex, material: "PLA" })) };
  const h = pfile(u1);
  assert.equal(/<select/.test(h.html()), false, "no pull-down");
  assert.equal((h.html().match(/class="hs-sq/g) || []).length, 12, "four squares for each of the three colours");
  assert.deepEqual([...h.html().matchAll(/<span class="hs-lbl">([^<]*)<\/span>/g)].map(m => m[1]).slice(0, 4), ["T1", "T2", "T3", "T4"]);
  assert.deepEqual([...h.html().matchAll(/data-pfi="(\d)" data-phi="(\d)"/g)].length, 12, "each square still says which colour and which toolhead it is");
  assert.deepEqual(h.map(), { 0: 0, 1: 1, 2: 2 });
});

test("the printer's own files: a Bambu Lab with one AMS and its external holder keeps the four squares for its four trays", () => {
  // Five entries on the row, four that can be printed from: not more than four choices.
  const ams = ["#000000", "#DE4343", "#FFFFFF", "#2E7DD1"].map((hex, i) => ({ loaded: true, hex, material: "PLA", label: "A" + (i + 1), mappable: true, tray: i }));
  const p2s = printer([...ams, { loaded: true, hex: "#8E44AD", material: "PLA", label: "Ext", mappable: false }], { capabilities: { filamentHeads: true, headMapping: true } });
  const h = pfile(p2s);
  assert.equal(/<select/.test(h.html()), false);
  assert.equal((h.html().match(/class="hs-sq/g) || []).length, 12);
});
