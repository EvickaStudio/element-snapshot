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

test("normal and private captures reach only their own preview tab, once", async () => {
  let listener;
  let onRemoved;
  let nextTabId = 7;
  const browser = {
    i18n: { getMessage: (key) => key },
    storage: { local: { remove: async () => {} } },
    runtime: {
      getURL: (path) => `moz-extension://test/${path}`,
      onMessage: { addListener: (value) => { listener = value; } }
    },
    tabs: {
      create: async ({ url, windowId }) => ({ id: nextTabId++, url, windowId, incognito: windowId === 2 }),
      onRemoved: { addListener: (value) => { onRemoved = value; } }
    }
  };
  const context = vm.createContext({ browser });
  vm.runInContext(fs.readFileSync(require.resolve("../background.js"), "utf8"), context);

  const capture = (windowId, html) => listener(
    { type: "element-snapshot-ready", snapshot: { html } },
    { tab: { windowId, incognito: windowId === 2 } }
  );
  const take = (tab) => listener({ type: "element-snapshot-take" }, { tab, url: tab.url });
  const [normal, privateTab] = await Promise.all([capture(1, "normal"), capture(2, "private")]);
  assert.equal(normal.windowId, 1);
  assert.equal(privateTab.windowId, 2);
  assert.equal(await take({ ...privateTab, url: "https://example.org/" }), null);
  assert.equal(await take({ ...normal, id: 99 }), null);
  assert.deepEqual(await take(normal), { html: "normal" });
  assert.deepEqual(await take(privateTab), { html: "private" });
  assert.equal(await take(privateTab), null);

  const closed = await capture(2, "discarded");
  onRemoved(closed.id);
  assert.equal(await take(closed), null);

  browser.tabs.create = async () => ({ id: 11, incognito: false });
  await assert.rejects(capture(2, "private"), /errorPreviewPrivacyMismatch/);
  assert.equal(await take({ ...normal, id: 11 }), null);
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
