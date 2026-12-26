// test/uiRefreshSwitch.test.js — the design is always on (2026.12.0).
//
// What began as the "design refresh" preview, switched on per browser in
// Settings > View, is SnapCon's regular design since 2026.12.0 (owner,
// 2026-12-01: "disable the preview option, make new day and night as the
// regular day and night"). <html> carries the class ui-refresh in the page
// itself, no setting, stored value or address parameter switches it off, and
// every rule in refresh.css is still scoped to the class. The first-paint
// script decides only the theme, as it always did.
// (The file keeps its name; it used to test the switch.)
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(ROOT, "public", "index.html"), "utf8");
const appSrc = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
const css = fs.readFileSync(path.join(ROOT, "public", "refresh.css"), "utf8");

const headScript = (() => {
  const head = html.slice(0, html.indexOf("</head>"));
  const m = /<script>([\s\S]*?)<\/script>/.exec(head);
  assert.ok(m, "first-paint script in <head>");
  return { src: m[1], at: m.index };
})();

function firstPaint({ stored = {}, search = "", storageThrows = false, prefersLight = false } = {}) {
  const classes = new Set(["ui-refresh"]), attrs = {};   // the class is in the page's own markup
  const sandbox = {
    URLSearchParams,
    location: { search },
    localStorage: { getItem: k => { if (storageThrows) throw new Error("blocked"); return k in stored ? stored[k] : null; } },
    window: { matchMedia: () => ({ matches: prefersLight }) },
    document: { documentElement: { setAttribute: (k, v) => { attrs[k] = v; }, classList: { add: c => classes.add(c), remove: c => classes.delete(c), toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } } },
  };
  vm.runInNewContext(headScript.src, sandbox);
  return { design: classes.has("ui-refresh"), theme: attrs["data-theme"] };
}

test("the page itself carries the design's class, and the stylesheets load in the order the design needs", () => {
  assert.match(html, /<html lang="en" class="ui-refresh" data-theme="dark">/);
  assert.ok(html.indexOf('href="/style.css"') < html.indexOf('href="/refresh.css"'), "refresh.css loads after style.css");
  assert.ok(headScript.at < html.indexOf('<link rel="stylesheet"'), "the theme is decided before any stylesheet loads");
});

test("nothing switches the design off: not a stored choice, not the address, not blocked storage", () => {
  assert.equal(firstPaint().design, true);
  assert.equal(firstPaint({ stored: { "snapcon-ui": "classic" } }).design, true, "a browser that had chosen classic");
  assert.equal(firstPaint({ search: "?ui=classic" }).design, true);
  assert.equal(firstPaint({ storageThrows: true }).design, true);
  assert.doesNotMatch(html + appSrc, /snapcon-ui"|[?&]ui=|setUiRefresh|uiRefreshCard|applyUiRefresh|syncUiRefreshSwitch/);
  // The code's one question about the design reads the class, which is always there.
  assert.match(appSrc, /^function uiRefresh\(\)\{ return document\.documentElement\.classList\.contains\("ui-refresh"\); \}$/m);
});

test("the theme is decided as it always was: this browser's choice, else the system's", () => {
  assert.equal(firstPaint({ stored: { "snapcon-theme": "light" } }).theme, "light");
  assert.equal(firstPaint({ stored: { "snapcon-theme": "dark" } }).theme, "dark");
  assert.equal(firstPaint({ prefersLight: true }).theme, "light");
  assert.equal(firstPaint().theme, "dark");
  assert.equal(firstPaint({ stored: { "snapcon-theme": "awareness" }, prefersLight: true }).theme, "light", "an unknown stored theme follows the system");
  assert.deepEqual(firstPaint({ storageThrows: true, prefersLight: true }), { design: true, theme: "light" });
});

test("Settings > View has no design switch, and its texts are not shown anywhere", () => {
  const tab = html.slice(html.indexOf('id="tab-prefs"'));
  assert.doesNotMatch(tab, /ui_refresh_label|ui_refresh_desc|Design refresh/);
  assert.doesNotMatch(appSrc, /ui_refresh_label|ui_refresh_desc/);
});

test("every rule in refresh.css is scoped under html.ui-refresh", () => {
  // Comments out, then every selector list before a "{" (at-rules aside,
  // whose inner rules are checked the same way).
  const body = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const selectors = [];
  const re = /([^{}]+)\{/g; let m;
  while ((m = re.exec(body))) {
    const sel = m[1].trim();
    if (!sel || sel.startsWith("@") || /^(from|to|\d+%)(\s*,\s*(from|to|\d+%))*$/.test(sel)) continue;
    // Split on top-level commas only: :is(a, b) is one selector.
    let depth = 0, cur = "";
    for (const ch of sel) { if (ch === "(") depth++; if (ch === ")") depth--; if (ch === "," && depth === 0) { selectors.push(cur.trim()); cur = ""; } else cur += ch; }
    selectors.push(cur.trim());
  }
  for (const s of selectors) assert.match(s, /^html\.ui-refresh\b/, "unscoped selector: " + s);
});
