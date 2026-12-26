// test/plateClearOnPrint.test.js — "Clear the plate prompt when I start a
// print": SnapCon answers a FlashForge Creator 5's finished-job prompt for the
// person who starts the next print.
//
// After a finished print the Creator 5 waits for its plate to be confirmed
// clear and refuses every new file until then (seen on C5 Lime, 2026-12-13);
// the card's Eject is that confirmation (seen the same day: the pop-up
// closed). The owner asked for a switch that confirms it automatically, and
// chose when: not when the print finishes (the card would then read Idle with
// a print still on the plate), but "only if its in this condition while
// sending a job ... clear it an start the job".
//
// So, for a printer with the switch on (off by default; only a connector that
// has such a prompt offers it): a print a person starts from SnapCon on a
// printer holding a FINISHED job first sends the connector's eject, waits for
// the printer to say it let the job go, and then goes on. Never for an Upload
// alone, never for a cancelled job, never from the queue.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("node:vm");
const { makeHarness, appSrc } = require("./helpers/cardHarness");

const ROOT = path.join(__dirname, "..");
const serverSrc = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
const fnSrc = name => { const at = serverSrc.indexOf("async function " + name + "("); assert.ok(at > 0, name + " must exist in server.js"); return serverSrc.slice(at, serverSrc.indexOf("\n}", at) + 2); };

// The server's helper, with a printer whose status is a list of answers.
function world({ answers = [{ online: true, state: "complete" }], ejectFails = false } = {}) {
  const w = { ejects: 0, probes: 0, audits: [], logs: [] };
  const env = {
    console: { log: (...a) => w.logs.push(a.join(" ")) },
    probeCached: async () => { const a = answers[Math.min(w.probes, answers.length - 1)]; w.probes++; if (a instanceof Error) throw a; return a; },
    auditLog: { log: e => { w.audits.push(e); return 1; } },
    setTimeout: fn => { fn(); return 0; },
    Promise, Date, Error, JSON, String, Math,
  };
  vm.createContext(env);
  vm.runInContext(fnSrc("clearPlatePromptForPrint"), env);
  w.connector = { capabilities: { plateClearPrompt: true }, eject: async () => { w.ejects++; if (ejectFails) throw new Error("no answer"); } };
  w.run = (p, st = null, c = w.connector) => vm.runInContext("clearPlatePromptForPrint", env)(p, c, st, { userId: "u1", userLabel: "Sam" }, "Hognose.gcode.3mf");
  return w;
}
const ON = { id: "p1", name: "C5 Lime", clearPlateOnPrint: true };
const plain = v => JSON.parse(JSON.stringify(v));

test("a finished job is cleared for the print: eject, then the printer's own word that it let the job go", async () => {
  const w = world({ answers: [{ online: true, state: "complete" }, { online: true, state: "complete" }, { online: true, state: "standby" }] });
  assert.deepEqual(plain(await w.run(ON)), { cleared: true });
  assert.equal(w.ejects, 1, "the confirmation is sent once");
  assert.equal(w.probes, 3, "the first read found the finished job; the third found it gone");
  assert.deepEqual(w.audits.map(a => [a.category, a.event, a.userLabel, a.printerName, plain(a.detail)]), [["job", "plate-prompt-cleared", "Sam", "C5 Lime", { file: "Hognose.gcode.3mf" }]]);
  // A status already read by the caller is used: no second read before the eject.
  const w2 = world({ answers: [{ online: true, state: "standby" }] });
  assert.deepEqual(plain(await w2.run(ON, { online: true, state: "complete" })), { cleared: true });
  assert.equal(w2.probes, 1);
});

test("nothing is done, and nothing is asked of the printer, where the switch is off or the connector has no such prompt", async () => {
  for (const [p, c] of [[{ ...ON, clearPlateOnPrint: false }], [{ id: "p1", name: "C5 Lime" }], [ON, { capabilities: {}, eject: async () => { throw new Error("must not be called"); } }], [ON, { capabilities: { plateClearPrompt: true } }], [ON, {}]]) {
    const w = world();
    assert.deepEqual(plain(await w.run(p, null, c === undefined ? w.connector : c)), { cleared: false });
    assert.deepEqual([w.probes, w.ejects, w.audits.length], [0, 0, 0]);
  }
});

test("only a finished job: an idle printer, a cancelled job, a printing or an offline printer are left as they are", async () => {
  for (const st of [{ online: true, state: "standby" }, { online: true, state: "cancelled" }, { online: true, state: "printing" }, { online: true, state: "paused" }, { online: false, state: "complete" }]) {
    const w = world({ answers: [st] });
    assert.deepEqual(plain(await w.run(ON)), { cleared: false }, JSON.stringify(st));
    assert.equal(w.ejects, 0, JSON.stringify(st));
  }
  // A status that cannot be read says nothing: nothing is sent on a guess.
  const w = world({ answers: [new Error("no answer")] });
  assert.deepEqual(plain(await w.run(ON)), { cleared: false });
  assert.equal(w.ejects, 0);
});

test("a confirmation the printer does not take stops the print: its reason, and nothing recorded as cleared", async () => {
  const refused = world({ ejectFails: true });
  const r1 = plain(await refused.run(ON));
  assert.equal(r1.code, "plate_prompt_not_cleared");
  assert.match(r1.error, /^C5 Lime is holding a finished job, and SnapCon could not confirm its plate as clear \(no answer\)\./);
  assert.match(r1.error, /Eject/);
  assert.equal(refused.audits.length, 0);
  // Accepted, but the printer goes on reporting the finished job.
  const stuck = world({ answers: [{ online: true, state: "complete" }] });
  const r2 = plain(await stuck.run(ON));
  assert.equal(r2.code, "plate_prompt_not_cleared");
  assert.match(r2.error, /^C5 Lime still reports its finished job after SnapCon confirmed its plate as clear, so nothing was sent\./);
  assert.equal(stuck.ejects, 1, "it is not sent again and again");
  assert.ok(stuck.probes <= 22, "and it does not wait for ever: " + stuck.probes + " reads");
  assert.equal(stuck.audits.length, 0);
});

test("both routes that start a print for a person use it; an Upload alone and the queue never do", () => {
  const route = start => { const at = serverSrc.indexOf(start); assert.ok(at > 0, start); return serverSrc.slice(at, serverSrc.indexOf("\n}));", at) > 0 && serverSrc.indexOf("\n}));", at) < serverSrc.indexOf("\napp.", at + 10) ? serverSrc.indexOf("\n}));", at) : serverSrc.indexOf("\napp.", at + 10)); };
  const print = route('app.post("/api/print", requireRegular');
  // Print of a file sent now: an Upload alone, or a printer without the setting, is refused as before.
  assert.match(print, /if \(holds && !\(start && p\.clearPlateOnPrint === true\)\) return res\.status\(409\)\.json\(\{ error: holds, code: "printer_holds_job" \}\);/);
  // The prompt is answered last, after every other reason not to send, since it changes the printer.
  assert.ok(print.indexOf("const plan = await decideUpload(p, name);") < print.indexOf("await clearPlatePromptForPrint(p, c, heldStatus, actorFromReq(req), name);"));
  assert.match(print, /const cleared = await clearPlatePromptForPrint\(p, c, heldStatus, actorFromReq\(req\), name\);\s+if \(cleared\.error\) return res\.status\(409\)\.json\(\{ error: cleared\.error, code: cleared\.code \}\);\s+if \(!cleared\.cleared\) return res\.status\(409\)\.json\(\{ error: holds, code: "printer_holds_job" \}\);/);
  // Print of a file already on the printer (its own list, a Loaded file, Reprint).
  const printfile = route('app.post("/api/printfile", requireRegular');
  assert.match(printfile, /if \(p\.clearPlateOnPrint === true\) \{\s+const cleared = await clearPlatePromptForPrint\(p, c, null, actorFromReq\(req\), filename\);\s+if \(cleared\.error\) return res\.status\(409\)\.json\(\{ error: cleared\.error, code: cleared\.code \}\);/);
  assert.equal(serverSrc.split("clearPlatePromptForPrint(").length - 1, 3, "its definition and these two");
});

// ---- the setting ----
test("the setting is kept only when it is on, and only for a connector that has such a prompt", async () => {
  const start = serverSrc.indexOf("async function buildPrinterRecord(p, existing)");
  const save = async (row, capabilities) => {
    const ctx = vm.createContext({ CONNECTOR_TYPES: ["flashforge-creator5", "snapmaker-u1-klipper-ws"], DEFAULT_CONNECTOR_TYPE: "snapmaker-u1-klipper-ws", BRAND_EDITABLE_CONNECTOR: "klipper-moonraker", CFG: { groups: [] },
      resolvePrinterAddress: x => ({ url: String(x.url || "") }), getConnector: () => ({ brand: "FlashForge", capabilities }), sanitizeBrand: b => String(b || ""), newPrinterId: () => "id1", detectCrealityWebrtcCamera: async () => {} });
    vm.runInContext(serverSrc.slice(start, serverSrc.indexOf("\n}", start) + 2), ctx);
    return (await vm.runInContext("buildPrinterRecord", ctx)({ name: "C5", url: "http://x", connector: "flashforge-creator5", ...row }, undefined)).clearPlateOnPrint;
  };
  assert.equal(await save({ clearPlateOnPrint: true }, { plateClearPrompt: true }), true);
  assert.equal(await save({ clearPlateOnPrint: false }, { plateClearPrompt: true }), undefined, "off leaves no trace");
  assert.equal(await save({}, { plateClearPrompt: true }), undefined);
  assert.equal(await save({ clearPlateOnPrint: true }, {}), undefined, "a printer with no such prompt cannot have it on");
  assert.equal(await save({ clearPlateOnPrint: "true" }, { plateClearPrompt: true }), undefined, "only a real yes from the page");
});

test("only the Creator 5 has such a prompt to answer", () => {
  const { listConnectorTypes } = require("../connectors");
  const having = listConnectorTypes().filter(c => c.capabilities && c.capabilities.plateClearPrompt).map(c => c.type);
  assert.deepEqual(having, ["flashforge-creator5"]);
});

test("the fleet row says the setting is on, so the page can tell the person what Print will do", () => {
  assert.equal(serverSrc.split("...(p.clearPlateOnPrint === true ? { clearPlateOnPrint: true } : {})").length - 1, 2, "both fleet rows");
});

// ---- the page ----
test("Settings: the switch is offered only for a connector with such a prompt, and is saved with the row", () => {
  const row = appSrc.slice(appSrc.indexOf("function addPrinterRow("), appSrc.indexOf("\nfunction ", appSrc.indexOf("function addPrinterRow(") + 10));
  assert.match(row, /<div class="clearplate-wrap" style="margin-bottom:10px">`\+\s+switchHtml\("pclearplate-"\+uid,opts\.clearPlateOnPrint===true,t\("settings\.printers\.clear_plate_on_print_label"\),t\("settings\.printers\.clear_plate_on_print_desc"\),false,"settings\.printers\.clear_plate_on_print_label","settings\.printers\.clear_plate_on_print_desc"\)/);
  assert.match(row, /const hasPrompt=!!caps\.plateClearPrompt;\s+row\.querySelector\("\.clearplate-wrap"\)\.style\.display=hasPrompt\?"":"none";\s+if\(!hasPrompt\) row\.querySelector\('\[id\^="pclearplate-"\]'\)\.checked=false;/);
  const gather = appSrc.slice(appSrc.indexOf("function gatherPrinters()"), appSrc.indexOf("\n}", appSrc.indexOf("function gatherPrinters()")));
  assert.match(gather, /clearPlateOnPrint:r\.querySelector\('\[id\^="pclearplate-"\]'\)\.checked\|\|undefined,/);
  // It counts as a change of the row, is carried to a duplicate, and is read from the saved settings.
  assert.equal(appSrc.split(`clearPlateOnPrint:row.querySelector('[id^="pclearplate-"]').checked,`).length - 1, 2);
  assert.match(appSrc, /clearPlateOnPrint:p\.clearPlateOnPrint,/);
});

test("the print options dialog says what starting the print will do, on a printer that waits with the setting on", () => {
  const page = (p) => {
    const h = makeHarness({ view: "regular" });
    const els = {};
    h.ctx.$ = id => els[id] || (els[id] = { id, innerHTML: "", textContent: "", className: "", title: "", disabled: false, style: {}, dataset: {},
      classList: { add() {}, remove() {}, contains: () => false, toggle() {} }, addEventListener() {}, querySelectorAll: () => [], querySelector: () => null });
    h.ctx.__p = p;
    h.run(`var FLEET=[__p], SELECTED=null, MAP=null, QP_PRINTER=null, QP_MODE=null, QP_QUEUED_NAME=null, QP_LOADED=true, QP_PREFS={}, QP_EXT_SELECTED=new Set(), QP_ASK_OPTIONS=false, QP_UPLOAD_JOB=null;`);
    h.run("openQuickPrintModal(__p.id, 'queued', 'Hognose.gcode.3mf', { loaded: false })");
    return h.ctx.$("qpNotice");
  };
  const base = { id: 35, name: "C5 Lime", online: true, state: "complete", filename: "Hognose.gcode.3mf", heads: [], forceDefaults: false, capabilities: { autoLevel: true, plateClearPrompt: true } };
  const shown = page({ ...base, clearPlateOnPrint: true });
  assert.deepEqual([shown.style.display, shown.textContent], ["", 'fleet.modal.quickprint.clears_plate_prompt {"printer":"C5 Lime"}']);
  for (const other of [{ ...base }, { ...base, clearPlateOnPrint: true, state: "standby" }, { ...base, clearPlateOnPrint: true, state: "cancelled" }, { ...base, clearPlateOnPrint: true, capabilities: { autoLevel: true } }]) {
    const n = page(other);
    assert.deepEqual([n.style.display, n.textContent], ["none", ""]);
  }
  const html = fs.readFileSync(path.join(ROOT, "public", "index.html"), "utf8");
  assert.match(html, /<div class="settings-help" id="qpNotice" style="display:none"><\/div>/);
});

// Seen on the owner's printer on 2026-12-25: Print with no file selected opens
// the list of the printer's own files, a dialog of its own with its own Print
// button, and that dialog said nothing about the plate.
test("the list of the printer's own files says it too, since its Print confirms the plate as well", () => {
  const page = (p) => {
    const h = makeHarness({ view: "regular" });
    const els = {};
    h.ctx.$ = id => els[id] || (els[id] = { id, innerHTML: "", textContent: "", value: "", className: "", title: "", hidden: false, disabled: false, style: {}, dataset: {},
      classList: { add() {}, remove() {}, contains: () => false, toggle() {} }, addEventListener() {}, querySelectorAll: () => [], querySelector: () => null });
    h.ctx.__p = p;
    h.ctx.getJSON = async () => ({ files: [] });
    h.run(`var FLEET=[__p], PFILE_PRINTER=null, PFILE_SELECTED=null, PFILE_META=null, PFILE_MAP={}, PFILE_FILES=[], PFILE_PREFS={};`);
    h.run("openPrinterFiles(__p.id)");
    return h.ctx.$("pfileNotice");
  };
  const base = { id: 35, name: "C5 A", online: true, state: "complete", filename: "Part.gcode.3mf", heads: [], forceDefaults: false, capabilities: { autoLevel: true, plateClearPrompt: true } };
  const shown = page({ ...base, clearPlateOnPrint: true });
  assert.deepEqual([shown.style.display, shown.textContent], ["", 'fleet.modal.quickprint.clears_plate_prompt {"printer":"C5 A"}']);
  for (const other of [{ ...base }, { ...base, clearPlateOnPrint: true, state: "standby" }, { ...base, clearPlateOnPrint: true, state: "cancelled" }, { ...base, clearPlateOnPrint: true, capabilities: { autoLevel: true } }]) {
    const n = page(other);
    assert.deepEqual([n.style.display, n.textContent], ["none", ""]);
  }
  const html = fs.readFileSync(path.join(ROOT, "public", "index.html"), "utf8");
  assert.match(html, /<div class="settings-help" id="pfileNotice" style="display:none"><\/div>\s+<div class="pfile-body">/, "above the file list, under the dialog's title");
});

test("the three texts exist in both bundled languages", () => {
  for (const loc of ["en", "es"]) {
    const s = JSON.parse(fs.readFileSync(path.join(ROOT, "locales-default", loc + ".json"), "utf8"));
    assert.ok(s.settings.printers.clear_plate_on_print_label, loc);
    assert.ok(s.settings.printers.clear_plate_on_print_desc, loc);
    assert.ok(s.fleet.modal.quickprint.clears_plate_prompt.includes("{printer}"), loc);
  }
});
