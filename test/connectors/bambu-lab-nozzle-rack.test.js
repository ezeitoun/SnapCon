// test/connectors/bambu-lab-nozzle-rack.test.js — a Bambu Lab printer that
// swaps nozzles (the P3C: one toolhead, seven nozzles, each with its own
// filament slot), decoded from reports captured on a real one
// (test/fixtures/bambu-p3c-report.js; CLAUDE.md section 2).
//
// Before this the P3C's card showed seven empty lanes named Ext-L / Ext-R, no
// lane in use, and a hotend of 116 / 80 while it printed at 220: its filament
// unit (id 33) failed a bit test written for units 0 to 3 and 128 up, its seven
// empty placeholder slots were drawn as external spools, and the temperature
// came from flat fields that follow another nozzle on this model.
//
// The decoding here is used only for a printer that reports parked nozzles.
// Every printer served before is held unchanged by
// bambu-lab-existing-printers.test.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const bambu = require("../../connectors/bambu-lab");
const { p3cPrintingLane2, p3cSwapping, p3cPrintingLane3 } = require("../fixtures/bambu-p3c-report");
const { IDLE_REPORT } = require("../fixtures/bambu-p2s-report");

const P = { name: "P3C", id: "p3", url: "http://192.0.2.35", serial: "00T0ES0T0000002", verificationCode: "abcd1234" };
const { normalizeBambuState, mergeReport } = bambu._internal;
const norm = (print, opts) => normalizeBambuState(P, print, opts);
const plain = v => JSON.parse(JSON.stringify(v));

test("seven lanes, numbered 1 to 7, each with its slot's colour and material", () => {
  const { heads } = norm(p3cPrintingLane3());
  assert.deepEqual(heads.map(h => h.label), ["1", "2", "3", "4", "5", "6", "7"]);
  assert.deepEqual(heads.map(h => h.hex), ["#FFFFFF", "#68724D", "#AE835B", "#E8DBB7", "#F7D959", "#DE4343", "#000000"]);
  assert.deepEqual(heads.map(h => h.material), Array(7).fill("PLA"));
  assert.ok(heads.every(h => h.loaded));
});

test("the seven empty placeholder slots are not drawn as external spools", () => {
  const print = p3cPrintingLane3();
  assert.equal(print.vir_slot.length, 7, "the printer does report them");
  const { heads } = norm(print);
  assert.equal(heads.length, 7);
  assert.equal(heads.some(h => /^Ext/.test(h.label)), false);
  // Hiding the external spool is a setting for the printers that have one; it changes nothing here.
  assert.deepEqual(plain(norm(print, { printer: { ...P, externalSpool: false } }).heads), plain(heads));
});

test("the lane in use is the one the mounted nozzle prints from, through a swap", () => {
  assert.equal(norm(p3cPrintingLane2()).activeExt, 1);
  // Between two nozzles none is mounted; the printer already names the slot it is fetching.
  assert.equal(norm(p3cSwapping()).activeExt, 2);
  assert.equal(norm(p3cPrintingLane3()).activeExt, 2);
});

test("the hotend is the mounted nozzle's temperature, not the flat fields", () => {
  const two = p3cPrintingLane2(), three = p3cPrintingLane3();
  // What the flat fields said at those moments, while the mounted nozzle printed at 220.
  assert.deepEqual([two.nozzle_temper, two.nozzle_target_temper], [219, 80]);
  assert.deepEqual([three.nozzle_temper, three.nozzle_target_temper], [185, 80]);
  assert.deepEqual(plain(norm(two).hotend), { temp: 217, target: 220 });
  assert.deepEqual(plain(norm(three).hotend), { temp: 220, target: 220 });
});

test("reports kept one over another, as the connector keeps them, decode the same", () => {
  // The connector merges list entries by their id, so a nozzle listed in one
  // report (the mounted one as id 0, a parked one as 16 to 22) stays in the
  // kept status after the printer stops listing it. Nothing read here may
  // depend on those leftovers.
  let kept = {};
  const seen = [];
  for (const report of [p3cPrintingLane2(), p3cSwapping(), p3cPrintingLane3()]) {
    kept = mergeReport(kept, report);
    const s = norm(kept);
    seen.push([s.activeExt, s.heads.length, s.hotend.temp + "/" + s.hotend.target]);
  }
  assert.deepEqual(seen, [[1, 7, "217/220"], [2, 7, "210/210"], [2, 7, "220/220"]]);
  assert.ok(kept.device.nozzle.info.length > 7, "leftovers are there: more entries than the seven nozzles");
});

test("a slot the printer describes with no material is an empty lane, still in its place", () => {
  // How the P2S reports an emptied slot: its id and a state, nothing else. (A
  // P3C keeps the whole entry with an empty material: the tests below.)
  const print = p3cPrintingLane3();
  const unit = print.ams.ams.find(u => u.id === "33");
  unit.tray[3] = { id: "3", state: 10 };
  const { heads, activeExt } = norm(print);
  assert.deepEqual(heads.map(h => h.label), ["1", "2", "3", "4", "5", "6", "7"]);
  assert.deepEqual([heads[3].loaded, heads[3].hex, heads[3].material], [false, null, null]);
  assert.equal(heads.filter(h => h.loaded).length, 6);
  assert.equal(activeExt, 2);
});

// ---- empty slots, as two real P3C printers reported them on 2026-12-25 ----
// One had two of its seven slots empty, the other all seven. A slot with no
// filament keeps its entry in unit 33, with an empty material and the colour
// "00000000". tray_exist_bits is the same with five loaded and with none. The
// nozzle of an empty slot names no slot (its `snow` has 255 where the slot's
// number would be), and can still carry the colour it last printed.
const NO_SLOT = [65535, 65279, 65023, 64767, 64511, 64255, 63999];   // as the nozzles in places 1 to 7 reported it
function emptied(print, slots) {
  const unit = print.ams.ams.find(u => u.id === "33");
  for (const slot of slots) {
    Object.assign(unit.tray[slot], { tray_type: "", tray_color: "00000000", tray_info_idx: "", tray_sub_brands: "", remain: -1 });
    const nozzle = print.device.nozzle.info.find(n => n.addr_id === slot);
    assert.ok(nozzle, "the fixture lists a nozzle for place " + (slot + 1));
    nozzle.snow = NO_SLOT[slot];
  }
  return print;
}

test("two empty slots among seven are shown empty in their places, the other five as they are", () => {
  const { heads } = norm(emptied(p3cPrintingLane3(), [3, 5]));
  assert.deepEqual(heads.map(h => h.label), ["1", "2", "3", "4", "5", "6", "7"]);
  assert.deepEqual(heads.map(h => h.loaded), [true, true, true, false, true, false, true]);
  assert.deepEqual([heads[3].hex, heads[3].material, heads[5].hex, heads[5].material], [null, null, null, null]);
  assert.deepEqual(heads.map(h => h.lane), [0, 1, 2, 3, 4, 5, 6].map(slot => ({ unit: 33, slot })));
});

test("all seven slots empty: seven empty lanes, not none", () => {
  // The second printer showed no lanes at all: the connector found the
  // filament unit through the nozzles, and no nozzle of an empty rack names it.
  const print = emptied(p3cPrintingLane3(), [0, 1, 2, 3, 4, 5, 6]);
  print.gcode_state = "IDLE";
  print.ams.tray_now = "255";
  print.device.extruder.info[0].snow = 64767;
  const { heads, activeExt } = norm(print);
  assert.deepEqual(heads.map(h => h.label), ["1", "2", "3", "4", "5", "6", "7"]);
  assert.ok(heads.every(h => h.loaded === false && h.hex === null && h.material === null), "every lane is there, and empty");
  assert.deepEqual(heads.map(h => h.lane), [0, 1, 2, 3, 4, 5, 6].map(slot => ({ unit: 33, slot })));
  assert.equal(activeExt, null, "and none is in use");
});

test("on such a printer a unit with an AMS's number is still an AMS, also when the rack is empty", () => {
  // Not seen on a printer: the rule's edge. With no nozzle naming a unit, the
  // rack's own unit is the one whose number is neither an AMS's (0 to 3) nor
  // an AMS HT's (128 and up); an AMS beside it keeps its trays and their names.
  const print = emptied(p3cPrintingLane3(), [0, 1, 2, 3, 4, 5, 6]);
  print.ams.tray_now = "255";
  print.ams.ams_exist_bits = "4001";
  print.ams.tray_exist_bits = "1";
  print.ams.ams.push({ id: "0", tray: [{ id: "0", tray_type: "PETG", tray_color: "112233FF" }, { id: "1", state: 10 }, { id: "2", state: 10 }, { id: "3", state: 10 }] });
  const { heads } = norm(print);
  assert.deepEqual(heads.map(h => h.label), ["1", "2", "3", "4", "5", "6", "7", "A1", "A2", "A3", "A4"]);
  assert.deepEqual(heads.slice(7).map(h => [h.loaded, h.tray, h.lane]), [[true, 0, undefined], [false, 1, undefined], [false, 2, undefined], [false, 3, undefined]]);
});

test("each lane can be chosen for a print, and says which unit and slot it is on the printer", () => {
  // Shown but not offered until 2026-12-13: SnapCon had never sent a lane
  // choice to such a printer. Two test starts on the owner's P3C settled the
  // form (bambu-lab-control.test.js); a lane now carries what that form needs.
  const print = p3cPrintingLane3();
  assert.deepEqual(print.mapping.map(v => [v >> 8, v & 0xff]), [[33, 0], [33, 2], [33, 5], [33, 1], [33, 4], [33, 6], [33, 3]]);
  const heads = norm(print).heads;
  assert.deepEqual(heads.map(h => h.mappable), [true, true, true, true, true, true, true]);
  assert.deepEqual(heads.map(h => h.lane), [0, 1, 2, 3, 4, 5, 6].map(slot => ({ unit: 33, slot })));
  // Not an AMS tray: it has no number of the kind the plain list takes.
  for (const h of heads) assert.equal(h.tray, null);
});

test("the rest of the status is read as on any Bambu Lab printer", () => {
  const s = norm(p3cPrintingLane3());
  assert.deepEqual([s.state, s.progress, s.filename], ["printing", 0.15, "Sample model"]);
  assert.deepEqual(plain(s.layer), { current: 22, total: 294 });
  assert.deepEqual(plain(s.bed), { temp: 55, target: 55 });
  assert.equal(s.remaining, p3cPrintingLane3().mc_remaining_time * 60);
});

test("two fixed nozzles are not a row of parked nozzles: such a printer is decoded as before", () => {
  // A dual-nozzle printer lists its nozzles as ids 0 and 1. The P2S capture
  // with a second nozzle added must give exactly the P2S's own lanes.
  const before = plain(normalizeBambuState(P, IDLE_REPORT));
  const dual = plain(IDLE_REPORT);
  dual.device.nozzle = { ...dual.device.nozzle, exist: 3, info: [{ ...dual.device.nozzle.info[0], id: 0 }, { ...dual.device.nozzle.info[0], id: 1 }] };
  const after = plain(normalizeBambuState(P, dual));
  assert.deepEqual(after.heads, before.heads);
  assert.deepEqual(after.hotend, before.hotend);
  assert.equal(after.activeExt, before.activeExt);
});

// ---- the card is told it is such a printer ----
// The page draws these printers' filament in its own way (a spool per nozzle
// in two staggered rows). It decides from a capability, never from a brand or
// a model name, and the connector gives the capability from what the printer
// reports: a row of parked nozzles.
const net = require("net");
const { createFakeBambuBroker } = require("../helpers/fakeBambuBroker");
const SERIAL = "00T0ES0T0000002", CODE = "abcd1234";
let nextId = 0;
async function withPrinter(t, report) {
  const broker = createFakeBambuBroker({ serial: SERIAL, accessCode: CODE, report, version: [{ name: "ota", product_name: "Bambu Lab P3C", sw_ver: "01.00.00.00" }] });
  const port = await broker.listen();
  bambu._internal.setTransportFactory(() => net.connect({ host: "127.0.0.1", port }));
  const p = { name: "P3C", id: "rack-" + (++nextId), url: "http://127.0.0.1", serial: SERIAL, verificationCode: CODE };
  t.after(async () => { bambu._internal.closeAll(); bambu._internal.setTransportFactory(null); await broker.close(); });
  return p;
}

test("a printer that reports parked nozzles has the nozzleRack capability, once it has reported", async t => {
  const p = await withPrinter(t, p3cPrintingLane3());
  assert.equal("nozzleRack" in bambu.getCapabilities(p), false, "nothing is known before the printer has answered");
  const st = await bambu.probe(p);
  assert.equal(st.heads.length, 7);
  assert.equal(bambu.getCapabilities(p).nozzleRack, true);
});

test("a printer with one fixed nozzle does not have it, and its other capabilities are as before", async t => {
  const p = await withPrinter(t, IDLE_REPORT);
  await bambu.probe(p);
  const caps = bambu.getCapabilities(p);
  assert.equal("nozzleRack" in caps, false);
  assert.equal("nozzleRack" in bambu.capabilities, false, "not a fixed capability of the connector: it is the printer's");
});
