(function (global) {
  "use strict";

  const getApi = () => global.browser?.i18n || global.chrome?.i18n || null;

  const formatFallback = (fallback, substitutions) => {
    if (!fallback) return "";
    if (substitutions === undefined || substitutions === null) return fallback;
    const list = Array.isArray(substitutions) ? substitutions : [substitutions];
    return fallback.replace(/\$(\d+)/g, (match, index) => {
      const value = list[Number(index) - 1];
      return value === undefined ? match : String(value);
    });
  };

  const getUILanguage = () => {
    const api = getApi();
    if (api && typeof api.getUILanguage === "function") {
      const language = api.getUILanguage();
      if (language) return language;
    }
    if (typeof navigator !== "undefined" && navigator.language) return navigator.language;
    return "en";
  };

  const t = (key, substitutions, fallback = "") => {
    const api = getApi();
    if (api && typeof api.getMessage === "function") {
      const normalized = substitutions === undefined || substitutions === null
        ? undefined
        : (Array.isArray(substitutions) ? substitutions.map(String) : String(substitutions));
      const message = normalized === undefined ? api.getMessage(key) : api.getMessage(key, normalized);
      if (message) return message;
    }
    return formatFallback(fallback, substitutions);
  };

  const formatNumber = (value, options) => {
    const number = Number(value);
    if (!Number.isFinite(number)) return String(value);
    const locale = getUILanguage();
    try {
      return number.toLocaleString(locale, options);
    } catch (_) {
      return number.toLocaleString(undefined, options);
    }
  };

  const setTemplatedNodes = (element, key, nodeBuilders, fallback = "") => {
    if (!element) return;
    const doc = element.ownerDocument || global.document;
    const sentinels = nodeBuilders.map((_, index) => `\uE000${index}\uE001`);
    const message = t(key, sentinels, fallback);
    if (!message) return;

    const fragment = doc.createDocumentFragment();
    for (const part of message.split(/(\uE000\d+\uE001)/)) {
      if (!part) continue;
      const tokenMatch = /^\uE000(\d+)\uE001$/.exec(part);
      if (tokenMatch) {
        const builder = nodeBuilders[Number(tokenMatch[1])];
        const node = typeof builder === "function" ? builder(doc) : builder;
        if (node) fragment.append(node);
      } else {
        fragment.append(doc.createTextNode(part));
      }
    }
    element.replaceChildren(fragment);
  };

  const applyDocumentLocale = (doc = global.document) => {
    if (!doc?.documentElement) return;
    doc.documentElement.lang = getUILanguage();
    const direction = t("@@bidi_dir");
    if (direction === "ltr" || direction === "rtl") doc.documentElement.dir = direction;
  };

  const applyI18n = (root = global.document) => {
    if (!root) return;
    if (root.nodeType === 9) applyDocumentLocale(root);

    for (const element of root.querySelectorAll("[data-i18n]")) {
      const key = element.getAttribute("data-i18n");
      if (!key) continue;
      if (element.hasAttribute("data-i18n-code")) {
        const snippets = element.getAttribute("data-i18n-code").split("|");
        setTemplatedNodes(element, key, snippets.map((snippet) => (doc) => {
          const code = doc.createElement("code");
          code.textContent = snippet;
          return code;
        }));
        continue;
      }
      const args = element.hasAttribute("data-i18n-args")
        ? element.getAttribute("data-i18n-args").split("|")
        : undefined;
      const message = t(key, args);
      if (message) element.textContent = message;
    }

    const attributeBindings = [
      ["data-i18n-title", "title"],
      ["data-i18n-aria-label", "aria-label"],
      ["data-i18n-placeholder", "placeholder"]
    ];
    for (const [dataAttribute, targetAttribute] of attributeBindings) {
      for (const element of root.querySelectorAll(`[${dataAttribute}]`)) {
        const key = element.getAttribute(dataAttribute);
        const message = key ? t(key) : "";
        if (message) element.setAttribute(targetAttribute, message);
      }
    }
  };

  global.ElementSnapshotI18n = {
    t,
    getUILanguage,
    formatNumber,
    setTemplatedNodes,
    applyDocumentLocale,
    applyI18n
  };
  if (typeof module !== "undefined" && module.exports) module.exports = global.ElementSnapshotI18n;
})(typeof globalThis !== "undefined" ? globalThis : this);
