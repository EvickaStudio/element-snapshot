const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

test("capture module is exported on the shared script global", () => {
  const context = vm.createContext({ globalThis: {} });
  const source = fs.readFileSync(require.resolve("../content/capture.js"), "utf8");
  vm.runInContext(source, context);

  assert.equal(typeof context.globalThis.ElementSnapshotCapture, "object");
  assert.equal(typeof context.globalThis.ElementSnapshotCapture.createSnapshotBuilder, "function");
  assert.deepEqual(
    Array.from(context.globalThis.ElementSnapshotCapture.parseFontFamilies('"CursorGothic", "Cursor Gothic Fallback", system-ui')),
    ["cursorgothic", "cursor gothic fallback", "system-ui"]
  );
});
