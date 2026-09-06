(function (global) {
  "use strict";

  const skippedTags = new Set(["SCRIPT", "NOSCRIPT", "STYLE", "LINK", "META", "BASE", "IFRAME", "OBJECT", "EMBED"]);
  const urlAttributes = ["src", "href", "poster", "action", "formaction", "cite", "data", "xlink:href"];
  const maxCaptureNodes = 20000;
  const maxSvgDefinitionNodes = 5000;
  const maxCanvasPixels = 16 * 1024 * 1024;
  const maxFontBytes = 4 * 1024 * 1024;
  const maxSnapshotBytes = 50 * 1024 * 1024;
  const maxSnapshotCharacters = Math.floor(maxSnapshotBytes / 4);
  const visualProperties = new Set([
    "appearance", "aspect-ratio", "backdrop-filter", "box-sizing", "box-shadow", "caption-side", "clear", "clip-path", "color", "content", "cursor", "direction", "display", "filter", "float", "isolation", "mix-blend-mode", "object-fit", "object-position", "opacity", "order", "perspective", "perspective-origin", "pointer-events", "position", "resize", "table-layout", "transform", "transform-origin", "transform-style", "translate", "rotate", "scale", "unicode-bidi", "vertical-align", "visibility", "z-index", "zoom",
    "font-family", "font-feature-settings", "font-kerning", "font-size", "font-stretch", "font-style", "font-variant-caps", "font-variant-ligatures", "font-variant-numeric", "font-weight", "letter-spacing", "line-height", "tab-size", "text-align", "text-align-last", "text-decoration-color", "text-decoration-line", "text-decoration-style", "text-decoration-thickness", "text-indent", "text-overflow", "text-shadow", "text-transform", "text-underline-offset", "text-wrap-mode", "text-wrap-style", "white-space-collapse", "word-break", "word-spacing", "overflow-wrap", "hyphens",
    "background-attachment", "background-blend-mode", "background-clip", "background-color", "background-image", "background-origin", "background-position-x", "background-position-y", "background-repeat", "background-size",
    "align-content", "align-items", "align-self", "column-gap", "flex-basis", "flex-direction", "flex-grow", "flex-shrink", "flex-wrap", "gap", "justify-content", "justify-items", "justify-self", "place-content", "place-items", "place-self", "row-gap",
    "grid-auto-columns", "grid-auto-flow", "grid-auto-rows", "grid-column-end", "grid-column-start", "grid-row-end", "grid-row-start", "grid-template-areas", "grid-template-columns", "grid-template-rows",
    "list-style-image", "list-style-position", "list-style-type", "overflow-x", "overflow-y",
    "writing-mode", "text-orientation", "font-variation-settings", "font-optical-sizing", "font-size-adjust", "color-scheme", "accent-color", "border-collapse", "border-spacing", "empty-cells", "counter-increment", "counter-reset", "counter-set", "mask-mode", "mask-composite", "mask-origin", "mask-clip", "mask-type", "-webkit-text-fill-color", "-webkit-text-stroke-color", "-webkit-text-stroke-width", "-webkit-background-clip"
  ]);
  const visualPropertyFamily = /^(top|right|bottom|left|width|height|min-width|min-height|max-width|max-height|margin-(top|right|bottom|left)|padding-(top|right|bottom|left)|border-(top|right|bottom|left)-(width|style|color)|border-(top-left|top-right|bottom-left|bottom-right)-radius|outline-(width|style|color|offset)|mask-(image|position-x|position-y|repeat|size)|column-(count|gap|width|rule-color|rule-style|rule-width))$/;
  const ignoredStyles = new Set(["animation-play-state", "caret-color", "scroll-behavior", "transition-delay", "transition-duration", "transition-property", "transition-timing-function"]);
  const logicalStyle = /^(block-size|inline-size|inset-(block|inline)|margin-(block|inline)|padding-(block|inline)|max-(block|inline)-size|min-(block|inline)-size|overflow-(block|inline)|overscroll-behavior-(block|inline)|scroll-margin-(block|inline)|scroll-padding-(block|inline))/;
  const htmlSvgOnlyStyle = /^(alignment-baseline|baseline-shift|clip-rule|color-interpolation|dominant-baseline|fill|flood-|lighting-color|marker-|paint-order|shape-rendering|stop-|stroke|text-anchor|vector-effect|cx|cy|d|r|rx|ry|x|y)$/;
  const inheritanceProbes = new Map([
    ["color", "rgb(1, 2, 3)"], ["cursor", "crosshair"], ["direction", "rtl"],
    ["font-family", "monospace"], ["font-size", "37px"], ["font-stretch", "condensed"],
    ["font-style", "italic"], ["font-weight", "900"], ["letter-spacing", "7px"],
    ["line-height", "41px"], ["overflow-wrap", "anywhere"], ["tab-size", "7"],
    ["text-align", "right"], ["text-indent", "13px"], ["text-transform", "uppercase"],
    ["text-wrap-mode", "nowrap"], ["text-wrap-style", "balance"], ["visibility", "hidden"],
    ["white-space-collapse", "preserve"], ["word-break", "break-all"], ["word-spacing", "9px"],
    ["writing-mode", "vertical-rl"], ["text-orientation", "upright"], ["font-variation-settings", '"wght" 541'],
    ["-webkit-text-fill-color", "rgb(1, 2, 3)"], ["-webkit-text-stroke-color", "rgb(4, 5, 6)"], ["-webkit-text-stroke-width", "2px"],
    ["fill", "rgb(4, 5, 6)"], ["fill-opacity", "0.42"], ["fill-rule", "evenodd"],
    ["stroke", "rgb(7, 8, 9)"], ["stroke-width", "3px"]
  ]);

  const parseFontFamilies = (value) => {
    return (value.match(/"[^"]*"|'[^']*'|[^,]+/g) || [])
      .map((family) => family.trim().replace(/^(['"])(.*)\1$/, "$2").toLowerCase())
      .filter(Boolean);
  };

  const safeStyleSheet = (value) => {
    return value.replace(/</g, "\\3c ");
  };

  const escapeHtmlAttribute = (value) => {
    return String(value).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  };

  const isUnsafeUrl = (value, attribute, source) => {
    const normalized = String(value || "").trim();
    if (/^(?:javascript|vbscript):/i.test(normalized)) return true;
    if (!/^data:/i.test(normalized)) return false;
    if (attribute === "action" || attribute === "formaction") return true;
    return (attribute === "href" || attribute === "xlink:href") && source?.localName?.toLowerCase() === "a";
  };

  const containsElement = (parent, element) => {
    for (let node = element; node; node = node.assignedSlot || node.parentNode || node.host) {
      if (node === parent) return true;
    }
    return false;
  };

  const createSnapshotBuilder = ({ options, marker, baselineFrame, signal, onProgress = () => {} }) => {
    let baselineDocument;
    // Match the exported doctype: quirks mode suppresses empty heading/paragraph margins.
    const baselineReady = new Promise((resolve) => {
      if (signal?.aborted || baselineFrame.contentDocument?.compatMode === "CSS1Compat") { resolve(); return; }
      const ready = () => {
        baselineFrame.removeEventListener("load", ready);
        signal?.removeEventListener("abort", ready);
        resolve();
      };
      baselineFrame.addEventListener("load", ready);
      signal?.addEventListener("abort", ready);
      baselineFrame.srcdoc = "<!doctype html><html><head></head><body></body></html>";
    });
    const outputDocument = document.implementation.createHTMLDocument("");
    const baselineCache = new Map();
    const inheritanceCache = new Map();
    const propertyCache = new Map();
    const imageSources = new Map();
    const emptyPseudo = new Map([["content", "none"]]);
    const usedFontFamilies = new Set();
    const styleRoots = new Set([document]);
    let deadline = performance.now() + 8;
    const yieldIfNeeded = () => {
      signal?.throwIfAborted();
      if (performance.now() < deadline) return null;
      return new Promise((resolve) => setTimeout(resolve, 0)).then(() => {
        signal?.throwIfAborted();
        deadline = performance.now() + 8;
      });
    };

    // ponytail: flatten open shadow trees for portable HTML; remap scoped IDs if collisions need support.
    const childNodes = (source) => source.shadowRoot?.childNodes
      || (source.localName === "slot" && source.getRootNode() instanceof ShadowRoot ? source.assignedNodes({ flatten: true }) : source.childNodes);

    function* walk(selection) {
      const stack = [{ children: normalizedSelections(selection)[Symbol.iterator](), parent: null }];
      let count = 0;
      while (stack.length) {
        signal?.throwIfAborted();
        const frame = stack[stack.length - 1];
        const { value: source, done } = frame.children.next();
        if (done) { stack.pop(); continue; }
        if (source.nodeType === Node.TEXT_NODE) { yield { source, parent: frame.parent }; continue; }
        if (!(source instanceof Element) || skippedTags.has(source.localName.toUpperCase()) || source.hasAttribute(marker)) continue;
        if (source.matches("picture > source")) continue;
        const computed = getComputedStyle(source);
        if (options.removeHidden && computed.display === "none") continue;
        if (++count > maxCaptureNodes) throw new Error(`Capture exceeds the ${maxCaptureNodes.toLocaleString()} element safety limit`);
        styleRoots.add(source.getRootNode());
        const pair = { source, computed, parent: frame.parent };
        yield pair;
        if (!(source instanceof HTMLTextAreaElement)) stack.push({ children: childNodes(source)[Symbol.iterator](), parent: pair });
      }
    }

    const absolutizeCss = (value, baseUrl = document.baseURI) => {
      return value.replace(/url\((['"]?)(.*?)\1\)/gi, (match, quote, url) => {
        if (!url || /^(data:|blob:|#)/i.test(url)) return match;
        try {
          const absolute = new URL(url, baseUrl);
          const local = absolute.hash && absolute.href.split("#")[0] === location.href.split("#")[0];
          return `url("${(local ? absolute.hash : absolute.href).replace(/"/g, "%22")}")`;
        } catch (_) {
          return match;
        }
      });
    };

    const rememberFonts = (value) => {
      parseFontFamilies(value).forEach((family) => usedFontFamilies.add(family));
    };

    const usedFontFaceCss = async () => {
      const output = [];
      const seenSheets = new WeakSet();
      const seenRules = new Set();

      const visitRules = (rules, baseUrl) => {
        for (const rule of rules) {
          if (rule.type === CSSRule.FONT_FACE_RULE) {
            const family = parseFontFamilies(rule.style.getPropertyValue("font-family"))[0];
            if (!family || !usedFontFamilies.has(family)) continue;
            if (!/url\(/i.test(rule.style.getPropertyValue("src"))) continue;
            const css = absolutizeCss(rule.cssText, baseUrl);
            if (!seenRules.has(css)) {
              seenRules.add(css);
              output.push(css);
            }
          } else if (rule.styleSheet) {
            visitSheet(rule.styleSheet);
          } else if (rule.cssRules) {
            visitRules(rule.cssRules, baseUrl);
          }
        }
      };

      const visitSheet = (styleSheet) => {
        if (!styleSheet || seenSheets.has(styleSheet)) return;
        seenSheets.add(styleSheet);
        try {
          visitRules(styleSheet.cssRules, styleSheet.href || document.baseURI);
        } catch (_) {
          // Firefox blocks cssRules for cross-origin sheets without CORS.
        }
      };

      for (const root of styleRoots) {
        for (const styleSheet of root.styleSheets || []) visitSheet(styleSheet);
        for (const styleSheet of root.adoptedStyleSheets || []) visitSheet(styleSheet);
      }
      const css = output.join("");
      // A page service worker could turn even a cache-only request into a network fetch.
      if (!css || global.navigator.serviceWorker?.controller) return css;
      const embedded = new Map();
      let remainingBytes = maxFontBytes;
      const timeout = AbortSignal.timeout(1000);
      for (const [, , url] of css.matchAll(/url\((['"]?)(.*?)\1\)/gi)) {
        signal?.throwIfAborted();
        if (!remainingBytes || timeout.aborted) break;
        if (embedded.has(url) || !/^https?:/i.test(url)) continue;
        embedded.set(url, url);
        try {
          if (new URL(url).origin !== location.origin) continue;
          // Firefox MV2 needs content.fetch to use the page's cache and origin.
          // ponytail: cache-only same-origin fonts; other sources retain the blocked URL.
          const fetchContext = global.content?.fetch ? global.content : global;
          const response = await fetchContext.fetch(url, {
            cache: "only-if-cached", mode: "same-origin",
            signal: signal ? AbortSignal.any([signal, timeout]) : timeout
          });
          if (!response.ok || !response.body) continue;
          const reader = response.body.getReader();
          const chunks = [];
          try {
            if (Number(response.headers.get("content-length")) > remainingBytes) continue;
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value.byteLength > remainingBytes) throw new Error("Font cache budget exceeded");
              remainingBytes -= value.byteLength;
              chunks.push(value);
            }
            const dataUrl = await new Promise((resolve, reject) => {
              const file = new FileReader();
              file.onload = () => resolve(file.result);
              file.onerror = () => reject(file.error);
              file.readAsDataURL(new Blob(chunks, { type: "application/octet-stream" }));
            });
            embedded.set(url, dataUrl);
          } finally { await reader.cancel(); }
        } catch (_) {
          signal?.throwIfAborted();
          // Cache misses and unreadable fonts must not trigger network requests.
        }
      }
      return css.replace(/url\((['"]?)(.*?)\1\)/gi, (match, quote, url) => embedded.get(url) !== url && embedded.has(url) ? `url("${embedded.get(url)}")` : match);
    };

    const absoluteUrl = (value) => {
      if (!value || value.startsWith("#") || /^(data:|blob:|javascript:)/i.test(value)) return value;
      try { return new URL(value, document.baseURI).href; } catch (_) { return value; }
    };

    const copyState = (source, clone) => {
      if (source instanceof HTMLInputElement) {
        if (["checkbox", "radio"].includes(source.type)) clone.toggleAttribute("checked", source.checked);
        else clone.setAttribute("value", source.value);
      } else if (source instanceof HTMLTextAreaElement) {
        clone.textContent = source.value;
      } else if (source instanceof HTMLOptionElement) {
        clone.toggleAttribute("selected", source.selected);
      } else if (source instanceof HTMLDetailsElement) {
        clone.toggleAttribute("open", source.open);
      }
    };

    const styleMap = (style, source) => {
      const key = source.namespaceURI;
      if (!propertyCache.has(key)) propertyCache.set(key, [...style].filter((property) => isVisualProperty(property, source) && !ignoredStyles.has(property) && !logicalStyle.test(property)));
      const values = new Map();
      for (const property of propertyCache.get(key)) values.set(property, style.getPropertyValue(property));
      return values;
    };

    const elementVariant = (source) => {
      const linkState = source.localName === "a" && source.hasAttribute("href") ? "link" : "plain";
      const inputType = source.localName === "input" ? source.getAttribute("type") || "text" : "";
      return { linkState, inputType, key: `${linkState}|${inputType}` };
    };

    const createCleanElement = (source) => {
      const namespace = source.namespaceURI || "http://www.w3.org/1999/xhtml";
      const clean = baselineDocument.createElementNS(namespace, source.localName);
      const { linkState, inputType } = elementVariant(source);
      if (linkState === "link") clean.setAttribute("href", "#");
      if (inputType) clean.setAttribute("type", inputType);
      return clean;
    };

    const baselineStyle = (source, pseudo) => {
      const namespace = source.namespaceURI || "http://www.w3.org/1999/xhtml";
      const variant = elementVariant(source);
      const key = `${namespace}|${source.localName}|${variant.key}|${pseudo || "element"}`;
      if (baselineCache.has(key)) return baselineCache.get(key);
      const clean = createCleanElement(source);
      baselineDocument.body.append(clean);
      const values = styleMap(baselineFrame.contentWindow.getComputedStyle(clean, pseudo), source);
      clean.remove();
      baselineCache.set(key, values);
      return values;
    };

    const inheritedByDefault = (source) => {
      const namespace = source.namespaceURI || "http://www.w3.org/1999/xhtml";
      const key = `${namespace}|${source.localName}|${elementVariant(source).key}`;
      if (inheritanceCache.has(key)) return inheritanceCache.get(key);
      const wrapperName = namespace === "http://www.w3.org/2000/svg" ? "svg" : "div";
      const wrapper = baselineDocument.createElementNS(namespace, wrapperName);
      for (const [property, value] of inheritanceProbes) wrapper.style.setProperty(property, value);
      const clean = createCleanElement(source);
      wrapper.append(clean);
      baselineDocument.body.append(wrapper);
      const parentStyle = baselineFrame.contentWindow.getComputedStyle(wrapper);
      const childStyle = baselineFrame.contentWindow.getComputedStyle(clean);
      const inherited = new Set();
      for (const property of inheritanceProbes.keys()) {
        if (childStyle.getPropertyValue(property) === parentStyle.getPropertyValue(property)) inherited.add(property);
      }
      wrapper.remove();
      inheritanceCache.set(key, inherited);
      return inherited;
    };

    const isVisualProperty = (property, source) => {
      if (visualProperties.has(property) || visualPropertyFamily.test(property)) return true;
      return source.namespaceURI !== "http://www.w3.org/1999/xhtml" && /^(fill|fill-opacity|fill-rule|stroke(?:-.*)?|paint-order|vector-effect|stop-color|stop-opacity|clip-rule|color-interpolation(?:-filters)?|flood-color|flood-opacity|lighting-color|marker-(?:start|mid|end)|shape-rendering|text-anchor|dominant-baseline|alignment-baseline|baseline-shift|cx|cy|d|r|rx|ry|x|y)$/.test(property);
    };

    const borderSideIsInvisible = (property, values) => {
      const match = /^border-(top|right|bottom|left)-(?:color|style)$/.exec(property);
      return match ? values.get(`border-${match[1]}-width`) === "0px" : false;
    };

    const propertyIsIrrelevant = (property, values) => {
      if (borderSideIsInvisible(property, values)) return true;
      if (property === "perspective-origin" && values.get("perspective") === "none") return true;
      if (property === "transform-origin" && values.get("transform") === "none" && values.get("translate") === "none" && values.get("rotate") === "none" && values.get("scale") === "none") return true;
      if (values.get("outline-style") === "none" && /^outline-(color|width)$/.test(property)) return true;
      if (values.get("column-rule-style") === "none" && /^column-rule-(color|width)$/.test(property)) return true;
      if (values.get("text-decoration-line") === "none" && /^text-decoration-(color|style|thickness)$/.test(property)) return true;
      return false;
    };

    const minimalStyle = (source, pseudo = null, computed = null, parentComputed = null) => {
      const actual = styleMap(computed || getComputedStyle(source, pseudo), source);
      const baseline = baselineStyle(source, pseudo);
      const inherited = pseudo ? inheritanceProbes : inheritedByDefault(source);
      let css = "";
      for (const [property, value] of actual) {
        if (parentComputed && inherited.has(property)) {
          if (value === parentComputed.getPropertyValue(property)) continue;
        } else if (value === baseline.get(property)) continue;
        if (source.namespaceURI === "http://www.w3.org/1999/xhtml" && htmlSvgOnlyStyle.test(property)) continue;
        if (propertyIsIrrelevant(property, actual)) continue;
        css += `${property}:${absolutizeCss(value)};`;
      }
      return css;
    };

    const transitionStyle = (computed, captured) => {
      if (!options.captureAnimations) return "";
      const value = (property) => captured?.get(property) ?? computed.getPropertyValue(property);
      const durations = value("transition-duration") || "0s";
      if (durations.split(",").every((value) => /^\s*(?:0s|0ms)\s*$/.test(value))) return "";
      return ["transition-property", "transition-duration", "transition-delay", "transition-timing-function"]
        .map((property) => `${property}:${value(property)};`)
        .join("");
    };

    const cssPropertyName = (property) => {
      return property.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`).replace(/^ms-/, "-ms-");
    };

    const cssTime = (value) => {
      return `${Number.isFinite(Number(value)) ? Number(value) : 0}ms`;
    };

    const serializeAnimations = (source, copied, sequence, captureIdPrefix) => {
      if (!options.captureAnimations || typeof source.getAnimations !== "function") return "";
      const animations = source.getAnimations().filter((animation) => {
        const { effect } = animation;
        return typeof animation.transitionProperty !== "string"
          && effect && effect.target === source && !effect.pseudoElement && typeof effect.getKeyframes === "function";
      });
      if (!animations.length) return "";

      const id = `${captureIdPrefix}motion-${sequence}`;
      copied.setAttribute("data-es-motion-id", id);
      const names = [];
      const durations = [];
      const delays = [];
      const easings = [];
      const iterations = [];
      const directions = [];
      const fills = [];
      let css = "";

      animations.forEach((animation, animationIndex) => {
        const { effect } = animation;
        const frames = effect.getKeyframes();
        if (frames.length < 2) return;
        const timing = effect.getTiming();
        const computedTiming = effect.getComputedTiming();
        const name = `${id}-${animationIndex}`;
        let keyframes = "";
        for (const frame of frames) {
          const offset = Number.isFinite(frame.computedOffset) ? frame.computedOffset : frame.offset;
          if (!Number.isFinite(offset)) continue;
          let declarations = "";
          for (const [property, value] of Object.entries(frame)) {
            if (["offset", "computedOffset", "easing", "composite"].includes(property)) continue;
            const cssProperty = cssPropertyName(property);
            if (!isVisualProperty(cssProperty, source)) continue;
            declarations += `${cssProperty}:${absolutizeCss(String(value))};`;
          }
          if (frame.easing && frame.easing !== "linear") declarations += `animation-timing-function:${frame.easing};`;
          if (declarations) keyframes += `${Math.max(0, Math.min(100, offset * 100))}%{${declarations}}`;
        }
        if (!keyframes) return;
        css += `@keyframes ${name}{${keyframes}}`;
        names.push(name);
        durations.push(cssTime(computedTiming.duration ?? timing.duration));
        delays.push(cssTime(timing.delay));
        easings.push(timing.easing || "linear");
        iterations.push(timing.iterations === Infinity ? "infinite" : String(timing.iterations ?? 1));
        directions.push(timing.direction || "normal");
        fills.push(timing.fill === "auto" ? "none" : timing.fill || "none");
      });

      if (!names.length) {
        copied.removeAttribute("data-es-motion-id");
        return "";
      }
      css += `[data-es-motion-id="${id}"]{animation-name:${names.join(",")};animation-duration:${durations.join(",")};animation-delay:${delays.join(",")};animation-timing-function:${easings.join(",")};animation-iteration-count:${iterations.join(",")};animation-direction:${directions.join(",")};animation-fill-mode:${fills.join(",")};animation-play-state:running}`;
      return css;
    };

    const stateDifference = (source, previous, computed) => {
      let css = "";
      for (const [property, value] of previous) {
        if (value === computed.getPropertyValue(property)) continue;
        if (ignoredStyles.has(property) || logicalStyle.test(property) || propertyIsIrrelevant(property, previous)) continue;
        if (source.namespaceURI === "http://www.w3.org/1999/xhtml" && htmlSvgOnlyStyle.test(property)) continue;
        css += `${property}:${absolutizeCss(value)}!important;`;
      }
      return css;
    };

    const cleanAttributes = (source, clone, captureBudget) => {
      for (const attribute of [...clone.attributes]) {
        const name = attribute.name.toLowerCase();
        if (name.startsWith("on") || name === "srcdoc" || name === "nonce" || name === marker) clone.removeAttribute(attribute.name);
        if (options.stripPageMetadata && (name === "class" || name.startsWith("data-") || name === "integrity")) clone.removeAttribute(attribute.name);
      }

      for (const attribute of urlAttributes) {
        const value = source.getAttribute(attribute);
        if (isUnsafeUrl(value, attribute, source)) clone.removeAttribute(attribute);
        else if (value) clone.setAttribute(attribute, absoluteUrl(value));
      }

      if (source instanceof HTMLImageElement) {
        const bestSource = source.currentSrc || source.src;
        if (bestSource && !imageSources.has(bestSource)) {
          let captured = absoluteUrl(bestSource);
          const pixels = source.naturalWidth * source.naturalHeight;
          if (!/^data:/i.test(captured) && source.complete && pixels > 0 && captureBudget.canvasPixels + pixels <= maxCanvasPixels) {
            const canvas = outputDocument.createElement("canvas");
            canvas.width = source.naturalWidth;
            canvas.height = source.naturalHeight;
            try {
              canvas.getContext("2d").drawImage(source, 0, 0);
              captured = canvas.toDataURL("image/png");
              captureBudget.canvasPixels += pixels;
              captureBudget.sourceCharacters += captured.length;
            } catch (_) {
              // A loaded cross-origin image without CORS cannot be read locally.
            } finally { canvas.width = canvas.height = 0; }
          }
          imageSources.set(bestSource, captured);
        }
        if (bestSource) clone.setAttribute("src", imageSources.get(bestSource));
        clone.removeAttribute("srcset");
        clone.removeAttribute("sizes");
        clone.removeAttribute("loading");
      }
    };

    const pseudoRule = (source, selector, pseudo, computed, parentComputed) => {
      if (!computed.content || ["none", "normal"].includes(computed.content)) return "";
      rememberFonts(computed.fontFamily);
      return `${selector}${pseudo}{${minimalStyle(source, pseudo, computed, parentComputed)}}`;
    };

    const describe = (element) => {
      if (element.id) return `#${CSS.escape(element.id)}`;
      const parts = [];
      for (let node = element; node?.nodeType === 1 && parts.length < 5; node = node.parentElement) {
        let part = node.tagName.toLowerCase();
        const same = node.parentElement ? [...node.parentElement.children].filter((item) => item.tagName === node.tagName) : [];
        if (same.length > 1) part += `:nth-of-type(${same.indexOf(node) + 1})`;
        parts.unshift(part);
      }
      return parts.join(" > ");
    };

    const createClone = (source, captureBudget) => {
      if (source instanceof HTMLCanvasElement) {
        try {
          const pixels = source.width * source.height;
          if (pixels > maxCanvasPixels || captureBudget.canvasPixels + pixels > maxCanvasPixels) return outputDocument.importNode(source, false);
          captureBudget.canvasPixels += pixels;
          const image = outputDocument.createElement("img");
          image.src = source.toDataURL("image/png");
          image.alt = source.getAttribute("aria-label") || "Captured canvas";
          return image;
        } catch (_) {}
      }
      return outputDocument.importNode(source, false);
    };

    const removeUnusedIds = (clone, css) => {
      const retainedIds = new Set();
      for (const match of css.matchAll(/url\(\s*['"]?#([^)'"\s]+)['"]?\s*\)/gi)) retainedIds.add(match[1]);
      for (const node of [clone, ...clone.querySelectorAll("*")]) {
        for (const name of ["for", "aria-labelledby", "aria-describedby", "aria-controls", "aria-owns", "headers"]) {
          const value = node.getAttribute(name) || "";
          value.trim().split(/\s+/).filter(Boolean).forEach((id) => retainedIds.add(id));
        }
        for (const id of localSvgReferences(node)) retainedIds.add(id);
        for (const name of ["href", "xlink:href"]) {
          const value = node.getAttribute(name) || "";
          for (const match of value.matchAll(/#([\w:.-]+)/g)) retainedIds.add(match[1]);
        }
      }
      for (const node of [clone, ...clone.querySelectorAll("[id]")]) {
        if (node.id && !retainedIds.has(node.id)) node.removeAttribute("id");
      }
    };

    const findElementByIdDeep = (id) => {
      for (const root of styleRoots) {
        const match = root.getElementById?.(id);
        if (match) return match;
      }
      return null;
    };

    const localSvgReferences = (node) => {
      const ids = new Set();
      for (const attribute of [...node.attributes]) {
        const { value } = attribute;
        if ((attribute.name === "href" || attribute.name === "xlink:href") && value.startsWith("#") && value.length > 1) {
          ids.add(value.slice(1));
        }
        for (const match of value.matchAll(/url\(\s*['"]?#([^)'"\s]+)['"]?\s*\)/gi)) ids.add(match[1]);
      }
      return ids;
    };

    const sanitizeSvgDefinition = (definition) => {
      definition.querySelectorAll("script,noscript,iframe,object,embed").forEach((node) => node.remove());
      for (const node of [definition, ...definition.querySelectorAll("*")]) {
        for (const attribute of [...node.attributes]) {
          const name = attribute.name.toLowerCase();
          if (name.startsWith("on") || name === "srcdoc" || isUnsafeUrl(attribute.value, name, node)) {
            node.removeAttribute(attribute.name);
          }
        }
      }
    };

    const cloneSvgDefinition = async (source, captureBudget) => {
      const chargeElement = (element) => {
        captureBudget.svgDefinitionNodes += 1;
        if (captureBudget.svgDefinitionNodes > maxSvgDefinitionNodes) throw new Error("Referenced SVG definitions exceed the element safety limit");
        for (const attribute of element.attributes) captureBudget.sourceCharacters += attribute.name.length + attribute.value.length;
        if (captureBudget.sourceCharacters > maxSnapshotCharacters) throw new Error("Capture source exceeds the text safety limit");
      };
      chargeElement(source);
      const definition = outputDocument.importNode(source, false);
      const queue = [{ source, clone: definition, parentComputed: getComputedStyle(source.parentElement || source) }];
      for (let index = 0; index < queue.length; index += 1) {
        const pair = queue[index];
        const computed = getComputedStyle(pair.source);
        rememberFonts(computed.fontFamily);
        const css = minimalStyle(pair.source, null, computed, pair.parentComputed);
        captureBudget.sourceCharacters += css.length;
        if (captureBudget.sourceCharacters > maxSnapshotCharacters) throw new Error("Capture source exceeds the text safety limit");
        pair.clone.setAttribute("style", css);
        for (const child of pair.source.childNodes) {
          if (child.nodeType === Node.TEXT_NODE) {
            captureBudget.sourceCharacters += child.data.length;
            if (captureBudget.sourceCharacters > maxSnapshotCharacters) throw new Error("Capture source exceeds the text safety limit");
            pair.clone.append(child.cloneNode());
          } else if (child instanceof Element && !skippedTags.has(child.localName.toUpperCase())) {
            chargeElement(child);
            const childClone = outputDocument.importNode(child, false);
            pair.clone.append(childClone);
            queue.push({ source: child, clone: childClone, parentComputed: computed });
          }
        }
        const pause = yieldIfNeeded();
        if (pause) await pause;
      }
      return definition;
    }

    const referencedSvgDefinitions = async (clone, captureBudget, css) => {
      const pending = [];
      for (const match of css.matchAll(/url\(\s*['"]?#([^)'"\s]+)['"]?\s*\)/gi)) pending.push(match[1]);
      const presentIds = new Set();
      for (const node of [clone, ...clone.querySelectorAll("*")]) {
        pending.push(...localSvgReferences(node));
        if (node.id) presentIds.add(node.id);
      }
      const copiedIds = new Set();
      const definitions = [];

      for (let index = 0; index < pending.length; index += 1) {
        const id = pending[index];
        if (copiedIds.has(id)) continue;
        copiedIds.add(id);
        if (presentIds.has(id)) continue;
        const source = findElementByIdDeep(id);
        if (!source || source.namespaceURI !== "http://www.w3.org/2000/svg") continue;
        const definition = await cloneSvgDefinition(source, captureBudget);
        sanitizeSvgDefinition(definition);
        definitions.push(definition);
        for (const node of [definition, ...definition.querySelectorAll("*")]) {
          if (node.id) presentIds.add(node.id);
          for (const nestedId of localSvgReferences(node)) {
            if (!copiedIds.has(nestedId)) pending.push(nestedId);
          }
        }
      }

      if (!definitions.length) return "";
      const sprite = outputDocument.createElementNS("http://www.w3.org/2000/svg", "svg");
      sprite.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      sprite.setAttribute("aria-hidden", "true");
      sprite.setAttribute("data-element-snapshot-definitions", "");
      sprite.setAttribute("width", "0");
      sprite.setAttribute("height", "0");
      sprite.setAttribute("style", "position:absolute;width:0;height:0;overflow:hidden");
      const defs = outputDocument.createElementNS("http://www.w3.org/2000/svg", "defs");
      definitions.forEach((definition) => defs.append(definition));
      sprite.append(defs);
      return sprite.outerHTML;
    }

    const captureHoverState = async (element) => {
      const state = new Map();
      for (const { source, computed } of walk(element)) {
        if (!computed) continue;
        let pseudos = null;
        if (options.capturePseudo) {
          for (const pseudo of ["::before", "::after"]) {
            const style = getComputedStyle(source, pseudo);
            if (style.content && !["none", "normal"].includes(style.content)) {
              if (!pseudos) pseudos = new Map();
              pseudos.set(pseudo, styleMap(style, source));
            }
          }
        }
        state.set(source, { root: element, values: styleMap(computed, source), pseudos });
        const pause = yieldIfNeeded();
        if (pause) await pause;
      }
      return state;
    }

    const captureTransitionState = async (selection) => {
      const state = new Map();
      for (const { source, computed } of walk(selection)) {
        if (!computed) continue;
        if (!computed.transitionDuration.split(",").every((value) => /^\s*0(?:ms|s)\s*$/.test(value))) {
          state.set(source, new Map([
            ["transition-property", computed.transitionProperty],
            ["transition-duration", computed.transitionDuration],
            ["transition-delay", computed.transitionDelay],
            ["transition-timing-function", computed.transitionTimingFunction]
          ]));
        }
        const pause = yieldIfNeeded();
        if (pause) await pause;
      }
      return state;
    }

    const normalizedSelections = (selection) => {
      const candidates = [...new Set((Array.isArray(selection) ? selection : [selection]).map((element) => element === document.documentElement ? document.body : element))].filter((element) => element?.isConnected);
      return candidates
        .filter((element) => !candidates.some((other) => other !== element && containsElement(other, element)))
        .sort((left, right) => left.compareDocumentPosition(right) & Node.DOCUMENT_POSITION_PRECEDING ? 1 : -1);
    }

    const buildSnapshot = async (selection, hoverState = new Map(), settings = {}) => {
      await baselineReady;
      signal?.throwIfAborted();
      baselineDocument = baselineFrame.contentDocument;
      const captureIdPrefix = String(settings.idPrefix || "").replace(/[^a-z0-9_-]/gi, "");
      const elements = normalizedSelections(selection);
      if (!elements.length) throw new Error("No selectable elements remain on the page.");
      const captureBudget = { canvasPixels: 0, sourceCharacters: 0, svgDefinitionNodes: 0 };
      const clones = [];
      const copiedElements = new WeakMap();
      let outputCharacters = 0;
      let nodeCount = 0;
      let pseudoCss = "";
      let hoverCss = "";
      let motionCss = "";

      for (const pair of walk(elements)) {
        const { source, computed, parent } = pair;
        if (!computed) {
          captureBudget.sourceCharacters += source.data.length;
          outputCharacters += source.data.length;
          if (captureBudget.sourceCharacters > maxSnapshotCharacters || outputCharacters > maxSnapshotCharacters) throw new Error("Capture source exceeds the text safety limit");
          parent.clone.append(outputDocument.createTextNode(source.data));
          continue;
        }
        for (const attribute of source.attributes) captureBudget.sourceCharacters += attribute.name.length + attribute.value.length;
        if (source instanceof HTMLTextAreaElement || source instanceof HTMLInputElement) captureBudget.sourceCharacters += source.value.length;
        if (captureBudget.sourceCharacters > maxSnapshotCharacters) throw new Error("Capture source exceeds the text safety limit");
        const copied = createClone(source, captureBudget);
        pair.clone = copied;
        copiedElements.set(source, copied);
        if (parent) parent.clone.append(copied);
        else clones.push(copied);
        const parentComputed = source.localName === "svg" ? null : parent?.computed;
        rememberFonts(computed.fontFamily);
        copyState(source, copied);
        cleanAttributes(source, copied, captureBudget);
        if (captureBudget.sourceCharacters > maxSnapshotCharacters) throw new Error("Capture source exceeds the text safety limit");
        const css = minimalStyle(source, null, computed, parentComputed) + transitionStyle(computed, settings.transitionState?.get(source));
        if (css) copied.setAttribute("style", css);
        else copied.removeAttribute("style");
        for (const attribute of copied.attributes) outputCharacters += attribute.name.length + attribute.value.length;
        if (source instanceof HTMLTextAreaElement) outputCharacters += source.value.length;

        const id = `es-${captureIdPrefix}${nodeCount}`;
        const selector = `[data-es-id="${id}"]`;
        const hovered = hoverState.get(source);
        const addHoverRule = (difference, pseudo = "") => {
          if (!difference) return;
          copied.setAttribute("data-es-id", id);
          const trigger = copiedElements.get(hovered.root) || copied;
          if (!trigger.hasAttribute("data-es-hover-id")) trigger.setAttribute("data-es-hover-id", id);
          const triggerSelector = `[data-es-hover-id="${trigger.getAttribute("data-es-hover-id")}"]:hover`;
          hoverCss += `${triggerSelector}${trigger === copied ? "" : ` ${selector}`}${pseudo}{${difference}}`;
        };
        if (hovered) addHoverRule(stateDifference(source, hovered.values, computed));
        if (options.capturePseudo) {
          for (const pseudo of ["::before", "::after"]) {
            const style = getComputedStyle(source, pseudo);
            const rule = pseudoRule(source, selector, pseudo, style, computed);
            if (rule) { copied.setAttribute("data-es-id", id); pseudoCss += rule; }
            if (hovered) addHoverRule(stateDifference(source, hovered.pseudos?.get(pseudo) || emptyPseudo, style), pseudo);
          }
        }
        hoverState.delete(source);
        motionCss += serializeAnimations(source, copied, nodeCount, captureIdPrefix);
        if (outputCharacters + pseudoCss.length + hoverCss.length + motionCss.length > maxSnapshotCharacters) throw new Error("Capture output exceeds the text safety limit");
        nodeCount += 1;
        const pause = yieldIfNeeded();
        if (pause) { onProgress(nodeCount); await pause; }
      }

      if (!clones.length) throw new Error("No visible selectable elements remain on the page.");
      const outputContainer = outputDocument.createElement("div");
      clones.forEach((copied) => outputContainer.append(copied));
      if (options.stripPageMetadata) removeUnusedIds(outputContainer, pseudoCss + hoverCss + motionCss);

      const rects = elements.map((element) => element.getBoundingClientRect());
      const capturesWholePage = elements.length === 1 && elements[0] === document.body;
      const language = escapeHtmlAttribute(document.documentElement.lang || "en");
      const svgDefinitions = await referencedSvgDefinitions(outputContainer, captureBudget, pseudoCss + hoverCss + motionCss);
      const fontFaceCss = await usedFontFaceCss();
      if (outputCharacters + pseudoCss.length + hoverCss.length + motionCss.length + svgDefinitions.length + fontFaceCss.length > maxSnapshotCharacters) throw new Error("Capture output exceeds the text safety limit");
      const rootComputed = getComputedStyle(document.documentElement);
      const rootBackground = capturesWholePage
        ? `background-color:${rootComputed.backgroundColor};background-image:${absolutizeCss(rootComputed.backgroundImage)};background-position:${rootComputed.backgroundPosition};background-repeat:${rootComputed.backgroundRepeat};background-size:${rootComputed.backgroundSize};`
        : "";
      const safeRootBackground = escapeHtmlAttribute(rootBackground);
      const bodyMarkup = capturesWholePage
        ? clones[0].outerHTML.replace(/<\/body>$/i, `${svgDefinitions}</body>`)
        : `<body>${clones.map((copied) => copied.outerHTML).join("\n")}${svgDefinitions}</body>`;
      const motionReset = options.captureAnimations ? "" : "animation-play-state:paused!important;transition:none!important";
      const capturedCss = safeStyleSheet(`${fontFaceCss}html,body{margin:0;min-height:100%;background:transparent}body{overflow:auto}*,*::before,*::after{${motionReset}}${pseudoCss}${hoverCss}${motionCss}`);
      const inertContentPolicy = "default-src 'none'; img-src data: blob:; media-src data: blob:; font-src data: blob:; style-src 'unsafe-inline'; form-action 'none'";
      const html = `<!doctype html>\n<html lang="${language}"${safeRootBackground ? ` style="${safeRootBackground}"` : ""}><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${inertContentPolicy}"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Element snapshot</title><style>${capturedCss}</style></head>${bodyMarkup}</html>`;
      const byteCount = new Blob([html]).size;
      if (byteCount > maxSnapshotBytes) throw new Error(`Snapshot exceeds the ${Math.round(maxSnapshotBytes / 1048576)} MB safety limit`);
      return {
        html,
        sourceUrl: location.href,
        title: document.title,
        selector: elements.map(describe).join(", "),
        width: capturesWholePage ? Math.max(rects[0].width, document.documentElement.scrollWidth) : Math.max(...rects.map((rect) => rect.width)),
        height: capturesWholePage ? Math.max(rects[0].height, document.documentElement.scrollHeight) : rects.reduce((total, rect) => total + rect.height, 0),
        capturesWholePage,
        selectionCount: elements.length,
        nodeCount,
        fontFaceCount: (fontFaceCss.match(/@font-face/gi) || []).length,
        svgDefinitionCount: (svgDefinitions.match(/<(?:symbol|g|path)\b/gi) || []).length,
        animationCount: (motionCss.match(/@keyframes\b/gi) || []).length,
        byteCount,
        options,
        createdAt: new Date().toISOString()
      };
    }

    return { buildSnapshot, captureHoverState, captureTransitionState };
  };

  global.ElementSnapshotCapture = { createSnapshotBuilder, escapeHtmlAttribute, isUnsafeUrl, parseFontFamilies, containsElement };
})(typeof globalThis !== "undefined" ? globalThis : this);
