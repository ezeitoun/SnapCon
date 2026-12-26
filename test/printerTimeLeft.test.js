// test/printerTimeLeft.test.js — the time left on a printing printer's card.
//
// SnapCon works the time left out from the time elapsed and the progress. A
// Bambu Lab printer reports no elapsed time, so its cards showed "—" for the
// time left through a whole print, although the printer reports the time left
// itself: its row carries `remaining`, in seconds (connectors/bambu-lab.js
// turns the printer's minutes into seconds, and drops the figure when the unit
// looks wrong), and the page never read it.
//
// Where a row carries the printer's own figure, that is what is shown. Every
// other printer keeps the worked-out value, exactly as before.
//
// Built by the real functions (test/helpers/cardHarness.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { makeHarness, appSrc, NOW } = require("./helpers/cardHarness");

const caps = { camera: true, filamentHeads: true, webUi: true };
const heads = [{ loaded: true, hex: "#F2C200", material: "PLA" }, { loaded: true, hex: "#101010", material: "PLA" }];
const base = { id: 7, name: "Printer", brand: "Bambu Lab", url: "http://192.0.2.7", online: true, heads, capabilities: caps, activeExt: 0, state: "printing", filename: "Part.gcode.3mf", progress: 0.4 };
// A Bambu Lab row while it prints: no elapsed time, the printer's own time left (90 minutes).
const BAMBU = { ...base, elapsed: null, remaining: 5400 };
// Any other printer: elapsed 1 h at 40 %, so 1 h 30 min is worked out; no figure of its own.
const OTHER = { ...base, brand: "Snapmaker", elapsed: 3600 };

// The compact card writes its two figures into one translated line; its real
// English text, so the figure can be read where it stands.
const COMPACT_LINES = Object.fromEntries(Object.entries(require("../locales-default/en.json").fleet.compact).map(([k, v]) => ["fleet.compact." + k, v]));
const VIEWS = [
  ["Full, the new card", { view: "regular", layout: "v2" }, h => p => h.card(p)],
  ["Full, the classic card", { view: "regular", layout: "classic" }, h => p => h.card(p)],
  ["Compact", { view: "compact", strings: COMPACT_LINES }, h => p => h.card(p)],
  ["Camera", { view: "camera" }, h => p => h.card(p)],
  ["List", { view: "list" }, h => p => h.listRow(p)],
];
// What a view shows as the time left: the text of its live "remaining" place,
// or, in a view without one, whether the duration appears at all.
const shown = (html, text) => {
  const m = /data-live="remaining">([^<]*)</.exec(html);
  return m ? m[1] : (html.includes(text) ? text : "(not shown)");
};

for (const [name, opts, build] of VIEWS) {
  test(name + ": a printer that reports its own time left shows it, with no elapsed time to work it out from", () => {
    const h = makeHarness(opts), draw = build(h);
    assert.equal(shown(draw(BAMBU), "1h 30m"), "1h 30m");
  });
  test(name + ": a printer without a figure of its own shows the worked-out time left, as before", () => {
    const h = makeHarness(opts), draw = build(h);
    assert.equal(shown(draw(OTHER), "1h 30m"), "1h 30m", "3600 s elapsed at 40 %");
    // And nothing to work it out from, nothing reported: no time left is claimed.
    assert.equal(shown(draw({ ...base, elapsed: null }), "1h 30m") === "1h 30m", false);
  });
}

test("the printer's own figure is the one shown where both are there, and a figure it does not give is not made up", () => {
  const h = makeHarness({ view: "compact", strings: COMPACT_LINES });
  // Both: the printer says 10 minutes, the elapsed time would say 1 h 30 min.
  assert.equal(shown(h.card({ ...OTHER, remaining: 600 }), "10m 00s"), "10m 00s");
  // null, a negative number, text, not a number: not the printer's figure.
  for (const bad of [null, undefined, -1, "5400", NaN, Infinity]) {
    assert.equal(shown(h.card({ ...OTHER, remaining: bad }), "1h 30m"), "1h 30m", "falls back to the worked-out value for " + String(bad));
  }
  // Zero is a figure: the print is at its end.
  assert.equal(shown(h.card({ ...OTHER, remaining: 0 }), "0s"), "0s");
});

test("the new card's estimated finish time is worked out from the same figure", () => {
  const h = makeHarness({ view: "regular", layout: "v2" });
  h.ctx.__bambu = BAMBU; h.ctx.__other = OTHER; h.ctx.__now = NOW;
  const end = name => h.run(`cardV2EndText(${name}, __now)`);
  assert.notEqual(end("__bambu"), "—", "a finish time, not a dash");
  assert.equal(end("__bambu"), end("__other"), "90 minutes from now either way");
  h.ctx.__paused = { ...BAMBU, state: "paused" };
  assert.equal(end("__paused"), "—", "none while paused, as before");
});

test("every place that shows a card's time left goes through the one reading of it", () => {
  // The dialogs that repeat a card's figures (E-Stop, Heat) included: a place
  // that still worked it out from the elapsed time alone would show a dash for
  // a printer that reports its own.
  assert.equal(/fmtRemaining\(p\.elapsed,\s*p\.progress\)|fmtRemaining\(p&&p\.elapsed,\s*p&&p\.progress\)|remainingSeconds\(p\.elapsed,\s*p\.progress\)/.test(appSrc), false);
  assert.match(appSrc, /^function rowRemainingSeconds\(p\)\{/m);
});
