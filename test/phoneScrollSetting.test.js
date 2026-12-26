// Settings > View > "Phones": how scrolling the printers behaves on a phone
// (owner, 2026-11-30). Kept in this browser, like the Cameras box, because it
// is about the device in the hand:
//   printer (default)  a scroll comes to rest on a printer
//   step               one printer for each swipe
//   free               ordinary scrolling
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("node:vm");
const ROOT = path.join(__dirname, "..");
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8");
const appSrc = read("public/app.js"), html = read("public/index.html"), css = read("public/style.css");
function fn(name) { const at = appSrc.search(new RegExp("^function " + name + "\\(", "m")); assert.ok(at >= 0, name); return appSrc.slice(at, appSrc.indexOf("\n}\n", at) + 3); }

function page(stored, { throws = false } = {}) {
  const attrs = {};
  const ctx = vm.createContext({ attrs, localStorage: { getItem: k => { if (throws) throw new Error("blocked"); return k in stored ? stored[k] : null; } },
    document: { documentElement: { setAttribute: (k, v) => { attrs[k] = v; } } } });
  vm.runInContext('var PHONE_SCROLL=["printer","step","free"];\n' + fn("phoneScrollPref") + fn("applyPhoneScroll"), ctx);
  return { attrs, run: code => vm.runInContext(code, ctx) };
}

test("the choice: resting on a printer unless this browser chose otherwise; anything unknown is the default", () => {
  assert.equal(page({}).run("phoneScrollPref()"), "printer");
  assert.equal(page({ "snapcon-phone-scroll": "step" }).run("phoneScrollPref()"), "step");
  assert.equal(page({ "snapcon-phone-scroll": "free" }).run("phoneScrollPref()"), "free");
  assert.equal(page({ "snapcon-phone-scroll": "sideways" }).run("phoneScrollPref()"), "printer");
  assert.equal(page({}, { throws: true }).run("phoneScrollPref()"), "printer", "storage blocked");
});

test("the choice is put on the page for the styles to read, at load and after a change", () => {
  const p = page({ "snapcon-phone-scroll": "free" });
  p.run("applyPhoneScroll()");
  assert.equal(p.attrs["data-phone-scroll"], "free");
  assert.match(appSrc, /^applyPhoneScroll\(\);$/m, "called when the page's code loads");
  const save = fn("savePhoneCard");
  assert.match(save, /localStorage\.setItem\("snapcon-phone-scroll",\$\("setPhoneScroll"\)\.value\);/);
  assert.match(save, /applyPhoneScroll\(\);/);
  assert.match(appSrc, /if\(e\.target&&\["setPhoneScroll","setPhoneView"\]\.includes\(e\.target\.id\)\) savePhoneCard\(\);/);
  assert.match(fn("showSetTab"), /if\(name==="prefs"\)\{? ?syncPaxxCard\(\); syncPhoneCard\(\);/);
});

test("the styles: free switches the resting off, step stops at each printer; phone widths only", () => {
  const i = css.indexOf("/* PHONE: the scrolling chosen in Settings */");
  assert.ok(i > 0);
  const open = css.indexOf("{", css.indexOf("@media", i));
  assert.equal(css.slice(css.indexOf("@media", i), open).trim(), "@media (max-width:720px)");
  const body = css.slice(open, css.indexOf("\n  }\n", open));
  assert.match(body, /html\[data-phone-scroll="free"\] #fleet-wrap\{scroll-snap-type:none;\}/);
  assert.match(body, /html\[data-phone-scroll="step"\] \.fleet > \.pcard,\s*html\[data-phone-scroll="step"\] \.list-row\{scroll-snap-stop:always;\}/);
  // The box itself is for phones. It is hidden on a wide screen unless the
  // device is a phone (a phone held sideways is wider than 720px, and its
  // owner still looks for the box there: owner's iPhone run, 2026-12-01).
  assert.match(css, /@media \(min-width:721px\)\{\s*html:not\(\.phone-device\) #phoneCard\{display:none;\}\s*\}/);
});

test("the box: a labelled list of three choices with its explanation, in both languages", () => {
  const m = html.match(/<div class="setcard" id="phoneCard">[\s\S]*?\n      <\/div>/);
  assert.ok(m, "the box");
  assert.match(m[0], /<div class="fl" data-i18n="settings\.view\.phone_title">/);
  assert.match(m[0], /<label class="fl" for="setPhoneScroll"[^>]*data-i18n="settings\.view\.phone_scroll_label">/);
  const values = [...m[0].matchAll(/<option value="([a-z]+)" data-i18n="settings\.view\.phone_scroll_([a-z]+)">/g)].map(x => x[1] + ":" + x[2]);
  assert.deepEqual(values, ["printer:printer", "step:step", "free:free"]);
  assert.match(m[0], /class="settings-help" data-i18n="settings\.view\.phone_scroll_help"/);
  for (const loc of ["en", "es"]) {
    const v = JSON.parse(read(`locales-default/${loc}.json`)).settings.view;
    for (const k of ["phone_title", "phone_help_upright", "phone_scroll_label", "phone_scroll_printer", "phone_scroll_step", "phone_scroll_free", "phone_scroll_help"]) assert.ok(v[k], `${loc} ${k}`);
  }
});

// The view a phone opens with (owner, 2026-11-30). The general "Default view to
// launch" is one setting for every screen; a phone may want another (Compact
// on the phone, Full on the desk). This phone's own choice wins on a
// phone-width screen only; without one, the general default applies as before.
function viewPage(stored, phone) {
  const ctx = vm.createContext({ localStorage: { getItem: k => (k in stored ? stored[k] : null) }, window: { matchMedia: q => ({ matches: phone && q === "(max-width:720px)" }) } });
  vm.runInContext('var PHONE_VIEWS=["regular","compact","camera","list"];\n' + fn("phoneViewPref") + fn("isPhoneWidth") + fn("launchViewFor"), ctx);
  return code => vm.runInContext(code, ctx);
}

test("the view to open with: this phone's own choice on a phone, the general default otherwise", () => {
  assert.equal(viewPage({ "snapcon-phone-view": "compact" }, true)('launchViewFor("regular")'), "compact");
  assert.equal(viewPage({ "snapcon-phone-view": "compact" }, false)('launchViewFor("regular")'), "regular", "a wide screen ignores it");
  assert.equal(viewPage({}, true)('launchViewFor("camera")'), "camera", "no choice made: the general default");
  assert.equal(viewPage({ "snapcon-phone-view": "printfarm" }, true)('launchViewFor("list")'), "list", "not a phone view: ignored");
  assert.equal(viewPage({ "snapcon-phone-view": "list" }, true)('launchViewFor("printfarm")'), "list");
  assert.equal(viewPage({}, true)('launchViewFor("printfarm")'), "printfarm", "the general default is passed on untouched");
  // The start-up code asks it.
  assert.match(appSrc, /const launch=launchViewFor\(\$\("setDefaultView"\)\.value\);\n\s+if\(launch==="printfarm" && QUEUE_MANAGEMENT_ENABLED\)\{ openQueueDashboard\(\); \}\n\s+else \{ VIEW_MODE=\(launch==="printfarm"\)\?"regular":launch; applyViewMode\(\); \}/);
});

test("the box offers the phone's view: same as the default, or one of the four card and list views", () => {
  const m = html.match(/<div class="setcard" id="phoneCard">[\s\S]*?\n      <\/div>/);
  assert.match(m[0], /<label class="fl" for="setPhoneView"[^>]*data-i18n="settings\.view\.phone_view_label">/);
  const sel = m[0].slice(m[0].indexOf('id="setPhoneView"'));
  const values = [...sel.slice(0, sel.indexOf("</select>")).matchAll(/<option value="([a-z]*)" data-i18n="settings\.view\.([a-z_]+)">/g)].map(v => v[1] + ":" + v[2]);
  assert.deepEqual(values, [":phone_view_same", "compact:view_option_compact", "regular:view_option_full", "camera:view_option_camera", "list:view_option_list"]);
  assert.match(m[0], /class="settings-help" data-i18n="settings\.view\.phone_view_help"/);
  const save = fn("savePhoneCard");
  assert.match(save, /localStorage\.setItem\("snapcon-phone-view",\$\("setPhoneView"\)\.value\);/);
  assert.match(fn("syncPhoneCard"), /\$\("setPhoneView"\)\.value=phoneViewPref\(\);/);
  for (const loc of ["en", "es"]) { const v = JSON.parse(read(`locales-default/${loc}.json`)).settings.view; for (const k of ["phone_view_label", "phone_view_same", "phone_view_help"]) assert.ok(v[k], `${loc} ${k}`); }
});

test("a phone is known by its screen, whichever way it is held; its box is the first on the View tab", () => {
  const mk = (w, h) => { const cls = new Set(); const ctx = vm.createContext({ Math, window: { screen: { width: w, height: h } }, document: { documentElement: { classList: { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)) } } } }); vm.runInContext(fn("markPhoneDevice"), ctx); vm.runInContext("markPhoneDevice()", ctx); return cls.has("phone-device"); };
  assert.equal(mk(390, 844), true, "upright");
  assert.equal(mk(844, 390), true, "sideways");
  assert.equal(mk(430, 932), true);
  assert.equal(mk(744, 1133), false, "a small tablet");
  assert.equal(mk(1440, 900), false);
  assert.match(appSrc, /^markPhoneDevice\(\);$/m);
  const tab = html.slice(html.indexOf('id="tab-prefs"'));
  assert.ok(tab.indexOf('id="phoneCard"') < tab.indexOf('id="paxxCard"'), "before the Cameras box");
  assert.match(tab, /data-i18n="settings\.view\.phone_help_upright"/);
  for (const loc of ["en", "es"]) assert.ok(JSON.parse(read(`locales-default/${loc}.json`)).settings.view.phone_help_upright, loc);
});
