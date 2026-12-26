"use strict";
// notifyTick's memory of each printer (NOTIFY_STATE) and the "SnapCon started
// this print" flag (ROUTE_STARTED_PRINT) are kept per printer id.
//
// Before: both were keyed by the printer's url. Printers with no url (a
// hand-written or virtual printer set up with ip/port only) all shared the key
// `undefined`, and two printers at one address shared theirs: each read and
// overwrote the other's last state, so one printer's start was recorded again
// on every poll, and a start made in SnapCon on one printer hid a start made
// at another printer's own screen.
//
// The real notifyTick from server.js runs here, with its collaborators stubbed.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const serverSrc = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
const tickSrc = serverSrc.slice(serverSrc.indexOf("async function notifyTick("), serverSrc.indexOf("setInterval(notifyTick"));

function harness(printers) {
  const readings = new Map();   // printer id -> the state its next probe reports
  const audits = [];
  const env = {
    console: { log() {} },
    CFG: { notifications: {} },
    PRINTERS: printers,
    NOTIFY_STATE: new Map(),
    ROUTE_STARTED_PRINT: new Set(),
    DEFAULT_MILESTONES: [25, 50, 75],
    probeCached: async p => ({ online: true, filename: "part.gcode", progress: 0, ...readings.get(p.id) }),
    utilization: { beginTick() {}, observe() {}, endTick() {} },
    queueIdleWatchOffline() {},
    watchQueuePrinting() {},
    queueStore: { getPrinterState: () => ({}), applyObserved() {}, setReconciliationPending() {} },
    QueueEngine: {},
    auditLog: { log: e => { audits.push(e.event + ":" + e.printerId); return 1; } },
    library: { recordPrintStart() {}, recordPrintOutcome() {} },
    printEnergyEstimate: () => null,
    sendEventNotification: async () => {}
  };
  vm.createContext(env);
  vm.runInContext(tickSrc, env);
  return {
    env, audits,
    async tick(states) {
      for (const [id, state] of Object.entries(states)) readings.set(id, { state });
      await env.notifyTick();
    }
  };
}

// The two shapes that shared a key: no url at all, and one address twice.
const SHAPES = {
  "no url": [{ id: "pA", name: "A" }, { id: "pB", name: "B" }],
  "the same url": [{ id: "pA", name: "A", url: "http://192.0.2.10" }, { id: "pB", name: "B", url: "http://192.0.2.10" }]
};

for (const [shape, printers] of Object.entries(SHAPES)) {
  test(`two printers with ${shape}: one printer's start is recorded once, however long the other stays idle`, async () => {
    const h = harness(printers);
    await h.tick({ pA: "standby", pB: "standby" });   // first sight: nothing recorded
    await h.tick({ pA: "printing", pB: "standby" });
    await h.tick({ pA: "printing", pB: "standby" });
    await h.tick({ pA: "printing", pB: "standby" });
    assert.deepEqual(h.audits, ["print-started:pA"]);
  });

  test(`two printers with ${shape}: a start made in SnapCon on one does not hide a start at the other's own screen`, async () => {
    const h = harness(printers);
    await h.tick({ pA: "standby", pB: "standby" });
    h.env.ROUTE_STARTED_PRINT.add("pB");   // what /api/print does for B, which audits that start itself
    await h.tick({ pA: "printing", pB: "printing" });
    assert.deepEqual(h.audits, ["print-started:pA"], "A's start is recorded; B's is not recorded a second time");
    assert.equal(h.env.ROUTE_STARTED_PRINT.size, 0, "B's flag is used up by B");
  });

  test(`two printers with ${shape}: each printer's completion is recorded for that printer`, async () => {
    const h = harness(printers);
    await h.tick({ pA: "printing", pB: "printing" });
    await h.tick({ pA: "complete", pB: "printing" });
    await h.tick({ pA: "complete", pB: "complete" });
    assert.deepEqual(h.audits, ["print-completed:pA", "print-completed:pB"]);
  });
}

test("the three places that start a print mark it by printer id", () => {
  assert.equal((serverSrc.match(/ROUTE_STARTED_PRINT\.add\(p\.id\)/g) || []).length, 3);
  assert.doesNotMatch(serverSrc, /(ROUTE_STARTED_PRINT|NOTIFY_STATE)\.\w+\(p\.url/);
});
