// test/bambuProjectDetails.test.js — the file card of a Bambu project file
// shows its print time, its weight and the grams of each colour.
//
// It showed none of them: SnapCon's reader takes them from the gcode's
// "; filament used [g] = …" and "; estimated printing time … = …" lines, and
// Bambu Studio writes neither (its header says "; total estimated time: 14h 2m
// 50s" and "; total filament weight [g] : 65.88,…", with colons). The project
// states the same numbers per plate in Metadata/slice_info.config, by filament
// number, and those are used where the plate's gcode gave none.
//
// The numbers and the layout below are those of a real seven-colour P3C
// project (Bambu Studio 02.09.02.65, 2026-12-10); the file is built here.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("node:vm");
const threemf = require("../threemf");
const { parseGcodeMap } = require("../parser");
const { buildZip } = require("./helpers/fakeFtpsServer");

const serverSrc = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
const fnSrc = name => { const at = serverSrc.indexOf("function " + name + "("); assert.ok(at > 0, name + " must exist in server.js"); return serverSrc.slice(at, serverSrc.indexOf("\n}", at) + 2); };
function server() {
  const env = {};
  vm.createContext(env);
  for (const f of ["platePalette", "sliceTimeText", "plateDetails"]) vm.runInContext(fnSrc(f), env);
  return env;
}
const plain = v => JSON.parse(JSON.stringify(v));

// A plate's gcode as Bambu Studio writes its start: the colours are there, the
// time and the weights only in its own colon wording.
const COLOURS = ["#FFFFFF", "#AE835B", "#DE4343", "#68724D", "#F7D959", "#000000", "#E8DBB7"];
const bambuStudioPlate = (weights, ids) => [
  "; HEADER_BLOCK_START", "; BambuStudio 02.09.02.65",
  "; model printing time: 13h 55m 29s; total estimated time: 14h 2m 50s",
  "; total layer number: 294",
  "; total filament weight [g] : " + weights.join(","),
  "; filament: " + ids.join(","),
  "; HEADER_BLOCK_END", "; CONFIG_BLOCK_START",
  "; filament_colour = " + COLOURS.join(";"), "; filament_type = " + COLOURS.map(() => "PLA").join(";"),
  "; printer_model = Bambu Lab P3C", "; CONFIG_BLOCK_END", "G1 X0 Y0"
].join("\n");
const plateXml = (i, prediction, weight, fil) => `  <plate>\n    <metadata key="index" value="${i}"/>\n    <metadata key="printer_model_id" value="N11"/>\n` +
  `    <metadata key="prediction" value="${prediction}"/>\n    <metadata key="weight" value="${weight}"/>\n` +
  fil.map(([id, g]) => `    <filament id="${id}" tray_info_idx="GFL99" type="PLA" color="${COLOURS[id - 1]}" used_m="1.0" used_g="${g}"/>`).join("\n") + "\n  </plate>";
const ALL = [[1, 65.88], [2, 141.91], [3, 44.18], [4, 22.25], [5, 10.38], [6, 11.86], [7, 6.70]];
// Plate 1 uses all seven; plate 2 uses the first and the third only.
const SLICE_INFO = `<?xml version="1.0" encoding="UTF-8"?>\n<config>\n${plateXml(1, 50570, 303.17, ALL)}\n${plateXml(2, 3725, 12.5, [[1, 4.5], [3, 8]])}\n</config>`;

function project(plates) {
  const f = path.join(os.tmpdir(), "snapcon-bambu-details-" + process.pid + "-" + Math.random().toString(16).slice(2) + ".gcode.3mf");
  fs.writeFileSync(f, buildZip([
    { name: "Metadata/project_settings.config", data: Buffer.from(JSON.stringify({ printer_model: "Bambu Lab P3C", printer_settings_id: "Bambu Lab P3C 0.4 nozzle" })), deflate: true },
    { name: "Metadata/slice_info.config", data: Buffer.from(SLICE_INFO), deflate: true },
    ...plates
  ]));
  return f;
}
const twoPlates = () => project([
  { name: "Metadata/plate_1.gcode", data: Buffer.from(bambuStudioPlate(ALL.map(x => x[1]), ALL.map(x => x[0]))), deflate: true },
  { name: "Metadata/plate_2.gcode", data: Buffer.from(bambuStudioPlate([4.5, 8], [1, 3])), deflate: true }
]);
// What the route does for a Bambu project, with the real reader and parser.
function details(f, plate) {
  const env = server(), info = threemf.read(f);
  const result = parseGcodeMap(threemf.plateGcode(f, plate), { scanBody: false });
  result.palette = env.platePalette(result.palette, info, plate);
  Object.assign(result, env.plateDetails(result, info, plate));
  return plain(result);
}

test("the project reader gives each plate's own time and weight", () => {
  const f = twoPlates(), info = threemf.read(f);
  assert.deepEqual(plain(info.plateStats), { 1: { prediction: 50570, weight: 303.17 }, 2: { prediction: 3725, weight: 12.5 } });
  // What was read before is still there, unchanged: the first plate's, as it always was.
  assert.deepEqual([info.prediction, info.weight], [50570, 303.17]);
  fs.unlinkSync(f);
});

test("Bambu Studio's own wording gives the parser no time and no weights: the gap this fills", () => {
  const f = twoPlates();
  const raw = parseGcodeMap(threemf.plateGcode(f, 1), { scanBody: false });
  assert.deepEqual(raw.meta, []);
  assert.ok(raw.palette.every(s => s.wt === ""));
  fs.unlinkSync(f);
});

test("the card gets the plate's time, its weight and the grams of each colour from the project", () => {
  const f = twoPlates();
  const r = details(f, 1);
  assert.deepEqual(r.meta, ["14h 2m 50s", "303.2 g"]);
  assert.deepEqual(r.palette.map(s => s.wt), ["65.88", "141.91", "44.18", "22.25", "10.38", "11.86", "6.70"]);
  assert.ok(r.palette.every(s => s.used));
  fs.unlinkSync(f);
});

test("another plate of the same project gets its own numbers, on the colours it uses", () => {
  const f = twoPlates();
  const r = details(f, 2);
  assert.deepEqual(r.meta, ["1h 2m 5s", "12.5 g"]);
  assert.deepEqual(r.palette.map(s => s.wt), ["4.50", "", "8.00", "", "", "", ""], "by the project's filament number, not by position in a list");
  assert.deepEqual(r.palette.filter(s => s.used).map(s => s.i), [0, 2]);
  fs.unlinkSync(f);
});

test("a plate whose gcode states its time and weights keeps exactly those", () => {
  // Some Bambu-family files do carry the lines the parser reads; nothing is replaced then.
  const orcaStyle = ["; filament_colour = #FF0000;#00FF00", "; filament_type = PLA;PLA", "; filament used [g] = 5.5,6.5",
    "; estimated printing time (normal mode) = 1h 0m 0s", "; printer_model = Bambu Lab P2S", "G1 X0"].join("\n");
  const f = project([{ name: "Metadata/plate_1.gcode", data: Buffer.from(orcaStyle), deflate: true }]);
  const env = server(), info = threemf.read(f);
  const before = parseGcodeMap(threemf.plateGcode(f, 1), { scanBody: false });
  before.palette = env.platePalette(before.palette, info, 1);
  const after = env.plateDetails(before, info, 1);
  assert.deepEqual(plain(after.meta), ["1h 0m 0s", "12.0 g"]);
  assert.deepEqual(plain(after.palette), plain(before.palette));
  fs.unlinkSync(f);
});

test("a project that states no numbers for the plate leaves the card as it was", () => {
  const env = server();
  const result = { palette: [{ i: 0, hex: "#FFFFFF", type: "PLA", wt: "", used: true }], meta: [] };
  for (const info of [{}, { plateFilaments: {}, plateStats: {} }, { plateFilaments: { 1: [{ id: 1, usedG: null }] }, plateStats: { 1: { prediction: null, weight: null } } }]) {
    const out = plain(env.plateDetails(result, info, 1));
    assert.deepEqual(out, { palette: plain(result.palette), meta: [] });
  }
});

test("a time in seconds is written the way the slicers write it", () => {
  const { sliceTimeText } = server();
  assert.equal(sliceTimeText(50570), "14h 2m 50s");
  assert.equal(sliceTimeText(3725), "1h 2m 5s");
  assert.equal(sliceTimeText(125), "2m 5s");
  assert.equal(sliceTimeText(45), "45s");
  assert.equal(sliceTimeText(3600), "1h 0m 0s");
  assert.equal(sliceTimeText(90000 + 61), "1d 1h 1m 1s");
  for (const bad of [0, -5, null, undefined, NaN, "x"]) assert.equal(sliceTimeText(bad), "");
});

test("only a Bambu project takes these numbers: the route adds them in that branch alone", () => {
  const route = serverSrc.slice(serverSrc.indexOf('app.get("/api/map"'), serverSrc.indexOf('app.get("/api/local-thumbnail"'));
  assert.equal(route.split("plateDetails(").length - 1, 1);
  assert.match(route, /if \(info && info\.isBambu\) \{[\s\S]*?Object\.assign\(result, plateDetails\(result, info, plate\)\);[\s\S]*?if \(info && info\.projectOf === "flashforge-creator5"\)/);
});
