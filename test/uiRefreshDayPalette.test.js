// test/uiRefreshDayPalette.test.js — the design refresh's Day theme after the
// owner's palette of 2026-12-01 (public/refresh.css).
//
// Night's sibling (test/uiRefreshNightPalette.test.js): the same roles on a
// neutral light background, replacing the cream page and the indigo that
// served both the Print button and the Printing state:
//   page #F3F4F6 · cards and top bar #FFFFFF · raised surfaces #F7F8FA ·
//   borders #D5D9DF · text #16181C, #4B5360, #667080 · primary actions
//   #2F5D86 with white text · Printing #0F766E · Complete #1F7A4D · Paused
//   and attention #8A5A00 · Idle and Offline #5B6470 · errors #B42318.
// With Night's clean-ups: a neutral line under the printer's name, a neutral
// outline for the active filament slot, flat progress, no halos. The owner
// saw it as a preview (?day=new) on 2026-11-30 and adopted it; the preview
// switch is gone.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const pub = path.join(__dirname, "..", "public");
const css = fs.readFileSync(path.join(pub, "refresh.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const html = fs.readFileSync(path.join(pub, "index.html"), "utf8");
const DAY = 'html.ui-refresh[data-theme="light"]';
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ sel: m[1].replace(/\s+/g, " ").trim(), body: m[2].replace(/\s+/g, " ").trim() }));
const tokens = Object.assign({}, ...rules.filter(r => r.sel === DAY).map(r => Object.fromEntries(r.body.split(";").map(d => d.trim()).filter(Boolean).map(d => [d.slice(0, d.indexOf(":")).trim(), d.slice(d.indexOf(":") + 1).trim()]))));
const bodyOf = sel => { const r = rules.filter(x => x.sel.split(/,\s*/).includes(sel)); assert.ok(r.length, "a rule for " + sel); return r.map(x => x.body).join(" "); };

test("one colour per role, in Day's tokens", () => {
  const want = { "--chassis": "#F3F4F6", "--panel": "#FFFFFF", "--panel-2": "#F7F8FA", "--line": "#D5D9DF", "--ink": "#16181C", "--ink-dim": "#4B5360", "--ink-faint": "#667080",
    "--brand": "#2F5D86", "--brand-ink": "#FFFFFF", "--accent": "#2F5D86", "--busy": "#0F766E", "--complete": "#1F7A4D", "--ok": "#1F7A4D", "--paused": "#8A5A00", "--signal": "#8A5A00",
    "--idle": "#5B6470", "--bad": "#B42318", "--st-idle": "var(--idle)", "--st-offline": "var(--idle)", "--lane-active": "var(--idle)", "--uz-printing": "#0F766E", "--btn-p-ink": "#FFFFFF" };
  for (const [k, v] of Object.entries(want)) assert.equal(tokens[k], v, k);
  // Printing is not the primary's colour: a state never looks like a button.
  assert.notEqual(tokens["--busy"], tokens["--brand"]);
});

test("neutral, not cream; and nothing of the old Day is left", () => {
  for (const k of ["--chassis", "--panel", "--panel-2", "--line"]) { const c = [1, 3, 5].map(i => parseInt(tokens[k].slice(i, i + 2), 16)); assert.ok(Math.max(...c) - Math.min(...c) <= 12, k + " " + tokens[k]); }
  assert.doesNotMatch(css, /#FFF4D6|#FFFBEF|#263BAA|#3A50C4|#1F319A/i);
});

function lum(h) { const v = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; }
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

test("the primary button's label reads on both ends of its fill", () => {
  for (const k of ["--btn-p-top", "--btn-p-bottom", "--brand"]) assert.ok(ratio("#FFFFFF", tokens[k]) >= 4.5, k + " " + tokens[k]);
});

test("Night's clean-ups, in Day: a neutral line under the name, a neutral active slot, flat progress, no halo", () => {
  for (const cls of ["", ".err-line", ".pause-line", ".complete-line", ".cancelled-line"]) assert.match(bodyOf(`${DAY} .prism-line${cls}`), /height:1px;.*background:var\(--line\); box-shadow:none;/);
  assert.match(bodyOf(`${DAY} body.compact .cc-line`), /height:1px;.*background:var\(--line\);/);
  assert.match(bodyOf(`${DAY} .prog-fill.cyan`), /background:var\(--busy\); box-shadow:none;/);
  assert.match(bodyOf(`${DAY} .prog-fill.cyan::after`), /display:none;/);
  assert.match(bodyOf(`${DAY} .prog-fill.green`), /background:var\(--complete\); box-shadow:none;/);
  assert.match(bodyOf(`${DAY} .status-badge`), /box-shadow:none;/);
  assert.match(bodyOf(`${DAY} .afc-lane-card.rf-lane.active`), /border-color:var\(--lane-active\) !important; box-shadow:none !important;/);
  assert.match(bodyOf(`${DAY} body.compact .cc-tile.rf-chip.active`), /outline-color:var\(--lane-active\);/);
  assert.match(bodyOf(`${DAY} .camtabs button.active`), /background:var\(--tb-active-bg\);/);
  // A white card on a light grey page keeps its edge.
  assert.match(bodyOf(`${DAY} .pcard`), /border-color:var\(--line\);/);
});

test("the preview switch is gone: no class, no address parameter, no stored choice is read", () => {
  assert.doesNotMatch(css + html, /day-new|snapcon-day-preview/);
});
