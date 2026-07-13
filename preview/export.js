(function (global) {
  "use strict";

  const encoder = new TextEncoder();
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
      for (let bit = 0; bit < 8; bit += 1) value = (value & 1) ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1);
      table[index] = value >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  function joinBytes(parts) {
    const length = parts.reduce((total, part) => total + part.length, 0);
    const output = new Uint8Array(length);
    let offset = 0;
    for (const part of parts) {
      output.set(part, offset);
      offset += part.length;
    }
    return output;
  }

  function view(length) {
    const bytes = new Uint8Array(length);
    return { bytes, data: new DataView(bytes.buffer) };
  }

  class ZipArchive {
    constructor(date = new Date()) {
      this.entries = [];
      this.date = date;
    }

    add(name, value) {
      const data = typeof value === "string" ? encoder.encode(value) : value;
      this.entries.push({ name, data, crc: crc32(data) });
    }

    build() {
      const localParts = [];
      const centralParts = [];
      let localOffset = 0;
      const dosTime = (this.date.getHours() << 11) | (this.date.getMinutes() << 5) | (this.date.getSeconds() >> 1);
      const dosDate = ((this.date.getFullYear() - 1980) << 9) | ((this.date.getMonth() + 1) << 5) | this.date.getDate();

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

  function decodeDataUrl(url) {
    const match = /^data:([^;,]*)(;base64)?,([\s\S]*)$/i.exec(url);
    if (!match) throw new Error("Invalid data URL");
    const mime = (match[1] || "text/plain").toLowerCase();
    if (match[2]) {
      const binary = atob(match[3].replace(/\s/g, ""));
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      return { mime, bytes };
    }
    return { mime, bytes: encoder.encode(decodeURIComponent(match[3])) };
  }

  function cleanName(value) {
    return (value || "asset")
      .replace(/[?#].*$/, "")
      .replace(/[^a-z0-9._-]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 70) || "asset";
  }

  function assetName(sequence, source, mime) {
    let base = "asset";
    try { base = new URL(source).pathname.split("/").pop() || base; } catch (_) {}
    base = cleanName(base);
    const extension = mimeExtensions[mime.split(";")[0].toLowerCase()];
    if (extension && !new RegExp(`\\.${extension}$`, "i").test(base)) base = `${base.replace(/\.[a-z0-9]{1,8}$/i, "")}.${extension}`;
    return `assets/${String(sequence).padStart(3, "0")}-${base}`;
  }

  async function bundleSnapshot(html, requested = {}, progress = () => {}) {
    const options = {
      extractEmbedded: true,
      extractSvg: true,
      includeRemote: true,
      maxAssetBytes: 25 * 1024 * 1024,
      maxTotalBytes: 100 * 1024 * 1024,
      ...requested
    };
    const documentCopy = new DOMParser().parseFromString(html, "text/html");
    const archive = new ZipArchive();
    const warnings = [];
    const localized = new Map();
    let assetCount = 0;
    let totalAssetBytes = 0;

    function contentRoots() {
      const roots = [documentCopy];
      for (let index = 0; index < roots.length; index += 1) {
        for (const template of roots[index].querySelectorAll("template")) roots.push(template.content);
      }
      return roots;
    }

    function queryAll(selector) {
      return contentRoots().flatMap((root) => [...root.querySelectorAll(selector)]);
    }

    function findById(id, preferredRoot) {
      const escaped = CSS.escape(id);
      const preferred = preferredRoot?.querySelector?.(`#${escaped}`);
      if (preferred) return preferred;
      for (const root of contentRoots()) {
        const match = root.querySelector?.(`#${escaped}`);
        if (match) return match;
      }
      return null;
    }

    function store(bytes, mime, source) {
      if (bytes.length > options.maxAssetBytes) throw new Error(`asset exceeds ${Math.round(options.maxAssetBytes / 1048576)} MB limit`);
      if (totalAssetBytes + bytes.length > options.maxTotalBytes) throw new Error(`bundle exceeds ${Math.round(options.maxTotalBytes / 1048576)} MB asset limit`);
      assetCount += 1;
      totalAssetBytes += bytes.length;
      const name = assetName(assetCount, source, mime);
      archive.add(name, bytes);
      progress({ phase: "assets", assetCount, totalAssetBytes, current: source });
      return name;
    }

    async function localize(raw, label) {
      if (!raw || raw.startsWith("#")) return raw;
      if (raw.startsWith("data:") && !options.extractEmbedded) return raw;
      if (/^https?:/i.test(raw) && !options.includeRemote) return raw;
      if (!/^(data:|https?:)/i.test(raw)) return raw;

      let cacheKey = raw;
      let suffix = "";
      if (/^https?:/i.test(raw)) {
        const parsed = new URL(raw);
        suffix = parsed.hash;
        parsed.hash = "";
        cacheKey = parsed.href;
      }
      if (localized.has(cacheKey)) return localized.get(cacheKey) + suffix;

      try {
        let bytes;
        let mime;
        if (raw.startsWith("data:")) {
          ({ bytes, mime } = decodeDataUrl(raw));
        } else {
          const response = await fetch(cacheKey, { credentials: "omit", referrerPolicy: "no-referrer" });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const blob = await response.blob();
          mime = blob.type || "application/octet-stream";
          bytes = new Uint8Array(await blob.arrayBuffer());
        }
        const local = store(bytes, mime, label || cacheKey);
        localized.set(cacheKey, local);
        return local + suffix;
      } catch (error) {
        warnings.push(`${label || raw}: ${error.message}`);
        return raw;
      }
    }

    const references = [
      ["img[src],input[type=image][src],audio[src],video[src],source[src]", "src"],
      ["video[poster]", "poster"],
      ["object[data]", "data"],
      ["image[href],use[href]", "href"],
      ["image[xlink\\:href],use[xlink\\:href]", "xlink:href"]
    ];
    for (const [selector, attribute] of references) {
      for (const node of queryAll(selector)) {
        const original = node.getAttribute(attribute);
        node.setAttribute(attribute, await localize(original, original));
      }
    }

    async function rewriteCss(css) {
      const matches = [...css.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi)];
      let output = css;
      for (let index = matches.length - 1; index >= 0; index -= 1) {
        const match = matches[index];
        const replacement = await localize(match[2], match[2]);
        output = `${output.slice(0, match.index)}url("${replacement.replace(/"/g, "%22")}")${output.slice(match.index + match[0].length)}`;
      }
      return output;
    }

    for (const node of queryAll("[style]")) node.setAttribute("style", await rewriteCss(node.getAttribute("style")));
    for (const style of queryAll("style")) style.textContent = await rewriteCss(style.textContent);

    if (options.extractSvg) {
      const definitionSprites = queryAll("svg[data-element-snapshot-definitions]");
      const svgs = queryAll("svg:not([data-element-snapshot-definitions])").filter((svg) => !svg.parentElement?.closest("svg"));

      function referencedIds(root) {
        const ids = new Set();
        for (const node of [root, ...root.querySelectorAll("*")]) {
          for (const attribute of [...node.attributes]) {
            const value = attribute.value;
            if ((attribute.name === "href" || attribute.name === "xlink:href") && value.startsWith("#") && value.length > 1) ids.add(value.slice(1));
            for (const match of value.matchAll(/url\(\s*['"]?#([^)'"\s]+)['"]?\s*\)/gi)) ids.add(match[1]);
          }
        }
        return ids;
      }

      function attachDefinitions(svg) {
        const pending = [...referencedIds(svg)];
        const copied = new Set();
        let defs = null;
        while (pending.length) {
          const id = pending.shift();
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
      definitionSprites.forEach((sprite) => sprite.remove());
    }

    documentCopy.querySelector("base")?.remove();
    const bundledHtml = `<!doctype html>\n${documentCopy.documentElement.outerHTML}`;
    archive.add("index.html", bundledHtml);
    progress({ phase: "complete", assetCount, totalAssetBytes });
    return { blob: archive.build(), html: bundledHtml, assetCount, totalAssetBytes, warnings };
  }

  global.ElementSnapshotExport = { ZipArchive, bundleSnapshot, crc32, decodeDataUrl, cleanName };
  if (typeof module !== "undefined" && module.exports) module.exports = global.ElementSnapshotExport;
})(typeof globalThis !== "undefined" ? globalThis : this);
