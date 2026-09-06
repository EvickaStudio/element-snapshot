(async () => {
  if (window.__elementSnapshotCleanup) window.__elementSnapshotCleanup();
  if (!globalThis.ElementSnapshotCapture) throw new Error("Element Snapshot capture module was not loaded.");

  const defaults = { removeHidden: true, capturePseudo: true, stripPageMetadata: false, captureAnimations: false, captureDelay: 0 };
  const stored = await browser.storage.local.get(["elementSnapshotOptions", "elementSnapshotCaptureMode"]);
  const options = { ...defaults, ...stored.elementSnapshotOptions };
  const captureMode = stored.elementSnapshotCaptureMode === "page" ? "page" : "element";
  const captureDelay = Math.max(0, Number(options.captureDelay) || 0);
  await browser.storage.local.remove("elementSnapshotCaptureMode");
  const marker = "data-element-snapshot-ui";
  const root = document.documentElement;
  const oldScrollBehavior = root.style.scrollBehavior;
  const fixedScroll = [window.scrollX, window.scrollY];
  const captureEvents = { capture: true };
  const containsElement = globalThis.ElementSnapshotCapture.containsElement;

  const freezeStyle = document.createElement("style");
  freezeStyle.setAttribute(marker, "");
  const updateFreezeStyle = (disableTransitions = !options.captureAnimations) => {
    freezeStyle.textContent = `*,*::before,*::after{animation-play-state:paused!important;${disableTransitions ? "transition:none!important;" : ""}caret-color:transparent!important;scroll-behavior:auto!important}`;
  };

  const pausedAnimations = new Set();
  const pausedMedia = new Set();

  const pausePageMotion = () => {
    document.getAnimations().filter((animation) => animation.playState === "running").forEach((animation) => {
      pausedAnimations.add(animation);
      animation.pause();
    });
    [...document.querySelectorAll("audio,video")].filter((media) => !media.paused).forEach((media) => {
      pausedMedia.add(media);
      media.pause();
    });
  };

  const resumePageMotion = () => {
    pausedAnimations.forEach((animation) => animation.play());
    pausedMedia.forEach((media) => media.play().catch(() => {}));
    pausedAnimations.clear();
    pausedMedia.clear();
  };



  const baselineFrame = document.createElement("iframe");
  baselineFrame.setAttribute(marker, "");
  baselineFrame.setAttribute("aria-hidden", "true");
  Object.assign(baselineFrame.style, {
    position: "fixed", left: "-10000px", top: "0", width: "1280px", height: "720px",
    visibility: "hidden", pointerEvents: "none"
  });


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


  let target = null;
  let capturing = false;
  let preparing = false;
  let cancelled = false;
  let highlightFrame = null;
  let pendingTarget = null;
  const captureController = new AbortController();
  const selectedElements = [];
  const selectionBoxes = new Map();
  const selectedHoverState = new Map();
  let builder = null;

  const elementAt = (event) => event.composedPath().find((node) => node instanceof Element && !node.hasAttribute(marker));

  const mergeHoverState = (state) => {
    for (const [node, values] of state) selectedHoverState.set(node, values);
  };

  const removeSelection = (element) => {
    const index = selectedElements.indexOf(element);
    if (index !== -1) selectedElements.splice(index, 1);
    for (const node of selectedHoverState.keys()) {
      if (containsElement(element, node)) selectedHoverState.delete(node);
    }
    selectionBoxes.get(element)?.remove();
    selectionBoxes.delete(element);
  };

  const addSelection = (element, hoverState) => {
    if (selectedElements.some((selected) => containsElement(selected, element))) return;
    selectedElements.filter((selected) => containsElement(element, selected)).forEach(removeSelection);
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
  };

  const highlight = (element) => {
    if (!element || capturing || preparing || element === target) return;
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
  };

  const stop = (event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  const prepareVisualState = async (selected, hoverState) => {
    if (!options.captureAnimations) return { hoverState, transitionState: new Map() };
    const transitionState = await builder.captureTransitionState(selected);
    updateFreezeStyle(true);
    if (!freezeStyle.isConnected) root.append(freezeStyle);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const stableHoverState = Array.isArray(selected) || !hoverState?.size ? hoverState : await builder.captureHoverState(selected);
    if (stableHoverState !== hoverState) hoverState.clear();
    return { hoverState: stableHoverState, transitionState };
  };


  const captureElement = async (selected, hoverState, message = "Capturing…") => {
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
      const snapshot = await builder.buildSnapshot(selected, visualState.hoverState, { transitionState: visualState.transitionState });
      if (cancelled) return;
      cleanup();
      await browser.runtime.sendMessage({ type: "element-snapshot-ready", snapshot });
    } catch (error) {
      if (cancelled) return;
      console.error("Element Snapshot failed", error);
      cleanup();
      alert(`Element Snapshot failed: ${error.message}`);
    }
  };

  const onClick = async (event) => {
    stop(event);
    if (capturing || preparing) return;
    const selected = elementAt(event) || target;
    if (!selected) return;
    const toggles = event.ctrlKey || event.metaKey;
    if (toggles && selectedElements.includes(selected)) {
      removeSelection(selected);
      label.textContent = `${selectedElements.length} selected · Enter to capture`;
      return;
    }
    preparing = true;
    try {
      const hoverState = await builder.captureHoverState(selected);
      if (cancelled) return;
      if (event.shiftKey || toggles) {
        addSelection(selected, hoverState);
        label.textContent = `${selectedElements.length} selected · Enter to capture`;
      } else if (selectedElements.length) {
        addSelection(selected, hoverState);
        await captureElement([...selectedElements], selectedHoverState, `Capturing ${selectedElements.length} elements…`);
      } else {
        await captureElement(selected, hoverState);
      }
    } catch (error) {
      if (cancelled) return;
      cleanup();
      alert(`Element Snapshot failed: ${error.message}`);
    } finally {
      preparing = false;
    }
  };

  const onPointerMove = (event) => {
    pendingTarget = elementAt(event);
    if (highlightFrame !== null) return;
    highlightFrame = requestAnimationFrame(() => { highlightFrame = null; highlight(pendingTarget); });
  };
  const onKeyDown = (event) => {
    if (event.key === "Escape") { stop(event); cleanup(); }
    if (event.key === "Enter" && selectedElements.length && !capturing && !preparing) {
      stop(event);
      captureElement([...selectedElements], selectedHoverState, `Capturing ${selectedElements.length} elements…`);
    }
  };
  const holdScroll = () => { if (window.scrollX !== fixedScroll[0] || window.scrollY !== fixedScroll[1]) window.scrollTo(...fixedScroll); };

  const cleanup = () => {
    cancelled = true;
    captureController.abort();
    cancelAnimationFrame(highlightFrame);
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
    selectionBoxes.clear();
    selectedElements.length = 0;
    selectedHoverState.clear();
    target = pendingTarget = builder = null;
    root.style.scrollBehavior = oldScrollBehavior;
    resumePageMotion();
    delete window.__elementSnapshotCleanup;
  };

  const armSelector = () => {
    updateFreezeStyle();
    root.append(freezeStyle);
    root.style.scrollBehavior = "auto";
    fixedScroll[0] = window.scrollX;
    fixedScroll[1] = window.scrollY;

    pausePageMotion();
    root.append(baselineFrame);
    root.append(overlay, label);

    builder = globalThis.ElementSnapshotCapture.createSnapshotBuilder({
      options,
      marker,
      baselineFrame,
      signal: captureController.signal,
      onProgress: (nodeCount) => { label.textContent = `Capturing… ${nodeCount.toLocaleString()} elements`; }
    });

    for (const type of ["mousedown", "mouseup", "pointerdown", "pointerup"]) document.addEventListener(type, stop, captureEvents);
    document.addEventListener("click", onClick, captureEvents);
    document.addEventListener("pointermove", onPointerMove, captureEvents);
    document.addEventListener("keydown", onKeyDown, captureEvents);
    window.addEventListener("scroll", holdScroll, captureEvents);
    window.__elementSnapshotCleanup = cleanup;

    if (lastPoint && typeof document.elementsFromPoint === "function") {
      const elements = document.elementsFromPoint(lastPoint.x, lastPoint.y);
      const initialElement = elements.find((node) => node instanceof Element && !node.hasAttribute(marker));
      if (initialElement) highlight(initialElement);
    }

    if (captureMode === "page") captureElement(document.body, new Map(), "Capturing whole page…");
  };

  let lastPoint = null;

  if (captureDelay > 0) {
    let remaining = captureDelay;
    let timerId = null;

    const onPassivePointerMove = (event) => {
      lastPoint = { x: event.clientX, y: event.clientY };
    };

    const cancelCountdown = () => {
      clearInterval(timerId);
      window.removeEventListener("pointermove", onPassivePointerMove, { passive: true, capture: true });
      window.removeEventListener("keydown", onCountdownKeyDown, captureEvents);
      hud.remove();
      delete window.__elementSnapshotCleanup;
    };

    const onCountdownKeyDown = (event) => {
      if (event.key === "Escape") {
        stop(event);
        cancelCountdown();
      }
    };

    const finishCountdown = () => {
      clearInterval(timerId);
      window.removeEventListener("pointermove", onPassivePointerMove, { passive: true, capture: true });
      window.removeEventListener("keydown", onCountdownKeyDown, captureEvents);
      hud.remove();
      armSelector();
    };

    window.__elementSnapshotCleanup = cancelCountdown;
    window.addEventListener("pointermove", onPassivePointerMove, { passive: true, capture: true });
    window.addEventListener("keydown", onCountdownKeyDown, captureEvents);

    const hud = document.createElement("div");
    hud.setAttribute(marker, "");
    Object.assign(hud.style, {
      position: "fixed",
      top: "16px",
      left: "50%",
      transform: "translateX(-50%)",
      zIndex: "2147483647",
      display: "flex",
      alignItems: "center",
      gap: "12px",
      padding: "6px 10px 6px 14px",
      border: "1px solid #9882dc",
      borderRadius: "10px",
      backgroundImage: "linear-gradient(135deg, rgb(33, 33, 33) 0%, rgb(68, 52, 98) 100%)",
      color: "rgb(255, 255, 255)",
      boxShadow: "0 8px 28px rgba(0, 0, 0, 0.5)",
      font: "12px/1.3 Inter, ui-sans-serif, system-ui, -apple-system, sans-serif",
      userSelect: "none",
      pointerEvents: "auto",
      boxSizing: "border-box"
    });
    const text = document.createElement("span");
    text.setAttribute(marker, "");
    Object.assign(text.style, {
      color: "rgba(240, 240, 240, 0.85)",
      fontSize: "12px",
      lineHeight: "1.3",
      whiteSpace: "nowrap"
    });

    const isPage = captureMode === "page";
    const actionPrefix = document.createTextNode(`${isPage ? "Capturing page in " : "Activating selector in "}`);
    const countdownStrong = document.createElement("strong");
    countdownStrong.setAttribute(marker, "");
    Object.assign(countdownStrong.style, {
      display: "inline-block",
      padding: "1px 6px",
      borderRadius: "5px",
      backgroundColor: "rgb(47, 47, 47)",
      color: "rgb(255, 255, 255)",
      fontVariantNumeric: "tabular-nums",
      minWidth: "22px",
      textAlign: "center",
      fontWeight: "650"
    });
    const actionSuffix = document.createTextNode(" — interact with page now");
    text.append(actionPrefix, countdownStrong, actionSuffix);

    const updateText = () => {
      countdownStrong.textContent = `${remaining}s`;
    };
    updateText();

    const actions = document.createElement("div");
    actions.setAttribute(marker, "");
    Object.assign(actions.style, {
      display: "flex",
      gap: "5px",
      alignItems: "center"
    });

    const armButton = document.createElement("button");
    armButton.setAttribute(marker, "");
    armButton.type = "button";
    armButton.textContent = isPage ? "Capture now" : "Arm now";
    Object.assign(armButton.style, {
      display: "inline-flex",
      alignItems: "center",
      border: "0",
      borderRadius: "6px",
      padding: "4px 10px",
      backgroundColor: "#9882dc",
      color: "#080808",
      font: "inherit",
      fontSize: "11px",
      fontWeight: "700",
      cursor: "pointer",
      lineHeight: "1.3"
    });
    armButton.addEventListener("click", (e) => {
      e.stopPropagation();
      e.preventDefault();
      finishCountdown();
    });

    const cancelButton = document.createElement("button");
    cancelButton.setAttribute(marker, "");
    cancelButton.type = "button";
    cancelButton.textContent = "Cancel";
    Object.assign(cancelButton.style, {
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      border: "0",
      borderRadius: "6px",
      padding: "4px 10px",
      backgroundColor: "rgb(47, 47, 47)",
      color: "rgb(175, 175, 175)",
      font: "inherit",
      fontSize: "11px",
      fontWeight: "500",
      cursor: "pointer",
      lineHeight: "1.3"
    });
    cancelButton.addEventListener("click", (e) => {
      e.stopPropagation();
      e.preventDefault();
      cancelCountdown();
    });
    actions.append(armButton, cancelButton);
    hud.append(text, actions);
    root.append(hud);

    timerId = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        finishCountdown();
      } else {
        updateText();
      }
    }, 1000);
  } else {
    armSelector();
  }
})();
