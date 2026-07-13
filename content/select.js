(async () => {
  if (window.__elementSnapshotCleanup) window.__elementSnapshotCleanup();
  if (!globalThis.ElementSnapshotCapture) throw new Error("Element Snapshot capture module was not loaded.");

  const defaults = { removeHidden: true, capturePseudo: true, stripPageMetadata: false, captureAnimations: false };
  const stored = await browser.storage.local.get(["elementSnapshotOptions", "elementSnapshotCaptureMode"]);
  const options = { ...defaults, ...stored.elementSnapshotOptions };
  const captureMode = stored.elementSnapshotCaptureMode === "page" ? "page" : "element";
  await browser.storage.local.remove("elementSnapshotCaptureMode");
  const marker = "data-element-snapshot-ui";
  const root = document.documentElement;
  const oldScrollBehavior = root.style.scrollBehavior;
  const fixedScroll = [window.scrollX, window.scrollY];
  const captureEvents = { capture: true };

  const freezeStyle = document.createElement("style");
  freezeStyle.setAttribute(marker, "");
  function updateFreezeStyle(disableTransitions = !options.captureAnimations) {
    freezeStyle.textContent = `*,*::before,*::after{animation-play-state:paused!important;${disableTransitions ? "transition:none!important;" : ""}caret-color:transparent!important;scroll-behavior:auto!important}`;
  }
  updateFreezeStyle();
  root.append(freezeStyle);
  root.style.scrollBehavior = "auto";

  const pausedAnimations = new Set();
  const pausedMedia = new Set();

  function pausePageMotion() {
    document.getAnimations().filter((animation) => animation.playState === "running").forEach((animation) => {
      pausedAnimations.add(animation);
      animation.pause();
    });
    [...document.querySelectorAll("audio,video")].filter((media) => !media.paused).forEach((media) => {
      pausedMedia.add(media);
      media.pause();
    });
  }

  function resumePageMotion() {
    pausedAnimations.forEach((animation) => animation.play());
    pausedMedia.forEach((media) => media.play().catch(() => {}));
    pausedAnimations.clear();
    pausedMedia.clear();
  }

  pausePageMotion();

  const baselineFrame = document.createElement("iframe");
  baselineFrame.setAttribute(marker, "");
  baselineFrame.setAttribute("aria-hidden", "true");
  Object.assign(baselineFrame.style, {
    position: "fixed", left: "-10000px", top: "0", width: "1280px", height: "720px",
    visibility: "hidden", pointerEvents: "none"
  });
  root.append(baselineFrame);

  const overlay = document.createElement("div");
  overlay.setAttribute(marker, "");
  Object.assign(overlay.style, {
    position: "fixed", zIndex: "2147483646", pointerEvents: "none", border: "2px solid #7c68ff",
    background: "rgba(124,104,255,.14)", boxSizing: "border-box", display: "none"
  });
  const label = document.createElement("div");
  label.setAttribute(marker, "");
  Object.assign(label.style, {
    position: "fixed", zIndex: "2147483647", pointerEvents: "none", padding: "6px 9px",
    borderRadius: "6px", color: "white", background: "#6551e8",
    boxShadow: "0 4px 16px rgba(0,0,0,.25)", font: "12px/1.3 system-ui,sans-serif", display: "none"
  });
  root.append(overlay, label);

  let target = null;
  let capturing = false;
  let cancelled = false;
  const selectedElements = [];
  const selectionBoxes = new Map();
  const selectedHoverState = new Map();
  const { buildSnapshot, captureHoverState, captureTransitionState } = globalThis.ElementSnapshotCapture.createSnapshotBuilder({
    options,
    marker,
    baselineFrame,
    onProgress: (nodeCount) => { label.textContent = `Capturing… ${nodeCount.toLocaleString()} elements`; }
  });

  const elementAt = (event) => event.composedPath().find((node) => node instanceof Element && !node.hasAttribute(marker));

  function mergeHoverState(state) {
    for (const [node, values] of state) selectedHoverState.set(node, values);
  }

  function removeSelection(element) {
    const index = selectedElements.indexOf(element);
    if (index !== -1) selectedElements.splice(index, 1);
    for (const node of selectedHoverState.keys()) {
      if (node === element || element.contains(node)) selectedHoverState.delete(node);
    }
    selectionBoxes.get(element)?.remove();
    selectionBoxes.delete(element);
  }

  function addSelection(element, hoverState) {
    if (selectedElements.some((selected) => selected.contains(element))) return;
    selectedElements.filter((selected) => element.contains(selected)).forEach(removeSelection);
    if (selectedElements.includes(element)) return;
    selectedElements.push(element);
    mergeHoverState(hoverState);
    const rect = element.getBoundingClientRect();
    const box = document.createElement("div");
    box.setAttribute(marker, "");
    Object.assign(box.style, {
      position: "fixed", zIndex: "2147483645", pointerEvents: "none", boxSizing: "border-box",
      left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`,
      border: "2px solid #ff805f", borderRadius: "3px", background: "rgba(255,128,95,.08)"
    });
    root.append(box);
    selectionBoxes.set(element, box);
  }

  function highlight(element) {
    if (!element || capturing) return;
    target = element;
    const rect = element.getBoundingClientRect();
    Object.assign(overlay.style, {
      display: "block", left: `${rect.left}px`, top: `${rect.top}px`,
      width: `${rect.width}px`, height: `${rect.height}px`
    });
    const count = selectedElements.length ? ` · ${selectedElements.length} selected` : "";
    label.textContent = `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}${count}`;
    Object.assign(label.style, {
      display: "block", left: `${Math.max(4, rect.left)}px`, top: `${Math.max(4, rect.top - 30)}px`
    });
  }

  function stop(event) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  async function prepareVisualState(selected, hoverState) {
    if (!options.captureAnimations) return { hoverState, transitionState: new Map() };
    const transitionState = captureTransitionState(selected);
    updateFreezeStyle(true);
    if (!freezeStyle.isConnected) root.append(freezeStyle);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const stableHoverState = Array.isArray(selected) || !hoverState?.size ? hoverState : captureHoverState(selected);
    return { hoverState: stableHoverState, transitionState };
  }


  async function captureElement(selected, hoverState, message = "Capturing…") {
    if (capturing) return;
    if (!selected) return;
    capturing = true;
    try {
      const visualState = await prepareVisualState(selected, hoverState);
      if (cancelled) return;
      Object.assign(overlay.style, {
        display: "block", inset: "0", width: "auto", height: "auto", border: "0",
        background: "transparent", pointerEvents: "auto", cursor: "wait"
      });
      label.textContent = message;
      Object.assign(label.style, { left: "16px", top: "16px", display: "block" });
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const snapshot = await buildSnapshot(selected, visualState.hoverState, { transitionState: visualState.transitionState });
      if (cancelled) return;
      await browser.storage.local.set({ elementSnapshot: snapshot });
      cleanup();
      await browser.runtime.sendMessage({ type: "element-snapshot-ready" });
    } catch (error) {
      if (cancelled) return;
      console.error("Element Snapshot failed", error);
      cleanup();
      alert(`Element Snapshot failed: ${error.message}`);
    }
  }

  function onClick(event) {
    stop(event);
    const selected = target || elementAt(event);
    if (!selected) return;
    const hoverState = captureHoverState(selected);
    const toggles = event.ctrlKey || event.metaKey;
    if (event.shiftKey || toggles) {
      if (toggles && selectedElements.includes(selected)) removeSelection(selected);
      else addSelection(selected, hoverState);
      label.textContent = `${selectedElements.length} selected · Enter to capture`;
      return;
    }
    if (selectedElements.length) {
      addSelection(selected, hoverState);
      captureElement([...selectedElements], selectedHoverState, `Capturing ${selectedElements.length} elements…`);
    } else {
      captureElement(selected, hoverState);
    }
  }

  function onPointerMove(event) { highlight(elementAt(event)); }
  function onKeyDown(event) {
    if (event.key === "Escape") { stop(event); cleanup(); }
    if (event.key === "Enter" && selectedElements.length && !capturing) {
      stop(event);
      captureElement([...selectedElements], selectedHoverState, `Capturing ${selectedElements.length} elements…`);
    }
  }
  function holdScroll() { if (window.scrollX !== fixedScroll[0] || window.scrollY !== fixedScroll[1]) window.scrollTo(...fixedScroll); }

  function cleanup() {
    cancelled = true;
    for (const type of ["mousedown", "mouseup", "pointerdown", "pointerup"]) document.removeEventListener(type, stop, captureEvents);
    document.removeEventListener("click", onClick, captureEvents);
    document.removeEventListener("pointermove", onPointerMove, captureEvents);
    document.removeEventListener("keydown", onKeyDown, captureEvents);
    window.removeEventListener("scroll", holdScroll, captureEvents);
    freezeStyle.remove();
    baselineFrame.remove();
    overlay.remove();
    label.remove();
    selectionBoxes.forEach((box) => box.remove());
    root.style.scrollBehavior = oldScrollBehavior;
    resumePageMotion();
    delete window.__elementSnapshotCleanup;
  }

  for (const type of ["mousedown", "mouseup", "pointerdown", "pointerup"]) document.addEventListener(type, stop, captureEvents);
  document.addEventListener("click", onClick, captureEvents);
  document.addEventListener("pointermove", onPointerMove, captureEvents);
  document.addEventListener("keydown", onKeyDown, captureEvents);
  window.addEventListener("scroll", holdScroll, captureEvents);
  window.__elementSnapshotCleanup = cleanup;
  if (captureMode === "page") captureElement(document.body, new Map(), "Capturing whole page…");
})();
