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
  assert.equal(
    context.globalThis.ElementSnapshotCapture.escapeHtmlAttribute('en" onload="alert(1)'),
    "en&quot; onload=&quot;alert(1)"
  );
  assert.equal(context.globalThis.ElementSnapshotCapture.isUnsafeUrl("javascript:alert(1)", "href", { localName: "a" }), true);
  assert.equal(context.globalThis.ElementSnapshotCapture.isUnsafeUrl("data:text/html,active", "formaction", { localName: "button" }), true);
  assert.equal(context.globalThis.ElementSnapshotCapture.isUnsafeUrl("data:image/png;base64,AA==", "src", { localName: "img" }), false);
  assert.match(source, /form-action 'none'/);
  assert.match(source, /"STYLE", "LINK", "META"/);
  assert.deepEqual(
    Array.from(context.globalThis.ElementSnapshotCapture.parseFontFamilies('"CursorGothic", "Cursor Gothic Fallback", system-ui')),
    ["cursorgothic", "cursor gothic fallback", "system-ui"]
  );
});

test("background hands a pending snapshot to the preview exactly once", async () => {
  let listener;
  const browser = {
    storage: { local: { remove: async () => {} } },
    runtime: {
      getURL: (path) => `moz-extension://test/${path}`,
      onMessage: { addListener: (value) => { listener = value; } }
    },
    tabs: { create: async ({ url }) => ({ id: 7, url }) }
  };
  const context = vm.createContext({ browser });
  vm.runInContext(fs.readFileSync(require.resolve("../background.js"), "utf8"), context);

  const snapshot = { html: "<p>captured</p>" };
  await listener({ type: "element-snapshot-ready", snapshot });
  assert.deepEqual(await listener({ type: "element-snapshot-take" }), snapshot);
  assert.equal(await listener({ type: "element-snapshot-take" }), null);
});

test("popup markup contains selection delay radiogroup options", () => {
  const html = fs.readFileSync(require.resolve("../popup/popup.html"), "utf8");
  assert.match(html, /name="delay"\s+value="0"/);
  assert.match(html, /name="delay"\s+value="3"/);
  assert.match(html, /name="delay"\s+value="5"/);
  assert.match(html, /class="delay-row"/);
});

test("select script includes countdown HUD and non-blocking delayed activation", () => {
  const source = fs.readFileSync(require.resolve("../content/select.js"), "utf8");
  assert.match(source, /captureDelay/);
  assert.match(source, /finishCountdown/);
  assert.match(source, /cancelCountdown/);
  assert.match(source, /Arm now/);
  assert.match(source, /elementsFromPoint/);
});
