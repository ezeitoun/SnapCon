// test/connectors/u1-material-capability.test.js — the setMaterial capability
// and its data must travel together, and must not appear on connectors whose
// printers have no such command.
//
// Both U1 connectors matter here: every real U1 in a fleet uses the WebSocket
// variant, which delegates all non-probe work to the HTTP one. A capability
// declared on the base connector but not re-exported by -ws would show the UI
// a picker on no printer at all.
const test = require("node:test");
const assert = require("node:assert/strict");
const { CONNECTOR_TYPES, getConnector } = require("../../connectors");

const u1 = require("../../connectors/snapmaker-u1-klipper");
const u1ws = require("../../connectors/snapmaker-u1-klipper-ws");

test("setMaterial is declared on both U1 connectors", () => {
  assert.equal(u1.capabilities.setMaterial, true);
  assert.equal(u1ws.capabilities.setMaterial, true);
});

test("the WS connector re-exports the material table and lookup, not just the capability", () => {
  // A capability with no data behind it renders an empty picker.
  assert.equal(u1ws.filamentMaterials, u1.filamentMaterials);
  assert.equal(u1ws.findFilamentMaterial, u1.findFilamentMaterial);
});

test("only the connectors whose printers have such a command claim setMaterial", () => {
  // A connector that starts supporting materials must add the table and the
  // write, not just the flag, and is then named here. The U1 (and the Virtual
  // U1, which is one) since the start; the FlashForge Creator 5 since its
  // command was tried on a real machine (2026-12-06).
  const declaring = CONNECTOR_TYPES.filter(type => (getConnector(type).capabilities || {}).setMaterial === true);
  assert.deepEqual(declaring.sort(), ["flashforge-creator5", "snapmaker-u1-klipper-ws", "virtual-u1"]);
});

test("every connector declaring setMaterial actually ships a material table and lookup", () => {
  let checked = 0;
  for (const type of CONNECTOR_TYPES) {
    const mod = getConnector(type);
    if (!mod || mod.capabilities?.setMaterial !== true) continue;
    checked++;
    assert.ok(Array.isArray(mod.filamentMaterials) && mod.filamentMaterials.length,
      `${type} declares setMaterial but ships no filamentMaterials`);
    assert.equal(typeof mod.findFilamentMaterial, "function",
      `${type} declares setMaterial but has no findFilamentMaterial guard`);
    assert.equal(typeof mod.setFilamentColor, "function", `${type} declares setMaterial but cannot write`);
  }
  assert.ok(checked >= 2, "the loop looked at real connectors");
});
