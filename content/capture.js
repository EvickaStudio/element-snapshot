(function (global) {
  "use strict";

  const skippedTags = new Set(["SCRIPT", "NOSCRIPT", "STYLE", "LINK", "META", "BASE", "IFRAME", "OBJECT", "EMBED"]);
  const urlAttributes = ["src", "href", "poster", "action", "formaction", "cite", "data", "xlink:href"];
  const maxCaptureNodes = 20000;
  const maxSvgDefinitionNodes = 5000;
  const maxCanvasPixels = 16 * 1024 * 1024;
  const maxSnapshotBytes = 50 * 1024 * 1024;
  const maxSnapshotCharacters = Math.floor(maxSnapshotBytes / 4);
  const visualProperties = new Set([
    "appearance", "aspect-ratio", "backdrop-filter", "box-sizing", "box-shadow", "caption-side", "clear", "clip-path", "color", "content", "cursor", "direction", "display", "filter", "float", "isolation", "mix-blend-mode", "object-fit", "object-position", "opacity", "order", "perspective", "perspective-origin", "pointer-events", "position", "resize", "table-layout", "transform", "transform-origin", "transform-style", "translate", "rotate", "scale", "unicode-bidi", "vertical-align", "visibility", "z-index", "zoom",
    "font-family", "font-feature-settings", "font-kerning", "font-size", "font-stretch", "font-style", "font-variant-caps", "font-variant-ligatures", "font-variant-numeric", "font-weight", "letter-spacing", "line-height", "tab-size", "text-align", "text-align-last", "text-decoration-color", "text-decoration-line", "text-decoration-style", "text-decoration-thickness", "text-indent", "text-overflow", "text-shadow", "text-transform", "text-underline-offset", "text-wrap-mode", "text-wrap-style", "white-space-collapse", "word-break", "word-spacing", "overflow-wrap", "hyphens",
    "background-attachment", "background-blend-mode", "background-clip", "background-color", "background-image", "background-origin", "background-position-x", "background-position-y", "background-repeat", "background-size",
    "align-content", "align-items", "align-self", "column-gap", "flex-basis", "flex-direction", "flex-grow", "flex-shrink", "flex-wrap", "gap", "justify-content", "justify-items", "justify-self", "place-content", "place-items", "place-self", "row-gap",
    "grid-auto-columns", "grid-auto-flow", "grid-auto-rows", "grid-column-end", "grid-column-start", "grid-row-end", "grid-row-start", "grid-template-areas", "grid-template-columns", "grid-template-rows",
    "list-style-image", "list-style-position", "list-style-type", "overflow-x", "overflow-y"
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

  const createSnapshotBuilder = ({ options, marker, baselineFrame, onProgress = () => {} }) => {
    const baselineDocument = baselineFrame.contentDocument;
    const baselineCache = new Map();
    const inheritanceCache = new Map();
    const usedFontFamilies = new Set();
    const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

    const absolutizeCss = (value, baseUrl = document.baseURI) => {
      return value.replace(/url\((['"]?)(.*?)\1\)/gi, (match, quote, url) => {
        if (!url || /^(data:|blob:|#)/i.test(url)) return match;
        try {
          return `url("${new URL(url, baseUrl).href.replace(/"/g, "%22")}")`;
        } catch (_) {
          return match;
        }
      });
    };

    const rememberFonts = (value) => {
      parseFontFamilies(value).forEach((family) => usedFontFamilies.add(family));
    };

    const usedFontFaceCss = () => {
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

      for (const styleSheet of document.styleSheets) visitSheet(styleSheet);
      return output.join("");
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
      } else if (source instanceof HTMLSelectElement) {
        [...clone.options].forEach((option, index) => option.toggleAttribute("selected", source.options[index]?.selected === true));
      } else if (source instanceof HTMLDetailsElement) {
        clone.toggleAttribute("open", source.open);
      }
    };

    const styleMap = (style) => {
      const values = new Map();
      for (const property of style) {
        if (!property.startsWith("--")) values.set(property, style.getPropertyValue(property));
      }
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
      const values = styleMap(baselineFrame.contentWindow.getComputedStyle(clean, pseudo));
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
      return source.namespaceURI !== "http://www.w3.org/1999/xhtml" && /^(fill|fill-opacity|fill-rule|stroke(?:-.*)?|paint-order|vector-effect|stop-color|stop-opacity)$/.test(property);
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
      const actual = styleMap(computed || getComputedStyle(source, pseudo));
      const baseline = baselineStyle(source, pseudo);
      let css = "";
      for (const [property, value] of actual) {
        if (!isVisualProperty(property, source) || ignoredStyles.has(property) || logicalStyle.test(property) || value === baseline.get(property)) continue;
        if (parentComputed && inheritedByDefault(source).has(property) && value === parentComputed.getPropertyValue(property)) continue;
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
      const current = styleMap(computed);
      let css = "";
      for (const [property, value] of previous) {
        if (value === current.get(property) || !isVisualProperty(property, source)) continue;
        if (ignoredStyles.has(property) || logicalStyle.test(property) || propertyIsIrrelevant(property, previous)) continue;
        if (source.namespaceURI === "http://www.w3.org/1999/xhtml" && htmlSvgOnlyStyle.test(property)) continue;
        css += `${property}:${absolutizeCss(value)};`;
      }
      return css;
    };

    const cleanAttributes = (source, clone) => {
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
        if (bestSource) clone.setAttribute("src", absoluteUrl(bestSource));
        clone.removeAttribute("srcset");
        clone.removeAttribute("sizes");
      }
    };

    const pseudoRule = (source, selector, pseudo) => {
      const computed = getComputedStyle(source, pseudo);
      if (!computed.content || ["none", "normal"].includes(computed.content)) return "";
      rememberFonts(computed.fontFamily);
      return `${selector}${pseudo}{${minimalStyle(source, pseudo, computed, getComputedStyle(source))}}`;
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
          if (pixels > maxCanvasPixels || captureBudget.canvasPixels + pixels > maxCanvasPixels) return source.cloneNode(false);
          captureBudget.canvasPixels += pixels;
          const image = document.createElement("img");
          image.src = source.toDataURL("image/png");
          image.alt = source.getAttribute("aria-label") || "Captured canvas";
          return image;
        } catch (_) {}
      }
      return source.cloneNode(false);
    };

    const removeUnusedIds = (clone) => {
      const retainedIds = new Set();
      for (const node of [clone, ...clone.querySelectorAll("*")]) {
        for (const name of ["for", "aria-labelledby", "aria-describedby", "aria-controls", "aria-owns", "headers"]) {
          const value = node.getAttribute(name) || "";
          value.trim().split(/\s+/).filter(Boolean).forEach((id) => retainedIds.add(id));
        }
        for (const name of ["href", "xlink:href", "clip-path", "mask", "filter", "fill"]) {
          const value = node.getAttribute(name) || "";
          for (const match of value.matchAll(/#([\w:.-]+)/g)) retainedIds.add(match[1]);
        }
      }
      for (const node of [clone, ...clone.querySelectorAll("[id]")]) {
        if (node.id && !retainedIds.has(node.id)) node.removeAttribute("id");
      }
    };

    const findElementByIdDeep = (id) => {
      const direct = document.getElementById(id);
      if (direct) return direct;
      const roots = [document.documentElement];
      while (roots.length) {
        const root = roots.pop();
        for (const element of root.querySelectorAll("*")) {
          if (element.shadowRoot) {
            const match = element.shadowRoot.getElementById(id);
            if (match) return match;
            roots.push(element.shadowRoot);
          }
        }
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

    const cloneSvgDefinition = (source, captureBudget) => {
      const chargeElement = (element) => {
        captureBudget.svgDefinitionNodes += 1;
        if (captureBudget.svgDefinitionNodes > maxSvgDefinitionNodes) throw new Error("Referenced SVG definitions exceed the element safety limit");
        for (const attribute of element.attributes) captureBudget.sourceCharacters += attribute.name.length + attribute.value.length;
        if (captureBudget.sourceCharacters > maxSnapshotCharacters) throw new Error("Capture source exceeds the text safety limit");
      };
      chargeElement(source);
      const definition = source.cloneNode(false);
      const queue = [{ source, clone: definition }];
      for (let index = 0; index < queue.length; index += 1) {
        const pair = queue[index];
        for (const child of pair.source.childNodes) {
          if (child.nodeType === Node.TEXT_NODE) {
            captureBudget.sourceCharacters += child.data.length;
            if (captureBudget.sourceCharacters > maxSnapshotCharacters) throw new Error("Capture source exceeds the text safety limit");
            pair.clone.append(child.cloneNode());
          } else if (child instanceof Element && !skippedTags.has(child.tagName)) {
            chargeElement(child);
            const childClone = child.cloneNode(false);
            pair.clone.append(childClone);
            queue.push({ source: child, clone: childClone });
          }
        }
      }
      return definition;
    }

    const referencedSvgDefinitions = (clone, captureBudget) => {
      const pending = [];
      for (const node of [clone, ...clone.querySelectorAll("*")]) pending.push(...localSvgReferences(node));
      const copiedIds = new Set();
      const definitions = [];

      while (pending.length) {
        const id = pending.shift();
        if (copiedIds.has(id)) continue;
        copiedIds.add(id);
        if ((clone.id === id) || clone.querySelector(`#${CSS.escape(id)}`)) continue;
        const source = findElementByIdDeep(id);
        if (!source || source.namespaceURI !== "http://www.w3.org/2000/svg") continue;
        const definition = cloneSvgDefinition(source, captureBudget);
        sanitizeSvgDefinition(definition);
        definitions.push(definition);
        for (const node of [definition, ...definition.querySelectorAll("*")]) {
          for (const nestedId of localSvgReferences(node)) {
            if (!copiedIds.has(nestedId)) pending.push(nestedId);
          }
        }
      }

      if (!definitions.length) return "";
      const sprite = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      sprite.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      sprite.setAttribute("aria-hidden", "true");
      sprite.setAttribute("data-element-snapshot-definitions", "");
      sprite.setAttribute("width", "0");
      sprite.setAttribute("height", "0");
      sprite.setAttribute("style", "position:absolute;width:0;height:0;overflow:hidden");
      const defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
      definitions.forEach((definition) => defs.append(definition));
      sprite.append(defs);
      return sprite.outerHTML;
    }

    const captureHoverState = (element) => {
      return new Map([element, ...element.querySelectorAll("*")].map((node) => [node, styleMap(getComputedStyle(node))]));
    }

    const captureTransitionState = (selection) => {
      const state = new Map();
      for (const element of normalizedSelections(selection)) {
        for (const node of [element, ...element.querySelectorAll("*")]) {
          const computed = getComputedStyle(node);
          state.set(node, new Map([
            ["transition-property", computed.transitionProperty],
            ["transition-duration", computed.transitionDuration],
            ["transition-delay", computed.transitionDelay],
            ["transition-timing-function", computed.transitionTimingFunction]
          ]));
        }
      }
      return state;
    }

    const normalizedSelections = (selection) => {
      const candidates = [...new Set(Array.isArray(selection) ? selection : [selection])].filter((element) => element?.isConnected);
      return candidates
        .filter((element) => !candidates.some((other) => other !== element && other.contains(element)))
        .sort((left, right) => left.compareDocumentPosition(right) & Node.DOCUMENT_POSITION_PRECEDING ? 1 : -1);
    }

    const buildSnapshot = async (selection, hoverState = new Map(), settings = {}) => {
      const captureIdPrefix = String(settings.idPrefix || "").replace(/[^a-z0-9_-]/gi, "");
      const elements = normalizedSelections(selection);
      if (!elements.length) throw new Error("No selectable elements remain on the page.");
      const captureBudget = { canvasPixels: 0, sourceCharacters: 0, svgDefinitionNodes: 0 };
      const clones = elements.map((source) => createClone(source, captureBudget));
      const queue = elements.map((source, index) => ({
        source,
        clone: clones[index],
        computed: getComputedStyle(source),
        parentComputed: null
      }));
      const pairs = [];
      let nodeCount = 0;
      let queueIndex = 0;

      while (queueIndex < queue.length) {
        if (nodeCount >= maxCaptureNodes) throw new Error(`Capture exceeds the ${maxCaptureNodes.toLocaleString()} element safety limit`);
        const pair = queue[queueIndex++];
        const { source, clone: copied, computed, parentComputed } = pair;
        for (const attribute of source.attributes) captureBudget.sourceCharacters += attribute.name.length + attribute.value.length;
        if (captureBudget.sourceCharacters > maxSnapshotCharacters) throw new Error("Capture source exceeds the text safety limit");
        pairs.push(pair);
        rememberFonts(computed.fontFamily);
        copyState(source, copied);
        cleanAttributes(source, copied);
        const css = minimalStyle(source, null, computed, parentComputed) + transitionStyle(computed, settings.transitionState?.get(source));
        if (css) copied.setAttribute("style", css);
        else copied.removeAttribute("style");

        for (const child of source.childNodes) {
          if (child.nodeType === Node.TEXT_NODE) {
            captureBudget.sourceCharacters += child.data.length;
            if (captureBudget.sourceCharacters > maxSnapshotCharacters) throw new Error("Capture source exceeds the text safety limit");
            copied.append(child.cloneNode());
            continue;
          }
          if (!(child instanceof Element) || skippedTags.has(child.tagName) || child.hasAttribute(marker)) continue;
          if (child.matches('link[rel~="stylesheet"],source[srcset]')) continue;
          const childComputed = getComputedStyle(child);
          if (options.removeHidden && (child.hidden || childComputed.display === "none")) continue;
          const childClone = createClone(child, captureBudget);
          copied.append(childClone);
          queue.push({ source: child, clone: childClone, computed: childComputed, parentComputed: computed });
        }

        nodeCount += 1;
        if (nodeCount % 80 === 0) {
          onProgress(nodeCount);
          await nextFrame();
        }
      }

      let pseudoCss = "";
      let hoverCss = "";
      let motionCss = "";
      if (options.capturePseudo) {
        for (let index = 0; index < pairs.length; index += 1) {
          const { source, clone: copied } = pairs[index];
          const id = `es-${captureIdPrefix}${index}`;
          const selector = `[data-es-id="${id}"]`;
          const rules = pseudoRule(source, selector, "::before") + pseudoRule(source, selector, "::after");
          if (rules) {
            copied.setAttribute("data-es-id", id);
            pseudoCss += rules;
          }
          if ((index + 1) % 80 === 0) await nextFrame();
        }
      }

      for (let index = 0; index < pairs.length; index += 1) {
        const { source, clone: copied, computed } = pairs[index];
        const hovered = hoverState.get(source);
        if (!hovered) continue;
        const difference = stateDifference(source, hovered, computed);
        if (!difference) continue;
        const id = `es-hover-${captureIdPrefix}${index}`;
        copied.setAttribute("data-es-hover-id", id);
        hoverCss += `[data-es-hover-id="${id}"]:hover{${difference}}`;
      }

      for (let index = 0; index < pairs.length; index += 1) {
        const { source, clone: copied } = pairs[index];
        motionCss += serializeAnimations(source, copied, index, captureIdPrefix);
      }

      const outputContainer = document.createElement("div");
      clones.forEach((copied) => outputContainer.append(copied));
      if (options.stripPageMetadata) removeUnusedIds(outputContainer);

      const rects = elements.map((element) => element.getBoundingClientRect());
      const capturesWholePage = elements.length === 1 && elements[0] === document.body;
      const language = escapeHtmlAttribute(document.documentElement.lang || "en");
      const safeBase = escapeHtmlAttribute(document.baseURI);
      const fontFaceCss = usedFontFaceCss();
      const svgDefinitions = referencedSvgDefinitions(outputContainer, captureBudget);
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
      const html = `<!doctype html>\n<html lang="${language}"${safeRootBackground ? ` style="${safeRootBackground}"` : ""}><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${inertContentPolicy}"><meta name="viewport" content="width=device-width,initial-scale=1"><base href="${safeBase}"><title>Element snapshot</title><style>${capturedCss}</style></head>${bodyMarkup}</html>`;
      const byteCount = new TextEncoder().encode(html).length;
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

  global.ElementSnapshotCapture = { createSnapshotBuilder, escapeHtmlAttribute, isUnsafeUrl, parseFontFamilies };
})(typeof globalThis !== "undefined" ? globalThis : this);
