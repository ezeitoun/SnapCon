// test/threemfRoutes.test.js — the server's two file-reading routes must
// understand a Bambu .3mf, and must leave every other .3mf exactly as it was.
//
// Before this, /api/map read a .3mf as UTF-8 text: the zip bytes produced no
// colours, no weights and no printer, with no error anywhere — the Job card
// simply showed "no colours found". Since the filament mapping is built from
// that palette, and the Bambu connector refuses to start a print without a
// mapping, this was the thing standing between "the printer is connected" and
// "the printer can print".
//
// Source-text for the routes (server.js has no exports and starts a listener,
// the constraint test-connection-credentials.test.js documents) plus real
// behaviour for the parsing itself.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const threemf = require("../threemf");
const { parseGcodeMap } = require("../parser");
const { buildZip } = require("./helpers/fakeFtpsServer");

const ROOT = path.join(__dirname, "..");
const serverSrc = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");

// A plate's gcode carries the ordinary Orca/Bambu header comments — the same
// ones parser.js already reads out of a plain .gcode file.
const PLATE = [
  "; total layer number: 94",
  "; filament_type = PETG;PETG",
  "; filament_colour = #000000;#FFFFFF",
  "; filament used [g] = 23.77,24.59",
  "; printer_model = Bambu Lab P2S",
  "; printer_settings_id = Bambu Lab P2S 0.4 nozzle",
  "M140 S70"
].join("\n");

function bambuFile() {
  const f = path.join(os.tmpdir(), "snapcon-route-3mf-" + process.pid + "-" + Math.random().toString(16).slice(2) + ".3mf");
  fs.writeFileSync(f, buildZip([
    { name: "Metadata/project_settings.config", data: Buffer.from(JSON.stringify({ printer_model: "Bambu Lab P2S" })), deflate: true },
    { name: "Metadata/plate_1.gcode", data: Buffer.from(PLATE), deflate: true },
    { name: "Metadata/plate_1.png", data: Buffer.from("\x89PNG-the-plate"), deflate: false }
  ]));
  return f;
}

test("the colours of a Bambu .3mf come from the same parser as every other file", () => {
  // Not a second, Bambu-shaped colour parser: the plate's gcode is lifted out
  // of the zip and handed to parseGcodeMap unchanged.
  const f = bambuFile();
  const result = parseGcodeMap(threemf.plateGcode(f, 1), { scanBody: false });
  assert.equal(result.noColors, false);
  assert.deepEqual(result.palette.filter(s => s.present).map(s => s.hex), ["#000000", "#FFFFFF"]);
  assert.equal(result.palette[0].type, "PETG");
  assert.equal(result.printerModel, "Bambu Lab P2S");
  fs.unlinkSync(f);
});

test("reading a .3mf as plain text — the old behaviour — finds nothing at all", () => {
  // Kept as the record of what the bug looked like: the zip's bytes parse
  // cleanly as "a file with no colours", which is why it failed silently.
  const f = bambuFile();
  const asText = parseGcodeMap(fs.readFileSync(f, "utf8"), { scanBody: false });
  assert.equal(asText.noColors, true, "this is what the Job card was showing");
  fs.unlinkSync(f);
});

test("/api/map reads a Bambu .3mf through threemf, not as text", () => {
  const route = serverSrc.slice(serverSrc.indexOf('app.get("/api/map"'), serverSrc.indexOf('app.get("/api/local-thumbnail"'));
  assert.match(route, /threemf/);
  assert.match(route, /isBambu/, "only a Bambu .3mf takes this path");
  // bambuPlateText: netfs.threemfPlateGcode (threemf.plateGcode run in a netfs worker), or the plate's start when it is too large.
  assert.match(route, /if \(info && info\.isBambu\) \{[\s\S]*?parseGcodeMap\(await bambuPlateText\(fp, plate\), \{ scanBody: false \}\)/);
  assert.match(route, /parseGcodeMap/, "the same parser still produces the result");
});

// ---- a Bambu plate too large to read whole ----
// A seven-colour P3C project (36 MB as a file) holds a plate of 116 MB of
// gcode. The route read every Bambu plate whole, up to 64 MB, so this one was
// refused ("entry is too large to read") and the file manager showed no card
// for the file at all. Its header and settings block end 55 KB in.

function bambuPlateTextIn(netfs) {
  const vm = require("node:vm");
  const start = serverSrc.indexOf("async function bambuPlateText(");
  assert.ok(start > 0, "bambuPlateText must exist in server.js");
  const src = serverSrc.slice(start, serverSrc.indexOf("\n}", start) + 2);
  const ctx = { netfs };
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  return ctx.bambuPlateText;
}

// The file workers' two reads, on the real archive code, with the whole-plate
// limit lowered to 4 KB so a small test file stands for a very large plate.
function workers(calls) {
  return {
    threemfPlateGcode: async (fp, plate) => { calls.push("whole"); return threemf.plateGcode(fp, plate, { maxBytes: 4096 }); },
    threemfPlateGcodeHead: async (fp, plate) => { calls.push("head"); return threemf.plateGcodeHead(fp, plate); }
  };
}

function bambuFileWithPlate(plateText) {
  const f = path.join(os.tmpdir(), "snapcon-route-3mf-big-" + process.pid + "-" + Math.random().toString(16).slice(2) + ".3mf");
  fs.writeFileSync(f, buildZip([
    { name: "Metadata/project_settings.config", data: Buffer.from(JSON.stringify({ printer_model: "Bambu Lab P3C" })), deflate: true },
    { name: "Metadata/plate_1.gcode", data: Buffer.from(plateText), deflate: true }
  ]));
  return f;
}

test("a Bambu plate too large to read whole still gives its colours, from its start", async () => {
  const big = PLATE.replace("Bambu Lab P2S", "Bambu Lab P3C").replace("Bambu Lab P2S", "Bambu Lab P3C") + "\n" + "G1 X10 Y10 E0.5\n".repeat(20000);
  const f = bambuFileWithPlate(big);
  const calls = [];
  const text = await bambuPlateTextIn(workers(calls))(f, 1);
  assert.deepEqual(calls, ["whole", "head"], "the whole plate is tried first, as always; its start only when that is refused for size");
  const result = parseGcodeMap(text, { scanBody: false });
  assert.equal(result.noColors, false);
  assert.deepEqual(result.palette.filter(s => s.present).map(s => s.hex), ["#000000", "#FFFFFF"]);
  assert.equal(result.printerModel, "Bambu Lab P3C");
  fs.unlinkSync(f);
});

test("a Bambu plate within the limit is read whole, exactly as before", async () => {
  const f = bambuFile();
  const calls = [];
  const text = await bambuPlateTextIn(workers(calls))(f, 1);
  assert.deepEqual(calls, ["whole"]);
  assert.equal(text, threemf.plateGcode(f, 1));
  fs.unlinkSync(f);
});

test("any other failure to read the plate is still a failure: only the size limit falls back", async () => {
  const f = bambuFile();
  const calls = [];
  await assert.rejects(bambuPlateTextIn(workers(calls))(f, 7), e => e.code === "ENOPLATE");
  assert.deepEqual(calls, ["whole"], "no second read for a plate that is not there");
  fs.unlinkSync(f);
});

test("/api/local-thumbnail serves the plate picture out of a Bambu .3mf", () => {
  const route = serverSrc.slice(serverSrc.indexOf('app.get("/api/local-thumbnail"'), serverSrc.indexOf("const JOBS = new Map()"));
  assert.match(route, /plateThumbnail/i);   // netfs.threemfPlateThumbnail
  assert.match(route, /isBambu/);
});

test("another vendor's .3mf still takes the original path", () => {
  // FlashForge's AD5X uses .3mf too. Its files must behave exactly as before —
  // this beta is not the place to change what they do.
  const f = path.join(os.tmpdir(), "snapcon-ad5x-" + process.pid + ".3mf");
  fs.writeFileSync(f, buildZip([
    { name: "Metadata/project_settings.config", data: Buffer.from(JSON.stringify({ printer_model: "Flashforge AD5X" })), deflate: true }
  ]));
  assert.equal(threemf.read(f).isBambu, false);
  fs.unlinkSync(f);
});

test("the file list says which files are 3MF and whether they are printable", () => {
  // The library badge and the "Not sliced" warning are drawn from this.
  const route = serverSrc.slice(serverSrc.indexOf('app.get("/api/files"'), serverSrc.indexOf('app.get("/api/check-folder"'));
  assert.match(route, /threemf/);
  assert.match(route, /sliced/);
});

test("threemf.js is copied into the Docker image", () => {
  // test/docker.test.js walks server.js's requires; this is the explicit check
  // that the new top-level module was not forgotten.
  const dockerfile = fs.readFileSync(path.join(ROOT, "Dockerfile"), "utf8");
  assert.match(dockerfile, /COPY .*threemf\.js/);
});

// ---- a FlashForge Creator 5 sliced project (Flash Studio; the Bambu layout) ----
// The Creator 5 follows a toolhead choice for a .3mf only, so its .3mf is the
// file whose colours SnapCon most needs, and it showed "No filament_colour".

const C5_PLATE = [
  "; HEADER_BLOCK_START", "; HEADER_BLOCK_END", "; CONFIG_BLOCK_START",
  "; filament used [g] = 277.52, 7.60, 4.25, 0.00",
  "; filament_colour = #26A69A;#030305;#FFFFFF;#C29572",
  "; filament_type = PLA;PLA;PLA;PLA",
  "; printer_model = Flashforge Creator 5",
  "; printer_settings_id = Flashforge Creator 5 0.4 nozzle",
  "; CONFIG_BLOCK_END", ""
].join("\n");
function creator5File(extraBody = "") {
  const f = path.join(os.tmpdir(), "snapcon-route-c5-" + process.pid + "-" + Math.random().toString(16).slice(2) + ".gcode.3mf");
  fs.writeFileSync(f, buildZip([
    { name: "Metadata/project_settings.config", data: Buffer.from(JSON.stringify({ printer_model: "Flashforge Creator 5", printer_settings_id: "Flashforge Creator 5 0.4 nozzle" })), deflate: true },
    { name: "Metadata/slice_info.config", data: Buffer.from('<config><plate><metadata key="index" value="1"/><filament id="1" type="PLA" color="#26A69A" used_g="277.52"/><filament id="2" type="PLA" color="#030305" used_g="7.60"/><filament id="3" type="PLA" color="#FFFFFF" used_g="4.25"/></plate></config>'), deflate: true },
    { name: "Metadata/plate_1.gcode", data: Buffer.from(C5_PLATE + extraBody), deflate: true },
    { name: "Metadata/plate_1.png", data: Buffer.from("\x89PNG-the-c5-plate"), deflate: false }
  ]));
  return f;
}

test("the colours of a Creator 5 .3mf come from the start of its plate, through the same parser", () => {
  const f = creator5File("G1 X1 Y1\n".repeat(200000));
  const map = parseGcodeMap(threemf.plateGcodeHead(f, 1), { scanBody: false });
  assert.equal(map.noColors, false);
  assert.deepEqual(map.palette.map(s => [s.hex, s.type, s.wt]), [["#26A69A", "PLA", "277.52"], ["#030305", "PLA", "7.60"], ["#FFFFFF", "PLA", "4.25"], ["#C29572", "PLA", "0.00"]]);
  assert.equal(map.printerModel, "Flashforge Creator 5");
  // Which of them this plate uses is the slice info's word (the route's platePalette).
  const used = new Set(threemf.read(f).plateFilaments[1].map(x => x.id));
  assert.deepEqual(map.palette.map(s => used.has(s.i + 1)), [true, true, true, false]);
  fs.unlinkSync(f);
});

test("/api/map reads a Creator 5 .3mf as a sliced project: the head of its plate, never the whole of it", () => {
  const route = serverSrc.slice(serverSrc.indexOf('app.get("/api/map"'), serverSrc.indexOf('app.get("/api/local-thumbnail"'));
  const start = route.indexOf('info.projectOf === "flashforge-creator5"');
  assert.ok(start > 0, "the Creator 5 has a branch of its own");
  const branch = route.slice(start, route.indexOf("// The Orca config block", start));
  assert.match(branch, /notSliced: true/, "a project that was never sliced says so");
  assert.match(branch, /netfs\.threemfPlateGcodeHead\(fp, plate\)/);
  assert.doesNotMatch(branch, /threemfPlateGcode\(/, "not the whole plate");
  assert.match(branch, /parseGcodeMap\(/);
  assert.match(branch, /platePalette\(result\.palette, info, plate\)/);
  // What is Bambu's alone stays out of it: no plate list to choose from, no tray ids, no model code.
  assert.doesNotMatch(branch, /plates:|trayInfoIdx|printerModelId/);
  // And the Bambu branch is as it was.
  assert.match(route, /if \(info && info\.isBambu\) \{/);
});

test("the plate's picture and the Not sliced mark are given for a Creator 5 .3mf too", () => {
  const thumb = serverSrc.slice(serverSrc.indexOf('app.get("/api/local-thumbnail"'), serverSrc.indexOf("const JOBS = new Map()"));
  assert.match(thumb, /if \(info\.isBambu \|\| info\.projectOf\) \{/);
  const list = serverSrc.slice(serverSrc.indexOf('app.get("/api/files"'), serverSrc.indexOf('app.get("/api/check-folder"'));
  assert.match(list, /else if \(info\.projectOf\) row\.sliced = info\.sliced;/);
  // The Send dialog stops a file that was never sliced, whatever the printer.
  const appSrc = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
  const issues = appSrc.slice(appSrc.indexOf("function sendIssuesFor(p){"), appSrc.indexOf("function unmatchedFilaments(p){"));
  assert.match(issues, /if\(!bambu3mf&&MAP&&MAP\.notSliced\) issues\.push\(\{ level:"error", text:t\("fleet\.send\.issue_not_sliced"\) \}\);/);
});

test("the head read reaches the server through the file-access workers", () => {
  const worker = fs.readFileSync(path.join(ROOT, "netfs", "netfs-worker.js"), "utf8");
  const api = fs.readFileSync(path.join(ROOT, "netfs", "NetFs.js"), "utf8");
  assert.match(worker, /threemfPlateGcodeHead: \(p, plate, opts\) => require\("\.\.\/threemf"\)\.plateGcodeHead\(p, plate, opts\)/);
  assert.match(api, /threemfPlateGcodeHead: \(p, plate, o\) => submit\("threemfPlateGcodeHead", \[p, plate\], opts\(p, o\)\)/);
});
