// test/printOptionDefaults.test.js — a printer's own defaults for the three
// print options (auto-level, flow calibration, time-lapse), where a connector
// has one that is on unless switched off.
//
// Until 2026-12-10 a default was either saved as true or absent, and absent
// meant off. A Bambu Lab printer always started its prints with bed levelling
// on; when its options became the operator's to choose, a printer with nothing
// saved had to keep that, and "off" had to become something that can be saved.
// A connector says which options are on by default (printOptionDefaults); for
// every other connector nothing changes: absent is off, and only true is saved.
//
// Functions are taken from server.js (it has no exports and starts a listener).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("node:vm");

const serverSrc = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
const fnSrc = name => { const at = serverSrc.indexOf("function " + name + "("); assert.ok(at > 0, name + " must exist in server.js"); return serverSrc.slice(at, serverSrc.indexOf("\n}", at) + 2); };
const constSrc = name => { const at = serverSrc.indexOf("const " + name + " ="); assert.ok(at > 0, name); return serverSrc.slice(at, serverSrc.indexOf("\n", at) + 1); };
const CONNECTORS = { "bambu-lab": { printOptionDefaults: { autoLevel: true } }, "snapmaker-u1-klipper-ws": {}, "klipper-moonraker": {} };
function server() {
  const env = { getConnector: type => CONNECTORS[type] || {} };
  vm.createContext(env);
  vm.runInContext(constSrc("PRINT_OPTION_KEYS"), env);
  vm.runInContext(fnSrc("printOptionDefault"), env);
  vm.runInContext(constSrc("printerHasAnyDefaultPref"), env);
  env.printerHasAnyDefaultPref = vm.runInContext("printerHasAnyDefaultPref", env);
  return env;
}
// The record a Settings save builds for one printer row, by the real builder.
async function saved(row) {
  const start = serverSrc.indexOf("async function buildPrinterRecord(p, existing)");
  const ctx = vm.createContext({
    CONNECTOR_TYPES: Object.keys(CONNECTORS), DEFAULT_CONNECTOR_TYPE: "snapmaker-u1-klipper-ws",
    BRAND_EDITABLE_CONNECTOR: "klipper-moonraker", CFG: { groups: [] },
    resolvePrinterAddress: x => ({ url: String(x.url || "") }),
    getConnector: type => ({ brand: "Brand", ...(CONNECTORS[type] || {}) }), sanitizeBrand: b => String(b || ""),
    newPrinterId: () => "id1", detectCrealityWebrtcCamera: async () => {}
  });
  vm.runInContext(serverSrc.slice(start, serverSrc.indexOf("\n}", start) + 2), ctx);
  const rec = await vm.runInContext("buildPrinterRecord", ctx)({ name: "P", url: "http://x", ...row }, undefined);
  const out = {};
  for (const k of ["autoLevel", "flowCalibrate", "timelapse"]) if (k in rec) out[k] = rec[k];
  return out;
}
const plain = v => JSON.parse(JSON.stringify(v));
const BAMBU = o => ({ name: "P3C", connector: "bambu-lab", ...o });
const U1 = o => ({ name: "U1 Navy", connector: "snapmaker-u1-klipper-ws", ...o });

test("a printer's default is what is saved for it; where nothing is saved, what its connector says", () => {
  const { printOptionDefault } = server();
  // Bambu: bed levelling is on unless switched off; the other two are off unless switched on.
  assert.deepEqual(["autoLevel", "flowCalibrate", "timelapse"].map(k => printOptionDefault(BAMBU({}), k)), [true, false, false]);
  assert.equal(printOptionDefault(BAMBU({ autoLevel: false }), "autoLevel"), false, "switched off, and saved so");
  assert.equal(printOptionDefault(BAMBU({ flowCalibrate: true }), "flowCalibrate"), true);
  // Every other printer: exactly as before.
  assert.deepEqual(["autoLevel", "flowCalibrate", "timelapse"].map(k => printOptionDefault(U1({}), k)), [false, false, false]);
  assert.deepEqual(["autoLevel", "flowCalibrate", "timelapse"].map(k => printOptionDefault(U1({ autoLevel: true, flowCalibrate: true }), k)), [true, true, false]);
  assert.equal(printOptionDefault({ name: "x", connector: "no-such-connector" }, "autoLevel"), false);
});

test("whether a start has any option to apply counts the connector's default too", () => {
  const { printerHasAnyDefaultPref } = server();
  assert.equal(printerHasAnyDefaultPref(BAMBU({})), true, "bed levelling is on by default");
  assert.equal(printerHasAnyDefaultPref(BAMBU({ autoLevel: false })), false);
  assert.equal(printerHasAnyDefaultPref(U1({})), false, "as before");
  assert.equal(printerHasAnyDefaultPref(U1({ timelapse: true })), true, "as before");
});

test("saving: only true is kept, except an option that is on by default, whose off is kept too", async () => {
  const U = "snapmaker-u1-klipper-ws", B = "bambu-lab";
  // Every other connector: what it always was. An off switch leaves no trace.
  assert.deepEqual(await saved({ connector: U, autoLevel: true, flowCalibrate: false, timelapse: true }), { autoLevel: true, timelapse: true });
  assert.deepEqual(await saved({ connector: U, autoLevel: false, flowCalibrate: false, timelapse: false }), {});
  assert.deepEqual(await saved({ connector: U }), {});
  // Bambu: bed levelling switched off has to be remembered, or it would come back on.
  assert.deepEqual(await saved({ connector: B, autoLevel: false, flowCalibrate: false, timelapse: false }), { autoLevel: false });
  assert.deepEqual(await saved({ connector: B, autoLevel: true, flowCalibrate: true }), { autoLevel: true, flowCalibrate: true });
  // Nothing said about it (a row added by Discover, an import): nothing saved, so the default applies.
  assert.deepEqual(await saved({ connector: B, flowCalibrate: true }), { flowCalibrate: true });
  assert.deepEqual(await saved({ connector: B }), {});
});

test("the saved record and both fleet rows go through these; Settings is given the saved values as they are", () => {
  const build = serverSrc.slice(serverSrc.indexOf("async function buildPrinterRecord("), serverSrc.indexOf("\n}", serverSrc.indexOf("async function buildPrinterRecord(")));
  assert.match(build, /const onByDefault = getConnector\(connector\)\.printOptionDefaults \|\| \{\};/);
  // Both fleet rows (one printer, and the whole fleet) give the default that applies:
  // the print dialogs start from it.
  assert.equal(serverSrc.split('autoLevel: printOptionDefault(p, "autoLevel"), flowCalibrate: printOptionDefault(p, "flowCalibrate"), timelapse: printOptionDefault(p, "timelapse")').length - 1, 2);
  assert.doesNotMatch(serverSrc, /autoLevel: !!p\.autoLevel/);
});

// ---- the page: Settings > Printers ----
// The page is given, with the list of connectors, which options each has on by
// default. A row with nothing saved for an option shows that default; a row
// says "off" only for a switch that is shown.
const appSrc = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
const appFn = name => { const at = appSrc.indexOf("function " + name + "("); assert.ok(at > 0, name + " must exist in public/app.js"); return appSrc.slice(at, appSrc.indexOf("\n}", at) + 2); };

test("the list of connectors given to the page says which options are on by default", () => {
  const types = require("../connectors").listConnectorTypes();
  const of = type => types.find(c => c.type === type);
  assert.deepEqual(of("bambu-lab").printOptionDefaults, { autoLevel: true });
  for (const c of types) if (c.type !== "bambu-lab") assert.equal(c.printOptionDefaults, null, c.type + " has none: absent is off, as it always was");
});

test("a Settings switch shows the connector's default only where nothing is saved and nobody touched it", () => {
  const env = {}; vm.createContext(env); vm.runInContext(appFn("printOptionSwitchChecked"), env);
  const shows = (offered, saved, touched, current, onByDefault) => vm.runInContext("printOptionSwitchChecked", env)(offered, saved, touched, current, onByDefault);
  // Not offered by the connector: off (it is hidden), whatever was there.
  assert.equal(shows(false, true, false, true, true), false);
  // Nothing saved, not touched: the connector's default. A Bambu's auto-level is on; a U1's is off, as before.
  assert.equal(shows(true, undefined, false, false, true), true);
  assert.equal(shows(true, undefined, false, false, undefined), false);
  assert.equal(shows(true, undefined, false, true, undefined), false, "a new row moved from a Bambu back to a U1");
  // Saved, either way: as it stands.
  assert.equal(shows(true, false, false, false, true), false, "a Bambu's auto-level saved off stays off");
  assert.equal(shows(true, true, false, true, undefined), true);
  // Touched in this row: as the operator left it.
  assert.equal(shows(true, undefined, true, false, true), false);
  assert.equal(shows(true, undefined, true, true, undefined), true);
});

test("a row says on, or off for a switch that is shown, or nothing for one its connector does not offer", () => {
  const env = {}; vm.createContext(env); vm.runInContext(appFn("rowPrintOption"), env);
  const says = (checked, offered) => vm.runInContext("rowPrintOption", env)({ querySelector: () => ({ checked, dataset: { offered: offered ? "1" : "" } }) }, "x");
  assert.equal(says(true, true), true);
  assert.equal(says(false, true), false, "off has to be said, or a Bambu's auto-level could never be switched off");
  assert.equal(says(false, false), undefined, "hidden and unchecked: nothing, as it always was");
});

test("the Settings row uses both, for all three switches", () => {
  const row = appSrc.slice(appSrc.indexOf("function addPrinterRow("), appSrc.indexOf("\nfunction ", appSrc.indexOf("function addPrinterRow(") + 10));
  assert.match(row, /inputEl\.checked=printOptionSwitchChecked\(supported, opts\[key\], !!inputEl\.dataset\.touched, inputEl\.checked, onByDefault\[key\]\);/);
  assert.match(row, /inputEl\.dataset\.offered=supported\?"1":"";/);
  const gather = appFn("gatherPrinters");
  for (const sel of ["pautolevel-", "pflowcal-", "ptimelapse-"]) assert.ok(gather.includes(`rowPrintOption(r,'[id^="${sel}"]')`), sel);
});
