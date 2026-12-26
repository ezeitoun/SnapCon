// Phone and tablet layout (owner, 2026-11-30; review pictures in the
// 2026-11-30 phone review). The layout answers to the width of the screen,
// never to the make of the device. These pin the rules; how they look was
// checked in a browser at 390, 360 and 768 px.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const pub = path.join(__dirname, "..", "public");
const read = f => fs.readFileSync(path.join(pub, f), "utf8");
const css = read("style.css"), html = read("index.html"), app = read("app.js");

// The body of the @media block that starts with the given comment marker.
function block(marker) {
  const i = css.indexOf(marker);
  assert.ok(i > 0, "marker: " + marker);
  const open = css.indexOf("{", css.indexOf("@media", i));
  let depth = 1, k = open + 1;
  for (; depth > 0 && k < css.length; k++) { if (css[k] === "{") depth++; else if (css[k] === "}") depth--; }
  return { query: css.slice(css.indexOf("@media", i), open).trim(), body: css.slice(open + 1, k - 1) };
}

test("phone: the status filters are one row that scrolls sideways, with the selection actions on a row below", () => {
  const b = block("/* PHONE: status filters in one row */");
  assert.equal(b.query, "@media (max-width:720px)");
  assert.match(b.body, /\.camtabs\{[^}]*flex:1 1 100%;[^}]*flex-wrap:nowrap;[^}]*overflow-x:auto;/);
  assert.match(b.body, /\.camtabs > \*\{flex:none;\}/);
  assert.match(b.body, /\.camtabs button\{white-space:nowrap;\}/);
  assert.match(b.body, /\.cambar-actions\{[^}]*flex:1 1 100%;[^}]*margin-left:0;/);
  // The faded end says there is more to the side.
  assert.match(b.body, /\.camtabs\{[^}]*mask-image:linear-gradient\(to right,#000 calc\(100% - 24px\),transparent\);/);
});

test("phone: Settings' tabs scroll sideways inside their own strip, and the chosen tab is brought into view", () => {
  const b = block("/* PHONE: Settings tabs scroll in their strip */");
  assert.equal(b.query, "@media (max-width:720px)");
  assert.match(b.body, /\.set-tabs\{[^}]*overflow-x:auto;[^}]*mask-image:/);
  assert.match(b.body, /\.set-tab\{flex:none; white-space:nowrap;\}/);
  const i = app.indexOf("function showSetTab(");
  const fn = app.slice(i, app.indexOf("\n}\n", i));
  assert.match(fn, /document\.querySelector\("\.set-tab\.active"\)\?\.scrollIntoView\(\{ block:"nearest", inline:"nearest" \}\);/);
});

test("phone: a printer's row in Settings gives the name the first line; type and state go on a second", () => {
  const b = block("/* PHONE: a printer row's name gets the first line */");
  assert.equal(b.query, "@media (max-width:520px)");
  assert.match(b.body, /\.prow-details summary\{flex-wrap:wrap; row-gap:4px;\}/);
  assert.match(b.body, /\.prow-suminfo\{min-width:55%;\}/);
  assert.match(b.body, /\.prow-sumbtns\{order:1;\}/);
  assert.match(b.body, /\.prow-model-badge\{order:2; margin-inline-start:57px;\}/);
  assert.match(b.body, /\.prow-conn-state\{order:2;\}/);
});

// List view on a phone (owner, 2026-11-30: "shows printer name, camera icon
// and layer; quite useless"): the table's ten columns do not fit, and its
// fixed layout squeezed seven of them to nothing. Each printer's row is laid
// out as a small block instead. The cells are placed by their position in the
// row, so the order of the columns is pinned here too.
test("phone: a List view row is a block of four lines, not ten squeezed columns", () => {
  const b = block("/* PHONE: List view rows as blocks */");
  assert.equal(b.query, "@media (max-width:720px)");
  assert.match(b.body, /\.fleet-list,\s*\.fleet-list tbody\{display:block;\}/);
  assert.match(b.body, /\.fleet-list colgroup,\s*\.fleet-list thead\{display:none;\}/);
  assert.match(b.body, /\.list-row\{display:grid;[^}]*grid-template-columns:32px minmax\(0,1fr\) auto 36px;/);
  assert.match(b.body, /grid-template-areas:\s*"chk printer status cam"\s*"chk file file file"\s*"chk progress layers layers"\s*"chk filament actions actions"\s*"chk tags tags tags";/);
  const area = { 1: "chk", 2: "printer", 3: "tags", 4: "file", 5: "status", 6: "cam", 7: "progress", 8: "layers", 9: "filament", 10: "actions" };
  for (const [n, name] of Object.entries(area)) assert.match(b.body, new RegExp("\\.list-row > td:nth-child\\(" + n + "\\)\\{[^}]*grid-area:" + name + ";"), name);
  // A printer without tags gives that line no height.
  assert.match(b.body, /\.list-row > td:nth-child\(3\):has\(> \.list-file-empty\)\{display:none;\}/);
  // The order the rule relies on: checkbox, printer, tags, file, status, camera, progress, layers, filament, actions.
  assert.match(app, /const LIST_TD_CLASS = \["list-th-chk","list-printer-cell","","","","list-th-cam","","list-layers-cell","",""\];/);
  const i = app.indexOf("function listHeadHtml(");
  const head = app.slice(i, app.indexOf("\n}\n", i));
  const order = ["list-th-chk", "col_printer", "field_tags", "col_file", "col_status", "list-th-cam", "col_progress", "col_layers", "filament_label", "col_actions"].map(k => head.indexOf(k));
  assert.ok(order.every(v => v > 0), "every column found: " + order);
  assert.deepEqual(order, [...order].sort((p, q) => p - q), "columns in the pinned order");
});

// Finger-sized controls and readable small text (review items 3 and 5).
// Phone widths and any touch screen get them; a mouse on a wide screen keeps
// the dense layout.
test("touch: controls a finger can hit, on a phone and on any touch screen", () => {
  const b = block("/* TOUCH: finger-sized controls */");
  assert.equal(b.query, "@media (max-width:720px), (pointer:coarse)");
  // Taller controls.
  assert.match(b.body, /\.camtabs button,\s*\.cambar select,\s*\.health-chip\{min-height:36px;\}/);
  assert.match(b.body, /\.pcard \.foot > \.btn-chip\{min-height:40px;\}/);
  assert.match(b.body, /body\.compact \.btn-chip\.cc-pill\{height:36px;\}/);
  assert.match(b.body, /body\.compact \.cc-more\{width:36px; height:36px;\}/);
  assert.match(b.body, /body\.compact \.cc-tile\{height:30px;[^}]*\}/);
  assert.match(b.body, /\.btn-chip\.icon-only\{width:38px; height:38px;\}/);
  assert.match(read("refresh.css"), /@media \(max-width:720px\), \(pointer:coarse\)\{\s*html\.ui-refresh body\.compact \.cc-tile\.rf-chip\{min-height:30px;\}\s*\}/);
  // Small icons and tick boxes keep their size; the area that takes the touch grows around them.
  assert.match(b.body, /\.pill-btn-sm\{position:relative;\}/);
  assert.match(b.body, /\.pill-btn-sm::after\{content:""; position:absolute; inset:-11px -7px;\}/);
  // The tick box grows by its label's own padding, taken back by a negative
  // margin so nothing moves. Nothing lies over the box itself: on an iPhone a
  // box under such a layer could be ticked but not unticked (owner, 2026-12-01).
  assert.match(b.body, /\.cam-select\{padding:11px 7px; margin:-2px -7px -11px;\}/);
  assert.match(b.body, /body\.compact \.cc-head \.cam-select\{margin:-11px -7px;\}/);
  assert.doesNotMatch(b.body, /\.cam-select::after/);
  // The icons move apart only where a card has the room for it.
  assert.match(css, /@media \(min-width:340px\) and \(max-width:720px\), \(min-width:340px\) and \(pointer:coarse\)\{\s*\.card-pills\{gap:14px;\}\s*\}/);
});

test("phone: no card text under 10.5px, and the main labels at 12px", () => {
  const b = block("/* PHONE: readable small text */");
  assert.equal(b.query, "@media (min-width:340px) and (max-width:720px)");
  const sizes = [...b.body.matchAll(/font-size:([\d.]+)px/g)].map(m => parseFloat(m[1]));
  assert.ok(sizes.length >= 10, "rules: " + sizes.length);
  assert.ok(Math.min(...sizes) >= 10.5, "smallest: " + Math.min(...sizes));
  for (const sel of [".v2-stat-label", ".v2-under-label", ".v2-file", ".afc-lane-hdr", ".cc-file", ".prog-file-name", ".list-progress-meta"])
    assert.match(b.body, new RegExp(sel.replace(".", "\\.") + "[^{]*\\{[^}]*font-size:12px"), sel);
  // The action buttons' labels are left alone: their row is fitted to the card's width step by step.
  assert.doesNotMatch(b.body, /\.foot[^{]*\{[^}]*font-size/);
});

// Owner, 2026-11-30: on a phone, scrolling should go from one printer to the
// next, not stop anywhere on the screen.
test("phone: scrolling the fleet comes to rest on a printer, or on the filters at the top", () => {
  const b = block("/* PHONE: scrolling rests on a printer */");
  assert.equal(b.query, "@media (max-width:720px)");
  assert.match(b.body, /#fleet-wrap\{scroll-snap-type:y mandatory;\}/);
  assert.match(b.body, /#camViewBar\{scroll-snap-align:start; scroll-margin-top:40px;\}/);
  assert.match(b.body, /\.fleet > \.pcard,\s*\.list-row\{scroll-snap-align:start; scroll-margin-top:8px;\}/);
  // No forced stop at every printer: a strong swipe may pass several.
  assert.doesNotMatch(b.body, /scroll-snap-stop/);
});

// iPhone (owner, 2026-12-01): the top bar with the menu button was out of
// sight and the filters were cut by the address bar. The page was as tall as
// the screen with the browser's bars hidden (100vh), so with the bars showing
// it was taller than what is visible, and scrolling the printers could slide
// the whole page up under the address bar.
test("phone browsers: the page is as tall as what is visible, and scrolling the printers never moves the page itself", () => {
  assert.match(css, /\.shell\{[^}]*height:100vh; height:100dvh;[^}]*\}/, "the visible height, with the old unit first for browsers without it");
  assert.match(css, /body\{[^}]*min-height:100vh; min-height:100dvh;/);
  assert.match(css, /#fleet-wrap\{[^}]*overscroll-behavior:contain;[^}]*\}/);
});

test("tablet held upright: two columns of cards, not one very wide one", () => {
  const b = block("/* TABLET UPRIGHT: two columns of cards */");
  assert.equal(b.query, "@media (min-width:640px) and (max-width:880px)");
  assert.match(b.body, /^\s*\.fleet\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\);\}\s*$/);
  // It comes after the rule it narrows.
  assert.ok(css.indexOf("/* TABLET UPRIGHT: two columns of cards */") > css.indexOf(".fleet{grid-template-columns:1fr;}"));
});

test("home screen: the page names a manifest and a touch icon, and both are real", () => {
  assert.match(html, /<link rel="manifest" href="\/manifest\.json" \/>/);
  assert.match(html, /<link rel="apple-touch-icon" href="\/snapcon-icon-180\.png" \/>/);
  assert.match(html, /<meta name="apple-mobile-web-app-capable" content="yes" \/>/);
  assert.match(html, /<meta name="mobile-web-app-capable" content="yes" \/>/);
  assert.match(html, /<meta name="apple-mobile-web-app-title" content="SnapCon" \/>/);
  assert.match(html, /<meta name="theme-color" content="#[0-9A-Fa-f]{6}" \/>/);
  const m = JSON.parse(read("manifest.json"));
  assert.equal(m.name, "SnapCon"); assert.equal(m.short_name, "SnapCon");
  assert.equal(m.start_url, "/"); assert.equal(m.scope, "/"); assert.equal(m.display, "standalone");
  assert.match(m.background_color, /^#[0-9A-Fa-f]{6}$/); assert.match(m.theme_color, /^#[0-9A-Fa-f]{6}$/);
  const size = f => { const b = fs.readFileSync(path.join(pub, f)); assert.equal(b.slice(1, 4).toString(), "PNG", f); return b.readUInt32BE(16) + "x" + b.readUInt32BE(20); };
  assert.ok(m.icons.length >= 3);
  for (const ic of m.icons) { assert.equal(ic.type, "image/png"); assert.equal(size(ic.src.replace(/^\//, "")), ic.sizes, ic.src); }
  assert.ok(m.icons.some(ic => ic.sizes === "192x192") && m.icons.some(ic => ic.sizes === "512x512"));
  assert.ok(m.icons.some(ic => ic.purpose === "maskable"), "an icon Android may crop to its own shape");
  assert.equal(size("snapcon-icon-180.png"), "180x180");
  // The touch icon has no see-through corners: iOS would show them black.
  const b = fs.readFileSync(path.join(pub, "snapcon-icon-180.png"));
  assert.equal(b[25], 2, "colour type RGB, no alpha");
});
