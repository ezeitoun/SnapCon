// Saving printers: which existing printer a posted row continues (and so whose
// id, token and history it keeps).
//
// Found 2026-12-01: a second row with the same address as a printer was saved
// with that printer's id, so two printers shared one id. A row with no id of its own took the id of the printer at its
// address even though that printer was in the same save under its own row.
// A row now continues an existing printer by address only when nothing else in
// the save already stands for that printer; otherwise it is a new printer with
// a new id. Two printers never share an id.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("node:vm");
const src = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
const at = src.indexOf("function existingPrintersForRows(");
assert.ok(at > 0, "existingPrintersForRows in server.js");
const fnSrc = src.slice(at, src.indexOf("\n}\n", at) + 3);
const match = (rows, printers) => { const ctx = vm.createContext({ String, Set }); vm.runInContext(fnSrc, ctx); return JSON.parse(JSON.stringify(vm.runInContext("existingPrintersForRows", ctx)(rows, printers).map(e => (e ? e.id : null)))); };

const GOLD = { id: "p_gold", name: "U1 Gold", url: "http://192.0.2.10:7125" };
const NAVY = { id: "p_navy", name: "U1 Navy", url: "http://192.0.2.11:7125" };

test("a row with its own id continues that printer, whatever its address now is", () => {
  assert.deepEqual(match([{ id: "p_gold", url: "http://192.0.2.99:7125" }, { id: "p_navy", url: NAVY.url }], [GOLD, NAVY]), ["p_gold", "p_navy"]);
});

test("a second row at a printer's address is a new printer, not a second holder of its id", () => {
  assert.deepEqual(match([{ id: "p_gold", url: GOLD.url }, { url: GOLD.url, name: "U1 Cyan" }], [GOLD, NAVY]), ["p_gold", null]);
  // In either order.
  assert.deepEqual(match([{ url: GOLD.url, name: "U1 Cyan" }, { id: "p_gold", url: GOLD.url }], [GOLD, NAVY]), [null, "p_gold"]);
});

test("a row without an id still continues the printer at its address when nothing else stands for it", () => {
  // The printer's own row lost its id (an older page, a hand-built request): its history is kept.
  assert.deepEqual(match([{ url: GOLD.url }, { id: "p_navy", url: NAVY.url }], [GOLD, NAVY]), ["p_gold", "p_navy"]);
  // Two such rows at one address: the first continues it, the second is new.
  assert.deepEqual(match([{ url: GOLD.url }, { url: GOLD.url }], [GOLD]), ["p_gold", null]);
});

test("the same id posted twice is honoured once", () => {
  assert.deepEqual(match([{ id: "p_gold", url: GOLD.url }, { id: "p_gold", url: GOLD.url }], [GOLD]), ["p_gold", null]);
});

test("a new address is a new printer; an unknown id falls back to the address", () => {
  assert.deepEqual(match([{ url: "http://192.0.2.50:7125" }], [GOLD]), [null]);
  assert.deepEqual(match([{ id: "p_gone", url: NAVY.url }], [GOLD, NAVY]), ["p_navy"]);
});

test("the save uses it for every row", () => {
  assert.match(src, /const existingFor = existingPrintersForRows\(rows, PRINTERS\);/);
  assert.match(src, /rows\.map\(\(p, i\) => buildPrinterRecord\(p, existingFor\[i\]\)\)/);
  assert.doesNotMatch(src, /PRINTERS\.find\(ep => ep\.url === String\(p\.url\)\);\s*\n\s*return buildPrinterRecord/);
});
