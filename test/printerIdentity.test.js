// test/printerIdentity.test.js — which printer a file was sliced for, and
// whether it suits the printer it is being sent to.
//
// Every file case below is copied from a real file in a real library
// (config-block values as the slicer wrote them), so the table in
// public/printer-identity.js is held to evidence, not to what a slicer
// "should" write.
const test = require("node:test");
const assert = require("node:assert/strict");
const PI = require("../public/printer-identity.js");

const BRANDS = ["SnapMaker", "FlashForge", "Creality", "Bambu Lab", "Klipper", "Simulator"];
const id = meta => PI.identifyFile(meta, BRANDS);

// ---- files ----

test("a U1 file is a Snapmaker U1, high confidence", () => {
  // U1/Hippocampus (9h48m).gcode — its settings id names only "U1", which is
  // not enough on its own; the compatible-printers list agrees with printer_model.
  const r = id({ printerModel: "Snapmaker U1", printerSettingsId: "PixelPrints U1 (0.4mm)",
    printCompatiblePrinters: '"Snapmaker U1 (0.4 nozzle)"',
    defaultPrintProfile: "0.20 Standard @Snapmaker U1 (0.4 nozzle)" });
  assert.equal(r.family, "snapmaker-u1");
  assert.equal(r.brand, "SnapMaker");
  assert.equal(r.confidence, "high");
});

test("default_print_profile never decides: an AD5X file inheriting an AD5M Pro preset is still an AD5X", () => {
  // AD5X/MatMireMakes/Beardie (5h41m).gcode, verbatim.
  const r = id({ printerModel: "Flashforge AD5X", printerSettingsId: "AD5X (PixelPrints, 0.4)",
    printCompatiblePrinters: '"Flashforge AD5X 0.4 nozzle"',
    defaultPrintProfile: "0.20mm Standard @Flashforge AD5M Pro 0.4 Nozzle" });
  assert.equal(r.family, "flashforge-ad5x");
  assert.equal(r.confidence, "high");
  assert.equal(r.conflict, false);
});

test("Creality Print files are identified by model, not only by brand", () => {
  const i7 = id({ printerModel: "SPARKX i7", printerSettingsId: "SPARKX i7 0.4 nozzle",
    printCompatiblePrinters: '"SPARKX i7 0.4 nozzle"' });
  assert.equal(i7.family, "creality-sparkx-i7");
  assert.equal(i7.confidence, "high");
  // K1C/HollowLog (5h42m).gcode — stored under K1C/, sliced for a V3 Plus.
  const log = id({ printerModel: "Creality Ender-3 V3 Plus", printerSettingsId: "Creality Ender-3 V3 Plus 0.4 nozzle",
    printCompatiblePrinters: '"Creality Ender-3 V3 Plus 0.4 nozzle"' });
  assert.equal(log.family, "creality-ender3-v3-plus");
  assert.equal(log.confidence, "high");
});

test("a generic printer_model falls back to the settings id, and is only 'likely'", () => {
  // 5M PRO/skelly.gcode
  const skelly = id({ printerModel: "Generic Klipper Printer",
    printerSettingsId: "Flashforge Adventurer 5M Pro 0.4 Nozzle benchy",
    printCompatiblePrinters: '"Flashforge Adventurer 5M Pro 0.4 Nozzle"' });
  assert.equal(skelly.family, "flashforge-5m-pro");
  assert.equal(skelly.confidence, "medium");
  assert.equal(skelly.method, "settings_id");
  // K1C/K1C.gcode — a vendor@model preset id, and a user's own "MyKlipper" profile.
  const k1 = id({ printerModel: "Generic Klipper Printer", printerSettingsId: "Creality@K1",
    printCompatiblePrinters: '"MyKlipper 0.4 nozzle"' });
  assert.equal(k1.family, "creality-k1");
  assert.equal(k1.brand, "Creality");
  assert.equal(k1.confidence, "medium");
});

test("a Bambu model code is an identity", () => {
  // Bambu/ams.gcode.3mf
  const r = id({ printerModel: "Bambu Lab P2S", printerModelId: "N7" });
  assert.equal(r.family, "bambu-p2s");
  assert.equal(r.confidence, "high");
  assert.equal(r.method, "bambu_model_id");
});

test("a P3C file and a P3C printer are known by name: the file by Bambu's code, the printer by what it reports", () => {
  // From a real P3C project (Bambu Studio 02.09.02.65, 2026-12-10): printer_model
  // "Bambu Lab P3C", printer_model_id "N11". The printer names itself "Bambu Lab
  // P3C". Before, both resolved to the brand alone ("Sliced for Bambu Lab").
  const r = id({ printerModel: "Bambu Lab P3C", printerSettingsId: "Bambu Lab P3C 0.4 nozzle", printerModelId: "N11" });
  assert.deepEqual([r.family, r.label, r.brand, r.confidence, r.method], ["bambu-p3c", "Bambu Lab P3C", "Bambu Lab", "high", "bambu_model_id"]);
  // By name alone, where a file carries no code.
  assert.equal(id({ printerModel: "Bambu Lab P3C" }).family, "bambu-p3c");
  assert.equal(PI.identifyPrinter({ capabilitiesModel: "Bambu Lab P3C", brand: "Bambu Lab" }).key, "bambu-p3c");
  assert.equal(PI.BAMBU_MODEL_CODES["Bambu Lab P3C"], "N11");
  // Neither model is taken for the other.
  assert.equal(id({ printerModel: "Bambu Lab P2S", printerModelId: "N7" }).family, "bambu-p2s");
  assert.equal(PI.familyOf("Bambu Lab P3C"), "bambu-p3c");
  assert.equal(PI.familyOf("Bambu Lab P2S"), "bambu-p2s");
  assert.equal(PI.compare(id({ printerModel: "Bambu Lab P3C", printerModelId: "N11" }), PI.identifyPrinter({ capabilitiesModel: "Bambu Lab P3C", brand: "Bambu Lab" }), b => true).status, "match");
  assert.equal(PI.compare(id({ printerModel: "Bambu Lab P2S", printerModelId: "N7" }), PI.identifyPrinter({ capabilitiesModel: "Bambu Lab P3C", brand: "Bambu Lab" }), b => true).status, "model_mismatch");
});

test("fields that contradict each other never produce a confident answer", () => {
  const r = id({ printerModel: "Snapmaker U1", printCompatiblePrinters: '"Flashforge AD5X 0.4 nozzle"' });
  assert.equal(r.family, "snapmaker-u1");
  assert.equal(r.confidence, "medium");
  assert.equal(r.conflict, true);
});

test("no fields means nothing to detect; unrecognised fields keep the brand-level answer", () => {
  assert.equal(id({}).hasData, false);
  assert.equal(id({}).brand, null);
  // A family SnapCon has no evidence for still gets its brand, as before.
  const r = id({ printerModel: "Creality K2 Plus" });
  assert.equal(r.family, null);
  assert.equal(r.brand, "Creality");
  assert.equal(r.confidence, "low");
  // And a file naming no known brand at all is `false`, not null.
  assert.equal(id({ printerModel: "Voron 2.4" }).brand, false);
});

test("the K1 pattern does not claim a K1C or K1 Max", () => {
  assert.equal(PI.familyOf("Creality K1C 0.4 nozzle"), "creality-k1c", "the K1C is its own family, never the K1");
  assert.equal(PI.familyOf("Creality K1 Max"), null);
  assert.equal(PI.familyOf("Creality@K1"), "creality-k1");
});

test("the Ender-3 V3 KE is its own family, and is not the V3 Plus", () => {
  // A real file ([CP] TinyTREX).
  const id = PI.identifyFile({ printerModel: "Creality Ender-3 V3 KE", printerSettingsId: "PixelPrints - V3 KE (0.4)",
    printCompatiblePrinters: '"Creality Ender-3 V3 KE 0.2 nozzle";"Creality Ender-3 V3 KE 0.4 nozzle"' });
  assert.equal(id.family, "creality-ender3-v3-ke");
  assert.equal(id.confidence, "high");
  assert.equal(PI.familyOf("Creality Ender-3 V3 Plus"), "creality-ender3-v3-plus");
  assert.equal(PI.compare(id, PI.identifyPrinter({ model: "Ender-3 V3 Plus", brand: "Creality" })).status, "model_mismatch");
});

test("folder labels resolve through the same families: K1C and V3 KE", () => {
  assert.deepEqual(PI.familiesLikeName("K1C"), ["creality-k1c"]);
  assert.deepEqual(PI.familiesLikeName("V3 KE"), ["creality-ender3-v3-ke"]);
  assert.deepEqual(PI.familiesLikeName("K1"), ["creality-k1"]);
});

test("a Creator 5 file is a Flashforge Creator 5, from OrcaSlicer and from Flash Studio alike", () => {
  // Creator 5/5x Tiny TREX (11h22m).gcode (OrcaSlicer 2.5.2), verbatim. The
  // compatible-printers list names the Creator 5 Pro as well: one family is
  // known, so it agrees.
  const orca = id({ printerModel: "Flashforge Creator 5", printerSettingsId: "Flashforge Creator 5 0.4 nozzle",
    printCompatiblePrinters: '"Flashforge Creator 5 0.4 nozzle";"Flashforge Creator 5 Pro 0.4 nozzle"' });
  assert.deepEqual([orca.family, orca.label, orca.brand, orca.confidence, orca.conflict], ["flashforge-creator5", "Flashforge Creator 5", "FlashForge", "high", false]);
  // Creator 5/5x Tiny TREX (14h1m).gcode (Flash Studio 1.7.24), verbatim: its
  // process preset was written for another machine, which never decides.
  const studio = id({ printerModel: "Flashforge Creator 5", printerSettingsId: "Flashforge Creator 5 0.4 nozzle",
    printCompatiblePrinters: '"Flashforge Creator 5 0.4 nozzle";"Flashforge Creator 5 Pro 0.4 nozzle"',
    defaultPrintProfile: "0.20mm Standard @Flashforge AD5M Pro 0.4 Nozzle" });
  assert.deepEqual([studio.family, studio.confidence], ["flashforge-creator5", "high"]);
  // Creator 5/TinyTREX_Rev3_Repaired_PLA_11h22m.gcode.3mf: the list unquoted.
  const threemf = id({ printerModel: "Flashforge Creator 5", printerSettingsId: "Flashforge Creator 5 0.4 nozzle",
    printCompatiblePrinters: "Flashforge Creator 5 0.4 nozzle;Flashforge Creator 5 Pro 0.4 nozzle" });
  assert.equal(threemf.family, "flashforge-creator5");
});

test("the Creator 5 is not the Creator 5 Pro, of which no file has been seen, nor any other Creator", () => {
  assert.equal(PI.familyOf("Flashforge Creator 5 0.4 nozzle"), "flashforge-creator5");
  // What the printer itself reports as its model.
  assert.equal(PI.familyOf("Creator 5"), "flashforge-creator5");
  // A file sliced for the Pro names no family SnapCon knows: brand only, never the nearest model.
  assert.equal(PI.familyOf("Flashforge Creator 5 Pro 0.4 nozzle"), null);
  const pro = id({ printerModel: "Flashforge Creator 5 Pro", printerSettingsId: "Flashforge Creator 5 Pro 0.4 nozzle" });
  assert.deepEqual([pro.family, pro.brand], [null, "FlashForge"]);
  for (const other of ["Flashforge Creator 5M", "Flashforge Creator 5M Pro", "Flashforge Creator 4", "Flashforge Creator 3 Pro", "Creator 50"]) assert.equal(PI.familyOf(other), null, other);
});

test("a Creator 5 printer is known by the model it reports, and its files suit it and no other FlashForge", () => {
  const c5 = PI.identifyPrinter({ capabilitiesModel: "Creator 5", brand: "FlashForge" });
  assert.deepEqual([c5.key, c5.label, c5.method], ["flashforge-creator5", "Flashforge Creator 5", "reported_model"]);
  const file = id({ printerModel: "Flashforge Creator 5", printerSettingsId: "Flashforge Creator 5 0.4 nozzle" });
  assert.equal(PI.compare(file, c5).status, "match");
  const ad5x = PI.identifyPrinter({ connectorFamily: "flashforge-ad5x", brand: "FlashForge" });
  assert.deepEqual(PI.compare(file, ad5x), { status: "model_mismatch", confident: true });
  // Before the printer has reported a model, or a Pro: nothing to compare with.
  assert.equal(PI.identifyPrinter({ brand: "FlashForge" }).key, null);
  assert.equal(PI.identifyPrinter({ capabilitiesModel: "Creator 5 Pro", brand: "FlashForge" }).key, null);
  assert.equal(PI.compare(file, PI.identifyPrinter({ brand: "FlashForge" })).status, "unknown");
  // The Library's folder labels: a folder called "Creator 5" looks like this printer's.
  assert.deepEqual(PI.familiesLikeName("Creator 5"), ["flashforge-creator5"]);
});

test("the 5M and 5M Pro are told apart", () => {
  assert.equal(PI.familyOf("Flashforge Adventurer 5M Pro 0.4 Nozzle"), "flashforge-5m-pro");
  assert.equal(PI.familyOf("Flashforge Adventurer 5M 0.4 Nozzle"), "flashforge-5m");
});

// ---- printers ----

test("printers are identified from their connector, a detected model, or a reported model", () => {
  assert.equal(PI.identifyPrinter({ connectorFamily: "snapmaker-u1", brand: "SnapMaker" }).key, "snapmaker-u1");
  assert.equal(PI.identifyPrinter({ model: "Ender-3 V3 Plus", brand: "Creality" }).key, "creality-ender3-v3-plus");
  assert.equal(PI.identifyPrinter({ model: "SPARKX i7", brand: "Creality" }).key, "creality-sparkx-i7");
  assert.equal(PI.identifyPrinter({ capabilitiesModel: "Bambu Lab P2S", brand: "Bambu Lab" }).key, "bambu-p2s");
  // The Adventurer connector drives both a 5M and a 5M Pro and cannot tell
  // which: brand only, never a guess.
  const ff = PI.identifyPrinter({ brand: "FlashForge" });
  assert.equal(ff.key, null);
  assert.equal(ff.brand, "FlashForge");
});

// ---- comparison ----

const V3PLUS = PI.identifyPrinter({ model: "Ender-3 V3 Plus", brand: "Creality" });
const I7 = PI.identifyPrinter({ model: "SPARKX i7", brand: "Creality" });
const U1 = PI.identifyPrinter({ connectorFamily: "snapmaker-u1", brand: "SnapMaker" });
const FF5M = PI.identifyPrinter({ brand: "FlashForge" });
const HOLLOWLOG = id({ printerModel: "Creality Ender-3 V3 Plus", printerSettingsId: "Creality Ender-3 V3 Plus 0.4 nozzle" });

test("same brand, different model is a confident model mismatch", () => {
  // The case brand-level checks passed: a V3 Plus file offered to a SPARKX i7.
  assert.deepEqual({ ...PI.compare(HOLLOWLOG, I7) }, { status: "model_mismatch", confident: true });
  assert.equal(PI.compare(HOLLOWLOG, V3PLUS).status, "match");
});

test("a different brand is still a brand mismatch", () => {
  assert.equal(PI.compare(HOLLOWLOG, U1).status, "brand_mismatch");
});

test("a 'likely' identity is a mismatch, but not a confident one", () => {
  const k1 = id({ printerModel: "Generic Klipper Printer", printerSettingsId: "Creality@K1" });
  assert.deepEqual({ ...PI.compare(k1, V3PLUS) }, { status: "model_mismatch", confident: false });
});

test("a printer whose model is unknown is never called a mismatch on model", () => {
  const skelly = id({ printerModel: "Generic Klipper Printer", printerSettingsId: "Flashforge Adventurer 5M Pro 0.4 Nozzle benchy" });
  assert.equal(PI.compare(skelly, FF5M).status, "unknown");
});

test("a user-typed brand is never a mismatch", () => {
  const voron = { key: null, brand: "Voron" };
  const known = b => BRANDS.includes(b);
  assert.equal(PI.compare(HOLLOWLOG, voron, known).status, "unknown");
});
