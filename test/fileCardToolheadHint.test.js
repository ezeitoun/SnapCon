// test/fileCardToolheadHint.test.js — the file card's "More than the U1's 4
// toolheads" note is about the U1, and is shown only where that can be true.
//
// It was shown for every file that uses more than four colours. A seven-colour
// project sliced for a Bambu Lab P3C, a printer with seven nozzles, carried it.
// It is now left out for a file that says it was sliced for another printer;
// a U1 file, and a file that names no printer SnapCon knows, keep it as before.
//
// Extracted from public/app.js and run in a sandbox (the pattern
// test/fleet-eject.test.js documents) — app.js is browser code with no exports.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("node:vm");
const PI = require("../public/printer-identity.js");

const appSrc = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
function extractFn(name) {
  const start = appSrc.indexOf("function " + name + "(");
  assert.ok(start > 0, name + " must exist in public/app.js");
  return appSrc.slice(start, appSrc.indexOf("\n}", start) + 2);
}
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(extractFn("slicedForAnotherPrinter"), sandbox);
const other = fid => vm.runInContext("slicedForAnotherPrinter", sandbox)(fid);
const BRANDS = ["SnapMaker", "Bambu Lab", "FlashForge", "Creality"];
const id = m => PI.identifyFile(m, BRANDS);

test("a file sliced for another printer is not told about the U1's toolheads", () => {
  assert.equal(other(id({ printerModel: "Bambu Lab P3C", printerModelId: "N11" })), true, "the owner's seven-colour P3C project");
  assert.equal(other(id({ printerModel: "Bambu Lab P2S", printerModelId: "N7" })), true);
  assert.equal(other(id({ printerModel: "Flashforge Creator 5", printerSettingsId: "Flashforge Creator 5 0.4 nozzle" })), true);
  assert.equal(other(id({ printerModel: "Creality K1", printerSettingsId: "Creality@K1" })), true);
});

test("a U1 file keeps the note, and so does a file that names no printer SnapCon knows", () => {
  assert.equal(other(id({ printerModel: "Snapmaker U1", printerSettingsId: "Snapmaker U1 (0.4 nozzle)" })), false);
  assert.equal(other(id({})), false, "no printer named at all");
  assert.equal(other(id({ printerModel: "Generic Klipper Printer" })), false, "an interface, not a machine");
  assert.equal(other(id({ printerModel: "Voron 2.4" })), false, "a printer SnapCon does not know");
  assert.equal(other(null), false);
  assert.equal(other(undefined), false);
});

test("the file card asks that question before it shows the note", () => {
  const body = extractFn("renderJob");
  assert.match(body, /const over=need\.length>\(MAP\.physicalHeads\|\|4\) && !MAP\.isFS && !slicedForAnotherPrinter\(fid\);/);
});
