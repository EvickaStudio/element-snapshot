const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { ZipArchive, cleanName, crc32, decodeDataUrl } = require("../preview/export.js");

test("crc32 uses the ZIP-compatible checksum", () => {
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
});

test("data URLs decode base64 and percent-encoded content", () => {
  const base64 = decodeDataUrl("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=");
  assert.equal(base64.mime, "image/svg+xml");
  assert.equal(new TextDecoder().decode(base64.bytes), "<svg></svg>");

  const plain = decodeDataUrl("data:text/plain,hello%20world");
  assert.equal(new TextDecoder().decode(plain.bytes), "hello world");

  const charset = decodeDataUrl("data:image/svg+xml;charset=utf-8,%3Csvg%3E%C3%A9%3C/svg%3E");
  assert.equal(charset.mime, "image/svg+xml");
  assert.equal(new TextDecoder().decode(charset.bytes), "<svg>é</svg>");
  assert.deepEqual(decodeDataUrl("data:application/octet-stream,%FF%00%80").bytes, new Uint8Array([255, 0, 128]));
  assert.equal(new TextDecoder().decode(decodeDataUrl("DATA:text/plain;charset=utf-8;BASE64,SGk=").bytes), "Hi");
  assert.throws(() => decodeDataUrl("data:text/plain,%GG"), /Invalid/);
});

test("data URL limits are enforced before oversized decoding", () => {
  assert.throws(() => decodeDataUrl("data:text/plain;base64,QUJDRA==", 3), /limit/);
  assert.throws(() => decodeDataUrl("data:text/plain,%41%42%43%44", 3), /limit/);
});

test("bundled HTML is serialized with a local-only content policy", () => {
  const source = fs.readFileSync(require.resolve("../preview/export.js"), "utf8");
  assert.match(source, /default-src 'none'; img-src 'self' data: blob:/);
  assert.match(source, /script,noscript,iframe,object,embed,link/);
});

test("file names are portable and bounded", () => {
  assert.equal(cleanName("  logo icon (final).svg?cache=1"), "logo-icon-final-.svg");
  assert.ok(cleanName("x".repeat(200)).length <= 70);
});

test("ZIP archives contain valid local, central, and end records", async () => {
  const archive = new ZipArchive(new Date(2024, 0, 2, 3, 4, 6));
  archive.add("index.html", "<!doctype html><p>Hello</p>");
  archive.add("assets/icon.svg", new TextEncoder().encode("<svg/>"));
  const bytes = new Uint8Array(await archive.build().arrayBuffer());
  const data = new DataView(bytes.buffer);

  assert.equal(data.getUint32(0, true), 0x04034b50);
  assert.equal(data.getUint32(bytes.length - 22, true), 0x06054b50);
  assert.equal(data.getUint16(bytes.length - 12, true), 2);
  const centralOffset = data.getUint32(bytes.length - 6, true);
  assert.equal(data.getUint32(centralOffset, true), 0x02014b50);
});

test("ZIP archives reject entry counts that ZIP32 cannot represent", () => {
  const archive = new ZipArchive();
  archive.entries.length = 65535;
  assert.throws(() => archive.add("overflow", ""), /entry limit/);
});
