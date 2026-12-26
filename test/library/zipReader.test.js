// test/library/zipReader.test.js — the hardened zip reader (library/zipReader.js)
// that the Library and threemf.js share: malformed and hostile archives are
// refused with a reason, never a crash or a hang; head reads stay heads; and
// threemf.js — the Bambu connector's reader — now reads saturated zip64.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const zlib = require("zlib");
const { openZipSync, ZipError } = require("../../library/zipReader");
const { buildZip } = require("./helpers/zip");

// ---- malformed and hostile archives: errors, never crashes or hangs ----

const syncOpen = buf => openZipSync((pos, len) => { if (pos < 0 || pos + len > buf.length) throw new ZipError("ZIP_TRUNCATED", "short read"); return buf.subarray(pos, pos + len); }, buf.length);

test("malformed archives are refused with a reason", async () => {
  const good = buildZip([{ name: "a.txt", data: "hello world, hello world" }]);
  assert.throws(() => syncOpen(Buffer.from("not a zip at all, not even close")), { code: "ZIP_NO_EOCD" });
  assert.throws(() => syncOpen(good.subarray(0, good.length - 10)), { code: "ZIP_NO_EOCD" }, "truncated tail");
  const badOffset = Buffer.from(good); badOffset.writeUInt32LE(good.length + 1000, good.length - 6);   // EOCD: central directory offset
  assert.throws(() => syncOpen(badOffset), { code: "ZIP_BAD_CD" });
  const manyEntries = Buffer.from(good); manyEntries.writeUInt16LE(60000, good.length - 12); manyEntries.writeUInt16LE(60000, good.length - 14);
  assert.throws(() => openZipSync((p, l) => manyEntries.subarray(p, p + l), manyEntries.length, { maxEntries: 20000 }), { code: "ZIP_TOO_MANY_ENTRIES" });
  // a corrupted byte inside the data: the CRC catches it
  const flipped = Buffer.from(buildZip([{ name: "a.txt", data: "hello world, hello world", deflate: false }]));
  flipped[30 + 5 + 2] ^= 0xff;
  assert.throws(() => syncOpen(flipped).read("a.txt"), { code: "ZIP_CRC" });
  // an entry claiming a huge size is not inflated
  assert.throws(() => syncOpen(good).read("a.txt", { maxBytes: 4 }), { code: "ZIP_ENTRY_TOO_LARGE" });
  // encryption and unknown methods
  const enc = Buffer.from(good); const cen = enc.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  enc.writeUInt16LE(1, cen + 8);
  assert.throws(() => syncOpen(enc).read("a.txt"), { code: "ZIP_ENCRYPTED" });
  const meth = Buffer.from(good); meth.writeUInt16LE(12, cen + 10);
  assert.throws(() => syncOpen(meth).read("a.txt"), { code: "ZIP_METHOD" });
});

test("threemf.js (the Bambu connector's reader) now reads a saturated zip64 3MF", () => {
  const threemf = require("../../threemf");
  const m0 = path.join(__dirname, "..", "library-spike", "fixtures", "fixture-zip64-extras.3mf");
  const info = threemf.read(m0);
  assert.equal(info.error, null, "formerly: zip64 archives are not supported");
});

test("a head read of a highly compressible entry inflates only its head, never the whole entry", () => {
  const { inflate } = require("../../library/zipReader");
  const huge = Buffer.alloc(50 * 1024 * 1024, "<vertex/>\n");             // 50 MB that deflates ~1000:1
  const comp = zlib.deflateRawSync(huge);
  const t0 = Date.now();
  const out = inflate(comp.subarray(0, 64 * 1024), { name: "3D/3dmodel.model", method: 8 }, { partial: true, maxOut: 1024 * 1024 });
  assert.ok(out.length <= 1024 * 1024 && out.length > 0, `${out.length} bytes`);
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(out.toString("utf8", 0, 10), "<vertex/>\n");
});

// ---- the synchronous reader's head read (threemf.js: the start of a plate's g-code) ----

test("the synchronous reader reads just the start of an entry, however large the entry is", () => {
  // A plate's g-code inside a 3MF can be over 100 MB (seen: 113 MB in a
  // FlashForge Creator 5 file); its header is in the first tens of kilobytes.
  const header = "; HEADER_BLOCK_START\n; filament_colour = #26A69A;#030305\n; HEADER_BLOCK_END\n";
  const body = Buffer.alloc(8 * 1024 * 1024, "G1 X1 Y1 E0.1\n");
  const plate = Buffer.concat([Buffer.from(header), body]);
  for (const deflate of [true, false]) {
    const zip = syncOpen(buildZip([{ name: "Metadata/plate_1.gcode", data: plate, deflate }, { name: "small.txt", data: Buffer.from("tiny"), deflate }]));
    const head = zip.readHead("Metadata/plate_1.gcode", { headBytes: 4096 });
    assert.ok(head.length > 0 && head.length <= 4096, `${head.length} bytes (${deflate ? "deflated" : "stored"})`);
    assert.equal(head.toString("utf8", 0, header.length), header);
    // An entry smaller than the head asked for comes back whole.
    assert.equal(zip.readHead("small.txt", { headBytes: 4096 }).toString(), "tiny");
    // The whole-entry read still refuses what is over its limit: the head read is the way in.
    assert.throws(() => zip.read("Metadata/plate_1.gcode", { maxBytes: 1024 * 1024 }), e => e.code === "ZIP_ENTRY_TOO_LARGE");
  }
});

test("a head read refuses what the whole read refuses: a missing entry, an encrypted one, data outside the file", () => {
  const zip = syncOpen(buildZip([{ name: "a.txt", data: Buffer.from("hello"), deflate: true }]));
  assert.throws(() => zip.readHead("nope.txt"), e => e.code === "ZIP_NO_ENTRY");
  zip.entries.get("a.txt").encrypted = true;
  assert.throws(() => zip.readHead("a.txt"), e => e.code === "ZIP_ENCRYPTED");
  zip.entries.get("a.txt").encrypted = false;
  zip.entries.get("a.txt").compSize = 10 ** 9;
  assert.throws(() => zip.readHead("a.txt"), e => e.code === "ZIP_BAD_LOC");
});
