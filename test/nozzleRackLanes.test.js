// test/nozzleRackLanes.test.js — the filament display of a printer that swaps
// nozzles (a Bambu Lab P3C with seven, an H3C with nine): a spool per nozzle in
// two staggered rows, a thin line in the filament's colour from each spool down
// to a small nozzle drawing.
//
// Asked for by the owner (2026-12-10) from Bambu's own filament view: even
// numbers on the upper row, odd on the lower, SnapCon's own spool drawing, the
// material under each spool, only the filament section of the card changed, in
// the Compact and the Full card, for these printers alone. The page decides
// from the capability the connector gives (nozzleRack), never from a brand or
// a model name.
//
// The cards are built by the real builders (test/helpers/cardHarness.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { makeHarness, appSrc } = require("./helpers/cardHarness");

const COLOURS = ["#FFFFFF", "#68724D", "#AE835B", "#E8DBB7", "#F7D959", "#DE4343", "#000000", "#2E7DD1", "#8E44AD"];
const heads = n => COLOURS.slice(0, n).map((hex, i) => ({ loaded: true, hex, material: i === 7 ? "PETG" : "PLA", label: String(i + 1), mappable: false, tray: null }));
const printer = (n, o = {}) => ({
  id: 35, name: "P3C", brand: "Bambu Lab", url: "http://192.0.2.35", online: true, state: "printing",
  filename: "Sample model", progress: 0.2, elapsed: null, heads: heads(n),
  capabilities: { filamentHeads: true, nozzleRack: true }, activeExt: 2, ...o,
});
const refresh = h => { h.ctx.document.documentElement.classList.contains = c => c === "ui-refresh"; return h; };
const VIEWS = [["Compact", { view: "compact" }], ["Full", { view: "regular", layout: "v2" }]];

// The lanes of a built card, in the order they are in the page.
function lanes(html) {
  const start = html.indexOf('<div class="nzr ');
  if (start < 0) return [];
  const parts = html.slice(start).split(/(?=<(?:span|button)[^>]*class="nzr-lane )/).slice(1);
  return parts.map(part => {
    const open = /^<(span|button)[^>]*class="nzr-lane ([^"]*)"[^>]*style="left:([\d.]+)%;--nzr-c:([^"]*)"/.exec(part);
    return {
      tag: open[1], row: /\bnzr-top\b/.test(open[2]) ? "top" : "bottom", active: /\bactive\b/.test(open[2]), empty: /\bempty\b/.test(open[2]),
      left: Number(open[3]), colour: open[4], label: (/<span class="nzr-label">([\s\S]*?)<\/span>/.exec(part) || [])[1],
      spool: /class="spool/.test(part), emptyRing: /stroke-dasharray="5 5"/.test(part), nozzle: /class="nzr-noz"/.test(part), line: /class="nzr-line"/.test(part),
    };
  });
}

for (const [name, opts] of VIEWS) {
  for (const design of ["classic design", "design refresh"]) {
    const harness = () => (design === "design refresh" ? refresh(makeHarness(opts)) : makeHarness(opts));

    test(`${name}, ${design}: seven slots are drawn 2, 4, 6 above and 1, 3, 5, 7 below, evenly spaced`, () => {
      const l = lanes(harness().card(printer(7)));
      assert.equal(l.length, 7);
      assert.deepEqual(l.map(x => x.label), [1, 2, 3, 4, 5, 6, 7].map(j => `<b>${j}</b> PLA`), "in slot order in the page, each with its number and material");
      assert.deepEqual(l.filter(x => x.row === "top").map(x => x.label[3]), ["2", "4", "6"]);
      assert.deepEqual(l.filter(x => x.row === "bottom").map(x => x.label[3]), ["1", "3", "5", "7"]);
      assert.deepEqual(l.map(x => x.left), [12.5, 25, 37.5, 50, 62.5, 75, 87.5]);
      assert.deepEqual(l.map(x => x.colour), COLOURS.slice(0, 7));
      assert.ok(l.every(x => x.spool && x.nozzle && x.line), "every slot has SnapCon's spool, a filament line and a nozzle");
    });

    test(`${name}, ${design}: nine slots are drawn 2, 4, 6, 8 above and 1, 3, 5, 7, 9 below`, () => {
      const l = lanes(harness().card(printer(9)));
      assert.equal(l.length, 9);
      assert.deepEqual(l.filter(x => x.row === "top").map(x => x.label[3]), ["2", "4", "6", "8"]);
      assert.deepEqual(l.filter(x => x.row === "bottom").map(x => x.label[3]), ["1", "3", "5", "7", "9"]);
      assert.deepEqual(l.map(x => x.left), [10, 20, 30, 40, 50, 60, 70, 80, 90]);
      assert.equal(l[7].label, "<b>8</b> PETG", "each slot's own material");
    });

    test(`${name}, ${design}: the slot in use is marked, and only that one`, () => {
      assert.deepEqual(lanes(harness().card(printer(7, { activeExt: 2 }))).map(x => x.active), [false, false, true, false, false, false, false]);
      assert.deepEqual(lanes(harness().card(printer(7, { activeExt: 5 }))).map(x => x.active), [false, false, false, false, false, true, false]);
      assert.equal(lanes(harness().card(printer(7, { activeExt: null }))).some(x => x.active), false);
    });

    test(`${name}, ${design}: an empty slot is an empty ring in its place, never a spool`, () => {
      const hs = heads(7); hs[3] = { loaded: false, label: "4" };
      const l = lanes(harness().card(printer(7, { heads: hs, activeExt: 3 })));
      assert.equal(l.length, 7);
      assert.deepEqual([l[3].empty, l[3].spool, l[3].emptyRing, l[3].active], [true, false, true, false]);
      assert.match(l[3].label, /^<b>4<\/b> fleet\.card\.lane_empty$/);
      assert.equal(l.filter(x => x.spool).length, 6);
    });

    test(`${name}, ${design}: a printer without the capability keeps the lanes it has today`, () => {
      const h = harness();
      const plain = h.card(printer(7, { capabilities: { filamentHeads: true } }));
      assert.equal(/nzr-/.test(plain), false);
      assert.match(plain, name === "Compact" ? /cc-tile/ : /afc-lane-card/);
      assert.match(h.card(printer(7)), /nzr-lane/);
    });
  }
}

test("a slot can be clicked only where the printer can unload or relabel it, as for every other lane", () => {
  for (const [, opts] of VIEWS) {
    const h = refresh(makeHarness(opts));
    assert.ok(lanes(h.card(printer(7))).every(x => x.tag === "span"), "a Bambu printer offers neither: nothing to click");
    const can = h.card(printer(7, { capabilities: { filamentHeads: true, nozzleRack: true, unloadFilament: true } }));
    const l = lanes(can);
    assert.ok(l.every(x => x.tag === "button"));
    assert.match(can, /class="nzr-lane [^"]*spool-click[^"]*"[^>]*data-unload-printer="35" data-unload-ext="0"/);
  }
});

test("the List row has none of it, and the Camera card hides it as it hides the lanes", () => {
  const fs = require("fs"), path = require("path");
  for (const design of [false, true]) {
    const list = design ? refresh(makeHarness({ view: "list" })) : makeHarness({ view: "list" });
    assert.equal(/nzr-/.test(list.listRow(printer(7))), false, "List view shows no filament section");
  }
  // The Camera card has the filament section in its markup, hidden by the style
  // sheet (as .rf-lanes is): the new block is hidden the same way.
  assert.match(fs.readFileSync(path.join(__dirname, "..", "public", "style.css"), "utf8"), /body\.camview \.nzr\{display:none;\}/);
});

test("a tool change redraws only this block, and nothing is redrawn while the slot shown is the one in use", () => {
  for (const [, opts] of VIEWS) {
    const h = refresh(makeHarness(opts));
    const compact = opts.view === "compact";
    const after = h.card(printer(7, { activeExt: 4 }));
    // A card as the page holds it: seven .nzr-lane elements, `shown` the one drawn as in use.
    const page = shown => {
      const root = { outerHTML: "(as built)", contains: () => false,
        querySelectorAll: sel => (/\.nzr-lane\b/.test(sel) ? Array.from({ length: 7 }, (_, i) => ({ classList: { contains: c => c === "active" && i === shown } })) : []) };
      return { root, card: { classList: { contains: c => c === "cc-card" && compact }, querySelector: () => root } };
    };
    const sync = (pg, p) => { h.ctx.document.activeElement = null; h.ctx.__card = pg.card; h.ctx.__p = p; h.run("syncCardActiveLane(__card, __p)"); return pg.root.outerHTML; };
    assert.equal(sync(page(4), printer(7, { activeExt: 4 })), "(as built)", "the slot shown is the one in use: left alone");
    const drawn = sync(page(2), printer(7, { activeExt: 4 }));
    assert.notEqual(drawn, "(as built)");
    assert.ok(after.includes(drawn), "what was drawn is the filament block of a card built for the new slot");
    assert.deepEqual(lanes(drawn).map(x => x.active), [false, false, false, false, true, false, false]);
  }
});

test("its styles are its own: every rule of the block is scoped to its classes", () => {
  const fs = require("fs"), path = require("path");
  const css = fs.readFileSync(path.join(__dirname, "..", "public", "style.css"), "utf8");
  const at = css.indexOf("/* ---- nozzle-row filament display");
  assert.ok(at > 0, "the block is in style.css");
  const block = css.slice(at, css.indexOf("/* ---- end of nozzle-row filament display", at));
  const selectors = [...block.matchAll(/(^|\})\s*([^{}@/]+)\{/g)].map(m => m[2].trim()).filter(Boolean);
  assert.ok(selectors.length >= 8);
  for (const sel of selectors) for (const part of sel.split(",")) assert.match(part, /\.nzr\b|\.nzr-/, "scoped: " + part.trim());
});
