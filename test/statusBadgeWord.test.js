// test/statusBadgeWord.test.js — the status badge for a state the page has no
// badge of its own for.
//
// statusColorText() ended with "Idle" for every state it did not list. A
// FlashForge Creator 5 reports "downloading" while it receives a file,
// "unzipping" while it opens a .3mf and "loading" on its filament screen; a
// FlashForge that is "busy" is passed on as that. All of them read "Idle", on
// a printer the server itself would not send a queued job to.
//
// The owner (2026-12-11): "If the printer report a status that we dont have a
// buble for it and its only status, show it (as user probably look on the card
// to see what is the status)". So: "Idle" only for a printer that reports idle
// or standby; any other word is shown as the printer gave it, tidied.
//
// The cards are built by the real builders (test/helpers/cardHarness.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { makeHarness, appSrc } = require("./helpers/cardHarness");

const printer = (state, o = {}) => ({
  id: 34, name: "C5 Mint", brand: "FlashForge", url: "http://192.0.2.34", online: true, state,
  filename: "", progress: 0, elapsed: null, heads: [], capabilities: {}, ...o,
});
const badge = (h, p) => { h.ctx.__p = p; return JSON.parse(JSON.stringify(h.run("statusColorText(__p)"))); };
// The badge's words in a built card or list row.
const badgeText = html => (/<span class="status-badge[^>]*>(?:<span class="cc-dot"[^>]*><\/span>)?([^<]*)<\/span>/.exec(html) || [])[1];
const IDLE = { statusColor: "var(--st-idle, var(--ok))", statusTxt: "printer_status.idle" };

test("Idle is said only of a printer that reports idle or standby", () => {
  const h = makeHarness();
  assert.deepEqual(badge(h, printer("standby")), IDLE);
  assert.deepEqual(badge(h, printer("idle")), IDLE);
  for (const state of ["downloading", "unzipping", "loading", "busy", "unknown", "", undefined, "startup"]) {
    assert.notEqual(badge(h, printer(state)).statusTxt, "printer_status.idle", JSON.stringify(state) + " is not Idle");
  }
});

test("a state with no badge of its own is shown as the printer's own word, tidied, in the working colour", () => {
  const h = makeHarness();
  const word = state => badge(h, printer(state));
  assert.deepEqual(word("downloading"), { statusColor: "var(--busy)", statusTxt: "Downloading" });
  assert.deepEqual(word("unzipping"), { statusColor: "var(--busy)", statusTxt: "Unzipping" });
  assert.deepEqual(word("loading"), { statusColor: "var(--busy)", statusTxt: "Loading" });
  assert.deepEqual(word("busy"), { statusColor: "var(--busy)", statusTxt: "Busy" });
  // Underscores and capitals are the printer's way of writing, not ours.
  assert.equal(word("calibrate_doing").statusTxt, "Calibrate doing");
  assert.equal(word("HEATING-UP").statusTxt, "Heating up");
  assert.equal(word("  ").statusTxt, "printer_status.unknown");
});

test("no word at all, or SnapCon's own placeholder, reads Unknown", () => {
  const h = makeHarness();
  for (const state of ["unknown", "", undefined, null, 7, {}]) {
    assert.deepEqual(badge(h, printer(state)), { statusColor: "var(--busy)", statusTxt: "printer_status.unknown" }, JSON.stringify(state));
  }
});

test("every state that has a badge keeps it, and Loaded keeps its place over Idle, Complete and Cancelled", () => {
  const h = makeHarness();
  const txt = (state, o) => badge(h, printer(state, o)).statusTxt;
  assert.equal(txt("printing"), "printer_status.printing");
  assert.equal(txt("paused"), "printer_status.paused");
  assert.equal(txt("error"), "printer_status.error");
  assert.equal(txt("maintenance"), "printer_status.maintenance");
  assert.equal(txt("complete"), "printer_status.complete");
  assert.equal(txt("cancelled"), "printer_status.cancelled");
  assert.equal(txt("updating"), "printer_status.updating");
  assert.equal(txt("rebooting"), "printer_status.rebooting");
  assert.equal(txt("downloading", { online: false }), "printer_status.offline");
  const loaded = { queuedFile: { name: "a.3mf", status: "ready" } };
  for (const state of ["standby", "idle", "complete", "cancelled"]) assert.equal(txt(state, loaded), "printer_status.loaded", state);
  for (const state of ["printing", "paused", "error", "maintenance"]) assert.notEqual(txt(state, loaded), "printer_status.loaded", state);
});

test("the printer's word wins over Loaded: a card that says Loaded invites Print on a printer doing something else", () => {
  const h = makeHarness();
  assert.equal(badge(h, printer("downloading", { queuedFile: { name: "a.3mf", status: "ready" } })).statusTxt, "Downloading");
});

test("the word comes from the printer: only letters, digits and spaces of it are shown, and it is kept short", () => {
  const h = makeHarness();
  const hostile = badge(h, printer('<img src=x onerror="alert(1)">'));
  assert.doesNotMatch(hostile.statusTxt, /[<>"'=&()]/);
  assert.match(hostile.statusTxt, /^Img src x onerror/);
  const long = badge(h, printer("waiting_for_the_operator_to_close_the_front_door"));
  assert.equal(long.statusTxt, "Waiting for the operator…");
  assert.ok(long.statusTxt.length <= 25);
  assert.equal(long.statusTitle, "Waiting for the operator to close the front door", "the whole word, for the tooltip");
  assert.equal("statusTitle" in badge(h, printer("downloading")), false, "no tooltip where nothing was cut");
  // Other alphabets are letters too.
  assert.equal(badge(h, printer("正在下载")).statusTxt, "正在下载");
});

test("the badge says so on every kind of card and in the list, and what is inserted is escaped", () => {
  const p = printer("downloading");
  for (const [name, opts] of [["Full, classic", { view: "regular" }], ["Full, new layout", { view: "regular", layout: "v2" }], ["Compact", { view: "compact" }], ["Camera", { view: "camera" }]]) {
    assert.equal(badgeText(makeHarness(opts).card(p)), "Downloading", name);
  }
  assert.equal(badgeText(makeHarness({ view: "list" }).listRow(p)), "Downloading", "List");
  // The two places that inserted the badge's words as they came now escape them.
  assert.equal(appSrc.split('style="--status-color:${statusColor}">${statusTxt}</span>').length - 1, 0);
  assert.equal(appSrc.split('style="--status-color:${statusColor}">${esc(statusTxt)}</span>').length - 1, 2);
});

test("a word that had to be cut is whole in the badge's tooltip, where the badge is not a drag handle", () => {
  const p = printer("waiting_for_the_operator_to_close_the_front_door");
  const list = makeHarness({ view: "list" }).listRow(p);
  assert.match(list, /<span class="status-badge" title="Waiting for the operator to close the front door" style=/);
  const card = makeHarness({ view: "regular" }).card(p);
  assert.match(card, /title="Waiting for the operator to close the front door"/);
  // A printer whose word fits has no such attribute: the cards are as they were.
  assert.doesNotMatch(makeHarness({ view: "list" }).listRow(printer("standby")), /<span class="status-badge" title=/);
});

test("searching for idle no longer finds a printer that is doing something; its own word still finds it", () => {
  const h = makeHarness();
  const found = (state, q) => { h.ctx.__p = printer(state); h.ctx.__q = q; return h.run("matchesFleetQuery(__p, __q)"); };
  assert.equal(found("standby", "idle"), true);
  assert.equal(found("downloading", "idle"), false);
  assert.equal(found("downloading", "downloading"), true);
  assert.equal(found("complete", "complete"), true);
  assert.equal(found("complete", "idle"), false, "as before");
});
