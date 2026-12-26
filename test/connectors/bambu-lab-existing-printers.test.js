// test/connectors/bambu-lab-existing-printers.test.js — what the Bambu Lab
// connector makes of the reports of the printers it already served, pinned.
//
// Support for a printer with a row of swappable nozzles (the P3C) was added
// beside the existing decoding, on the condition that nothing changes for the
// printers already served. This file holds that condition: the card data for
// the captured P2S report, for its print events and for the H2D, H2S and
// single-nozzle sample reports is compared with a record made from the code as
// it was before that support existed (test/fixtures/bambu-existing-decode.json).
//
// A difference here means an existing printer's card changed. If that is
// intended, say so in the commit and remake the record:
//   node test/connectors/bambu-lab-existing-printers.test.js --update
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const bambu = require("../../connectors/bambu-lab");
const { IDLE_REPORT, PRINT_EVENTS } = require("../fixtures/bambu-p2s-report");
const samples = require("../fixtures/bambu-reports");

const GOLDEN = path.join(__dirname, "..", "fixtures", "bambu-existing-decode.json");
const P = { name: "P2S", id: "p1", url: "http://192.168.60.223", serial: "00T0ES0T0000001", verificationCode: "abcd1234" };
const { normalizeBambuState, decodeHeads, activeHotend, bedTemps, mergeReport } = bambu._internal;
const plain = v => JSON.parse(JSON.stringify(v));

function decodeAll() {
  const out = {};
  const full = (name, print) => {
    out[name] = plain(normalizeBambuState(P, print));
    out[name + " (external spool hidden)"] = plain(normalizeBambuState(P, print, { printer: { ...P, externalSpool: false } }));
    out[name + " / parts"] = plain({ heads: decodeHeads(print), hotend: activeHotend(print), bed: bedTemps(print) });
  };
  full("P2S idle", IDLE_REPORT);
  for (const [name, build] of Object.entries(samples)) full(name, build());
  // The P2S's print, event by event, each merged over the report before it, as
  // the connector does. Only what moves is kept, to keep the record readable.
  let state = plain(IDLE_REPORT);
  out["P2S print events"] = PRINT_EVENTS.map(ev => {
    state = mergeReport(state, plain(ev));
    const s = normalizeBambuState(P, state);
    return [s.state, s.progress, s.layer && s.layer.current + "/" + s.layer.total, s.remaining, s.hotend && s.hotend.temp + "/" + s.hotend.target, s.activeExt, s.heads.length, s.errorCode].join(" | ");
  });
  return out;
}

if (process.argv.includes("--update")) {
  fs.writeFileSync(GOLDEN, JSON.stringify(decodeAll(), null, 1) + "\n");
  console.log("record remade:", GOLDEN);
  return;
}

const golden = JSON.parse(fs.readFileSync(GOLDEN, "utf8"));
const now = decodeAll();

test("the record covers every sample report there is", () => {
  assert.deepEqual(Object.keys(now).sort(), Object.keys(golden).sort());
  assert.ok(Object.keys(golden).length >= 13, "P2S idle, three samples, each three ways, and the print events");
  assert.equal(golden["P2S print events"].length, PRINT_EVENTS.length);
});

for (const name of Object.keys(golden)) {
  test(`unchanged for a printer already served: ${name}`, () => {
    assert.deepEqual(now[name], golden[name]);
  });
}
