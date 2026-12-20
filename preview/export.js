(function (global) {
  "use strict";

  const t = (key, substitutions, fallback = "") => {
    if (global.ElementSnapshotI18n) return global.ElementSnapshotI18n.t(key, substitutions, fallback);
    if (!fallback || substitutions === undefined || substitutions === null) return fallback;
    const list = Array.isArray(substitutions) ? substitutions : [substitutions];
    return fallback.replace(/\$(\d+)/g, (match, index) => (list[Number(index) - 1] === undefined ? match : String(list[Number(index) - 1])));
  };
  const formatNumber = (value) => (global.ElementSnapshotI18n ? global.ElementSnapshotI18n.formatNumber(value) : Number(value).toLocaleString());

  const encoder = new TextEncoder();
  const maxZipEntries = 65535;
  const mimeExtensions = {
    "image/avif": "avif", "image/bmp": "bmp", "image/gif": "gif", "image/jpeg": "jpg",
    "image/png": "png", "image/svg+xml": "svg", "image/webp": "webp", "image/x-icon": "ico",
    "font/otf": "otf", "font/ttf": "ttf", "font/woff": "woff", "font/woff2": "woff2",
    "video/mp4": "mp4", "video/webm": "webm", "audio/mpeg": "mp3", "audio/ogg": "ogg"
  };

  const crcTable = (() => {
    const table = new Uint32Array(256);
    for (let index = 0; index < 256; index += 1) {
      let value = index;
      for (let bit = 0; bit < 8; bit += 1) value = (value % 2) ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1);
      table[index] = value >>> 0;
    }
    return table;
  })();

  const crc32 = (bytes) => {
    let crc = 0xffffffff;
    for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  };

  const joinBytes = (parts) => {
    const length = parts.reduce((total, part) => total + part.length, 0);
    const output = new Uint8Array(length);
    let offset = 0;
    for (const part of parts) {
      output.set(part, offset);
      offset += part.length;
    }
    return output;
  };

  const view = (length) => {
    const bytes = new Uint8Array(length);
    return { bytes, data: new DataView(bytes.buffer) };
  };

  class ZipArchive {
    constructor(date = new Date()) {
      this.entries = [];
      this.date = date;
    }

    add(name, value) {
      if (this.entries.length >= maxZipEntries) throw new Error(t("errorZipEntryLimit", [formatNumber(maxZipEntries)], "ZIP exceeds the $1 entry limit"));
      const data = typeof value === "string" ? encoder.encode(value) : value;
      this.entries.push({ name, data, crc: crc32(data) });
    }

    build() {
      const localParts = [];
      const centralParts = [];
      let localOffset = 0;
      const dosTime = (this.date.getUTCHours() << 11) | (this.date.getUTCMinutes() << 5) | (this.date.getUTCSeconds() >> 1);
      const dosDate = ((this.date.getUTCFullYear() - 1980) << 9) | ((this.date.getUTCMonth() + 1) << 5) | this.date.getUTCDate();

      for (const entry of this.entries) {
        const name = encoder.encode(entry.name);
        const local = view(30);
        local.data.setUint32(0, 0x04034b50, true);
        local.data.setUint16(4, 20, true);
        local.data.setUint16(6, 0x0800, true);
        local.data.setUint16(10, dosTime, true);
        local.data.setUint16(12, dosDate, true);
        local.data.setUint32(14, entry.crc, true);
        local.data.setUint32(18, entry.data.length, true);
        local.data.setUint32(22, entry.data.length, true);
        local.data.setUint16(26, name.length, true);
        localParts.push(local.bytes, name, entry.data);

        const central = view(46);
        central.data.setUint32(0, 0x02014b50, true);
        central.data.setUint16(4, 20, true);
        central.data.setUint16(6, 20, true);
        central.data.setUint16(8, 0x0800, true);
        central.data.setUint16(12, dosTime, true);
        central.data.setUint16(14, dosDate, true);
        central.data.setUint32(16, entry.crc, true);
        central.data.setUint32(20, entry.data.length, true);
        central.data.setUint32(24, entry.data.length, true);
        central.data.setUint16(28, name.length, true);
        central.data.setUint32(42, localOffset, true);
        centralParts.push(central.bytes, name);
        localOffset += local.bytes.length + name.length + entry.data.length;
      }

      const centralBytes = joinBytes(centralParts);
      const end = view(22);
      end.data.setUint32(0, 0x06054b50, true);
      end.data.setUint16(8, this.entries.length, true);
      end.data.setUint16(10, this.entries.length, true);
      end.data.setUint32(12, centralBytes.length, true);
      end.data.setUint32(16, localOffset, true);
      return new Blob([...localParts, centralBytes, end.bytes], { type: "application/zip" });
    }
  }

  const decodeDataUrl = (url, maxBytes = Infinity) => {
    const match = /^data:([^,]*),([\s\S]*)$/i.exec(url);
    if (!match) throw new Error(t("errorInvalidDataUrl", undefined, "Invalid data URL"));
    const parameters = match[1].split(";");
    const mime = (parameters[0] || "text/plain").toLowerCase();
    if (parameters.slice(1).some((value) => value.toLowerCase() === "base64")) {
      if (match[2].length > Math.ceil(maxBytes / 3) * 4 + 1024) throw new Error(t("errorEncodedDataUrlLimit", undefined, "asset exceeds encoded data URL limit"));
      const encoded = match[2].replace(/\s/g, "");
      if (encoded.length > Math.ceil(maxBytes / 3) * 4 + 4) throw new Error(t("errorEncodedDataUrlLimit", undefined, "asset exceeds encoded data URL limit"));
      const binary = atob(encoded);
      if (binary.length > maxBytes) throw new Error(t("errorDecodedDataUrlLimit", undefined, "asset exceeds decoded data URL limit"));
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      return { mime, bytes };
    }
    if (match[2].length > maxBytes * 3) throw new Error(t("errorEncodedDataUrlLimit", undefined, "asset exceeds encoded data URL limit"));
    const encoded = encoder.encode(match[2]);
    let length = 0;
    for (let index = 0; index < encoded.length; index += 1) {
      if (length >= maxBytes) throw new Error(t("errorDecodedDataUrlLimit", undefined, "asset exceeds decoded data URL limit"));
      if (encoded[index] === 37) {
        const hex = String.fromCharCode(encoded[index + 1], encoded[index + 2]);
        if (!/^[a-f0-9]{2}$/i.test(hex)) throw new Error(t("errorInvalidDataUrlEscape", undefined, "Invalid data URL escape"));
        encoded[length++] = parseInt(hex, 16);
        index += 2;
      } else encoded[length++] = encoded[index];
    }
    return { mime, bytes: encoded.slice(0, length) };
  };

  const cleanName = (value) => {
    return (value || "asset")
      .replace(/[?#].*$/, "")
      .replace(/[^a-z0-9._-]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 70) || "asset";
  };

  const assetName = (sequence, source, mime) => {
    let base = "asset";
    try { base = new URL(source).pathname.split("/").pop() || base; } catch (_) {}
    base = cleanName(base);
    const extension = mimeExtensions[mime.split(";")[0].toLowerCase()];
    if (extension && !new RegExp(`\\.${extension}$`, "i").test(base)) base = `${base.replace(/\.[a-z0-9]{1,8}$/i, "")}.${extension}`;
    return `assets/${String(sequence).padStart(3, "0")}-${base}`;
  };

  const bundleSnapshot = async (html, requested = {}, progress = () => {}) => {
    const options = {
      extractEmbedded: true,
      extractSvg: true,
      maxAssetBytes: 25 * 1024 * 1024,
      maxTotalBytes: 100 * 1024 * 1024,
      maxAssetCount: 5000,
      maxHtmlBytes: 50 * 1024 * 1024,
      ...requested
    };
    if (typeof html !== "string" || html.length > options.maxHtmlBytes) throw new Error(t("errorSnapshotHtmlLimit", undefined, "snapshot HTML exceeds safety limit"));
    const documentCopy = new DOMParser().parseFromString(html, "text/html");
    const archive = new ZipArchive();
    const warnings = [];
    const localized = new Map();
    let assetCount = 0;
    let totalAssetBytes = 0;

    const roots = [documentCopy];
    for (let index = 0; index < roots.length; index += 1) {
      for (const template of roots[index].querySelectorAll("template")) roots.push(template.content);
    }

    const queryAll = (selector) => {
      return roots.flatMap((root) => [...root.querySelectorAll(selector)]);
    };

    const findById = (id, preferredRoot) => {
      const escaped = CSS.escape(id);
      const preferred = preferredRoot?.querySelector?.(`#${escaped}`);
      if (preferred) return preferred;
      for (const root of roots) {
        const match = root.querySelector?.(`#${escaped}`);
        if (match) return match;
      }
      return null;
    };

    const store = (bytes, mime, source) => {
      if (assetCount >= options.maxAssetCount) throw new Error(t("errorBundleAssetCountLimit", [formatNumber(options.maxAssetCount)], "bundle exceeds $1 asset limit"));
      if (bytes.length > options.maxAssetBytes) throw new Error(t("errorBundleSingleAssetSizeLimit", [Math.round(options.maxAssetBytes / 1048576)], "asset exceeds $1 MB limit"));
      if (totalAssetBytes + bytes.length > options.maxTotalBytes) throw new Error(t("errorBundleTotalAssetSizeLimit", [Math.round(options.maxTotalBytes / 1048576)], "bundle exceeds $1 MB asset limit"));
      assetCount += 1;
      totalAssetBytes += bytes.length;
      const name = assetName(assetCount, source, mime);
      archive.add(name, bytes);
      progress({ phase: "assets", assetCount, totalAssetBytes, current: source });
      return name;
    };

    const localize = async (raw, label) => {
      if (!raw || raw.startsWith("#")) return raw;
      if (/^data:/i.test(raw) && !options.extractEmbedded) return raw;
      if (localized.has(raw)) return localized.get(raw);
      if (/^https?:/i.test(raw)) {
        warnings.push(`${(label || raw).slice(0, 160)}: remote asset references are not included`);
        localized.set(raw, "");
        return "";
      }
      if (!/^data:/i.test(raw)) return /^blob:/i.test(raw) ? "" : raw;

      try {
        if (assetCount >= options.maxAssetCount) throw new Error(t("errorBundleAssetCountLimit", [formatNumber(options.maxAssetCount)], "bundle exceeds $1 asset limit"));
        const { bytes, mime } = decodeDataUrl(raw, Math.min(options.maxAssetBytes, options.maxTotalBytes - totalAssetBytes));
        const local = store(bytes, mime, label || raw);
        localized.set(raw, local);
        return local;
      } catch (error) {
        warnings.push(`${(label || raw).slice(0, 160)}: ${error.message}`);
        localized.set(raw, "");
        return "";
      }
    };

    for (const node of queryAll("script,noscript,iframe,object,embed,link")) node.remove();
    for (const node of queryAll("meta[http-equiv]")) {
      if (node.getAttribute("http-equiv").toLowerCase() !== "content-security-policy") node.remove();
    }
    for (const node of queryAll("*")) {
      for (const attribute of [...node.attributes]) {
        const name = attribute.name.toLowerCase();
        if (name.startsWith("on") || name === "srcdoc" || /^(?:javascript|vbscript):/i.test(attribute.value.trim())) {
          node.removeAttribute(attribute.name);
        }
      }
    }

    const references = [
      ["img[src],input[type=image][src],audio[src],video[src],source[src]", "src"],
      ["video[poster]", "poster"],
      ["image[href],use[href]", "href"],
      ["image[xlink\\:href],use[xlink\\:href]", "xlink:href"]
    ];
    for (const [selector, attribute] of references) {
      for (const node of queryAll(selector)) {
        const original = node.getAttribute(attribute);
        node.setAttribute(attribute, await localize(original, original));
      }
    }

    const rewriteCss = async (css) => {
      const output = [];
      let offset = 0;
      for (const match of css.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi)) {
        const replacement = await localize(match[2], match[2]);
        output.push(css.slice(offset, match.index), `url("${replacement.replace(/"/g, "%22")}")`);
        offset = match.index + match[0].length;
      }
      output.push(css.slice(offset));
      return output.join("");
    };

    for (const node of queryAll("[style]")) node.setAttribute("style", await rewriteCss(node.getAttribute("style")));
    for (const style of queryAll("style")) style.textContent = await rewriteCss(style.textContent);

    if (options.extractSvg) {
      const svgs = queryAll("svg:not([data-element-snapshot-definitions])").filter((svg) => !svg.parentElement?.closest("svg"));

      const referencedIds = (root) => {
        const ids = new Set();
        for (const node of [root, ...root.querySelectorAll("*")]) {
          for (const attribute of [...node.attributes]) {
            const { value } = attribute;
            if ((attribute.name === "href" || attribute.name === "xlink:href") && value.startsWith("#") && value.length > 1) ids.add(value.slice(1));
            for (const match of value.matchAll(/url\(\s*['"]?#([^)'"\s]+)['"]?\s*\)/gi)) ids.add(match[1]);
          }
        }
        return ids;
      };

      const attachDefinitions = (svg) => {
        const pending = [...referencedIds(svg)];
        const copied = new Set();
        let defs = null;
        for (let index = 0; index < pending.length; index += 1) {
          const id = pending[index];
          if (copied.has(id)) continue;
          copied.add(id);
          if (svg.querySelector(`#${CSS.escape(id)}`)) continue;
          const source = findById(id, svg.getRootNode());
          if (!source) continue;
          if (!defs) defs = documentCopy.createElementNS("http://www.w3.org/2000/svg", "defs");
          const definition = source.cloneNode(true);
          defs.append(definition);
          for (const nestedId of referencedIds(definition)) {
            if (!copied.has(nestedId)) pending.push(nestedId);
          }
        }
        if (defs) svg.prepend(defs);
      };

      // Extracted files cannot see the document's shared class rules, so inline them again.
      const sharedStyles = new Map();
      for (const style of queryAll("style")) {
        for (const [, name, css] of style.textContent.matchAll(/^\.(e[\w-]*\d)\{(.*)\}$/gm)) sharedStyles.set(name, css);
      }

      // All SVGs first: definitions are cloned from other SVGs and must already carry their styles.
      for (const node of svgs.flatMap((svg) => [svg, ...svg.querySelectorAll("*")])) {
        for (const name of [...node.classList].filter((name) => sharedStyles.has(name))) {
          node.setAttribute("style", sharedStyles.get(name) + (node.hasAttribute("style") ? ";" + node.getAttribute("style") : ""));
          node.classList.remove(name);
        }
        if (node.getAttribute("class") === "") node.removeAttribute("class");
      }

      for (let index = 0; index < svgs.length; index += 1) {
        const svg = svgs[index];
        attachDefinitions(svg);
        if (!svg.hasAttribute("xmlns")) svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
        for (const node of [svg, ...svg.querySelectorAll("*")]) {
          for (const attribute of [...node.attributes]) {
            if (attribute.value.startsWith("assets/")) node.setAttribute(attribute.name, attribute.value.slice(7));
            else if (attribute.value.includes("url(\"assets/")) node.setAttribute(attribute.name, attribute.value.replace(/url\("assets\//g, 'url("'));
          }
        }
        const bytes = encoder.encode(new XMLSerializer().serializeToString(svg));
        try {
          const path = store(bytes, "image/svg+xml", `icon-${index + 1}.svg`);
          const image = documentCopy.createElement("img");
          image.src = path;
          image.alt = svg.getAttribute("aria-label") || svg.querySelector("title")?.textContent || "";
          for (const name of ["style", "width", "height", "class", "role", "aria-hidden"]) {
            if (svg.hasAttribute(name)) image.setAttribute(name, svg.getAttribute(name));
          }
          svg.replaceWith(image);
        } catch (error) {
          warnings.push(`inline SVG ${index + 1}: ${error.message}`);
        }
      }
    }

    documentCopy.querySelector("base")?.remove();
    let contentPolicy = queryAll("meta[http-equiv]").find(
      (node) => node.getAttribute("http-equiv").toLowerCase() === "content-security-policy"
    );
    if (!contentPolicy) {
      contentPolicy = documentCopy.createElement("meta");
      contentPolicy.setAttribute("http-equiv", "Content-Security-Policy");
      documentCopy.head.prepend(contentPolicy);
    }
    contentPolicy.setAttribute(
      "content",
      "default-src 'none'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data: blob:; style-src 'unsafe-inline'; form-action 'none'"
    );
    const bundledHtml = `<!doctype html>\n${documentCopy.documentElement.outerHTML}`;
    archive.add("index.html", bundledHtml);
    progress({ phase: "complete", assetCount, totalAssetBytes });
    return { blob: archive.build(), html: bundledHtml, assetCount, totalAssetBytes, warnings };
  };

  global.ElementSnapshotExport = { ZipArchive, bundleSnapshot, crc32, decodeDataUrl, cleanName };
  if (typeof module !== "undefined" && module.exports) module.exports = global.ElementSnapshotExport;
})(typeof globalThis !== "undefined" ? globalThis : this);
