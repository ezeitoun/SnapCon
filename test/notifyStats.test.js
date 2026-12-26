"use strict";
// Settings > Notifications shows how many printer notifications reached
// Telegram and how many failed. Before, only a failure was logged and a send
// that worked left no trace, so a failure rate could not be worked out.
//
// The counting code and sendEventNotification are the real ones from
// server.js, run with the three providers stubbed.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..");
const serverSrc = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
const { redactUrls } = require("../webhookNotify");

function harness(outcomes) {
  const from = serverSrc.indexOf("const NOTIFY_STATS_SINCE = Date.now();");
  const to = serverSrc.indexOf("// ---- Notification watcher ----", from);
  assert.ok(from > 0 && to > from, "the counting code and sendEventNotification");
  const logs = [];
  const send = name => async () => { const o = outcomes[name]; if (o instanceof Error) throw o; };
  const env = {
    Date, console: { log: l => logs.push(l) }, redactUrls,
    CFG: { notifications: { ntfyEnabled: true, ntfyTopic: "t", telegramEnabled: true, webhookEnabled: true, webhookUrl: "u" } },
    eventMessage: () => "Print complete", getSnapshot: async () => null, lanAddr: () => "192.0.2.1:4545",
    sendNtfy: send("ntfy"), sendTelegram: send("telegram"), sendWebhook: send("webhook")
  };
  vm.createContext(env);
  vm.runInContext(serverSrc.slice(from, to).replace(/^const /gm, "var "), env);
  return { env, logs, notify: () => env.sendEventNotification(0, { name: "U1 Navy" }, "complete", {}) };
}

test("each provider's sends are counted: one that worked as sent, one that did not as failed", async () => {
  const h = harness({ telegram: new Error("fetch failed") });
  await h.notify();
  await h.notify();
  const s = h.env.notifyStats();
  assert.equal(typeof s.since, "number");
  assert.deepEqual({ ...s.providers.ntfy }, { sent: 2, failed: 0, lastFailureAt: null, lastFailure: null });
  assert.equal(s.providers.telegram.sent, 0);
  assert.equal(s.providers.telegram.failed, 2);
  assert.equal(s.providers.telegram.lastFailure, "fetch failed");
  assert.equal(typeof s.providers.telegram.lastFailureAt, "number");
  assert.equal(s.providers.webhook.sent, 2);
});

test("counting changes nothing else: the log line and the all-providers-failed error read as before", async () => {
  const one = harness({ telegram: new Error("Telegram 400: IMAGE_PROCESS_FAILED") });
  await one.notify();   // a partial failure is logged, not thrown
  assert.deepEqual(one.logs, ["notify: U1 Navy: Telegram: Telegram 400: IMAGE_PROCESS_FAILED"]);

  const all = harness({ ntfy: new Error("down"), telegram: new Error("fetch failed"), webhook: new Error("refused") });
  await assert.rejects(all.notify(), { message: "ntfy.sh: down" });
  assert.deepEqual(all.logs, ["notify: U1 Navy: ntfy.sh: down; Telegram: fetch failed; Webhook: refused"]);
  const s = all.env.notifyStats().providers;
  assert.deepEqual([s.ntfy.failed, s.telegram.failed, s.webhook.failed], [1, 1, 1]);
});

test("a failure's text is kept without any address, and bounded", async () => {
  const h = harness({ telegram: new Error("could not reach https://api.telegram.org/bot123456:SECRET/sendPhoto " + "x".repeat(400)) });
  await h.notify();
  const f = h.env.notifyStats().providers.telegram.lastFailure;
  assert.doesNotMatch(f, /SECRET|api\.telegram\.org/);
  assert.ok(f.length <= 160);
});

test("a provider that is switched off is not counted at all", async () => {
  const h = harness({});
  h.env.CFG.notifications.telegramEnabled = false;
  await h.notify();
  assert.equal(h.env.notifyStats().providers.telegram, undefined);
});

test("the counts are read by an Admin only", () => {
  assert.match(serverSrc, /app\.get\("\/api\/notify-stats", requireAdmin, /);
});

test("the Telegram box has the line, hidden until there is something to show, with its texts in both languages", () => {
  const html = fs.readFileSync(path.join(ROOT, "public", "index.html"), "utf8");
  const body = html.slice(html.indexOf('id="telegramBody"'), html.indexOf('id="webhookEnabled"'));
  assert.match(body, /<div class="settings-help" id="ntfTelegramStats" hidden><\/div>/);
  const keys = ["stats_none", "stats_line", "stats_last_failure"];
  const placeholders = s => (s.match(/\{\w+\}/g) || []).sort().join();
  const en = require("../locales-default/en.json").settings.notif, es = require("../locales-default/es.json").settings.notif;
  for (const k of keys) {
    assert.ok(en[k] && es[k], k);
    assert.equal(placeholders(es[k]), placeholders(en[k]), k + ": the same values in both");
  }
  const app = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
  for (const k of keys) assert.ok(app.includes('"settings.notif.' + k + '"'), k + " is used by the page");
});
