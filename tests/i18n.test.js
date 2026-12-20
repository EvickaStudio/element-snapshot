const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const projectRoot = path.resolve(__dirname, "..");
const localesDir = path.join(projectRoot, "_locales");
const manifest = JSON.parse(fs.readFileSync(path.join(projectRoot, "manifest.json"), "utf8"));

const readLocale = (locale) => JSON.parse(
  fs.readFileSync(path.join(localesDir, locale, "messages.json"), "utf8")
);

const placeholderTokens = (message) => {
  const tokens = new Set();
  for (const match of message.matchAll(/\$([A-Za-z0-9_@]+)\$/g)) tokens.add(match[1].toLowerCase());
  return tokens;
};

test("manifest configures default_locale and only references existing i18n keys", () => {
  assert.equal(manifest.default_locale, "en");
  const enMessages = readLocale(manifest.default_locale);
  const manifestSource = fs.readFileSync(path.join(projectRoot, "manifest.json"), "utf8");
  const msgRefs = [...manifestSource.matchAll(/__MSG_([A-Za-z0-9_]+)__/g)].map((match) => match[1]);
  assert.ok(msgRefs.length > 0);
  for (const key of msgRefs) {
    assert.ok(Object.hasOwn(enMessages, key), `Missing manifest i18n key: ${key}`);
  }
});

test("all locale catalogs have matching keys, valid messages, and matching placeholders", () => {
  const locales = fs.readdirSync(localesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  assert.ok(locales.includes("en"));
  assert.ok(locales.includes("de"));

  const baseMessages = readLocale(manifest.default_locale);
  const baseKeys = Object.keys(baseMessages).sort();

  for (const locale of locales) {
    const messages = readLocale(locale);
    const keys = Object.keys(messages).sort();
    assert.deepEqual(keys, baseKeys, `Locale "${locale}" keys differ from "${manifest.default_locale}"`);

    for (const key of keys) {
      const entry = messages[key];
      const baseEntry = baseMessages[key];
      assert.equal(typeof entry.message, "string", `${locale}.${key} message must be a string`);
      assert.ok(entry.message.trim().length > 0, `${locale}.${key} message must not be empty`);

      const declared = new Set(Object.keys(entry.placeholders || {}).map((name) => name.toLowerCase()));
      const baseDeclared = new Set(Object.keys(baseEntry.placeholders || {}).map((name) => name.toLowerCase()));
      assert.deepEqual([...declared].sort(), [...baseDeclared].sort(), `${locale}.${key} placeholder names differ`);

      for (const name of Object.keys(entry.placeholders || {})) {
        assert.equal(
          entry.placeholders[name].content,
          baseEntry.placeholders[name]?.content,
          `${locale}.${key} placeholder "${name}" content differs`
        );
      }

      const used = placeholderTokens(entry.message);
      assert.deepEqual([...used].sort(), [...declared].sort(), `${locale}.${key} message placeholders mismatch declaration`);
    }
  }
});

test("every HTML and JS i18n key reference exists in the default locale", () => {
  const enMessages = readLocale(manifest.default_locale);
  const htmlFiles = ["popup/popup.html", "preview/preview.html"];
  const jsFiles = [
    "background.js",
    "popup/popup.js",
    "preview/preview.js",
    "content/select.js",
    "content/capture.js",
    "preview/export.js"
  ];

  const referencedKeys = new Set();

  for (const relative of htmlFiles) {
    const html = fs.readFileSync(path.join(projectRoot, relative), "utf8");
    for (const match of html.matchAll(/data-i18n(?:-[a-z-]+)?="([A-Za-z0-9_]+)"/g)) {
      if (match[0].startsWith("data-i18n-code=") || match[0].startsWith("data-i18n-args=")) continue;
      referencedKeys.add(match[1]);
    }
  }

  for (const relative of jsFiles) {
    const source = fs.readFileSync(path.join(projectRoot, relative), "utf8");
    for (const match of source.matchAll(/\b(?:t|i18n\.getMessage)\(\s*["']([^"']+)["']/g)) {
      if (!match[1].startsWith("@@")) referencedKeys.add(match[1]);
    }
    for (const match of source.matchAll(/["'](selectCountdown(?:Page|Selector))["']/g)) {
      referencedKeys.add(match[1]);
    }
  }

  assert.ok(referencedKeys.size > 0);
  for (const key of referencedKeys) {
    assert.ok(Object.hasOwn(enMessages, key), `Missing i18n key in default locale: ${key}`);
  }
});

test("i18n helper translates messages, formats fallbacks, and builds safe templated nodes", () => {
  const deMessages = readLocale("de");
  const getMessage = (key, substitutions) => {
    if (key === "@@bidi_dir") return "ltr";
    const entry = deMessages[key];
    if (!entry) return "";
    let result = entry.message;
    const list = substitutions === undefined ? [] : (Array.isArray(substitutions) ? substitutions : [substitutions]);
    for (const [name, spec] of Object.entries(entry.placeholders || {})) {
      const slot = /^\$(\d+)$/.exec(spec.content);
      const value = slot ? (list[Number(slot[1]) - 1] ?? "") : spec.content;
      result = result.replace(new RegExp(`\\$${name}\\$`, "gi"), String(value));
    }
    return result;
  };

  const browser = {
    i18n: {
      getMessage,
      getUILanguage: () => "de-DE"
    }
  };
  const context = vm.createContext({ globalThis: {}, browser });
  context.globalThis.browser = browser;
  vm.runInContext(fs.readFileSync(path.join(projectRoot, "shared/i18n.js"), "utf8"), context);
  const i18n = context.globalThis.ElementSnapshotI18n;

  assert.equal(i18n.getUILanguage(), "de-DE");
  assert.equal(i18n.t("popupSelectAfterDelay", [3], "Select after $1s"), "Nach 3 s auswählen");
  assert.equal(i18n.t("nonExistentKey", [5], "Fallback $1s"), "Fallback 5s");

  // Simulate DOM fragment rendering via setTemplatedNodes without innerHTML
  const fakeDoc = {
    createDocumentFragment() {
      return {
        children: [],
        append(...nodes) { this.children.push(...nodes); }
      };
    },
    createTextNode(text) { return { type: "text", text }; },
    createElement(tag) { return { type: "element", tag, textContent: "" }; }
  };
  let replaced = null;
  const host = {
    ownerDocument: fakeDoc,
    replaceChildren(fragment) { replaced = fragment.children; }
  };
  const badge = { type: "element", tag: "strong", textContent: "3 s" };
  i18n.setTemplatedNodes(host, "selectCountdownSelector", [badge]);
  assert.deepEqual(replaced, [
    { type: "text", text: "Auswahl startet in " },
    badge,
    { type: "text", text: " – Seite jetzt bedienen" }
  ]);
});

test("build script packages the _locales directory into the release XPI", () => {
  const buildSource = fs.readFileSync(path.join(projectRoot, "scripts/build.js"), "utf8");
  assert.match(buildSource, /"_locales"/);
});
