# Element Snapshot

A Firefox-first extension that freezes the current page, lets you select an element,
and creates a clean HTML recreation. It inlines only visual styles that differ
from Firefox defaults, removes executable and page-only noise, and exports either
a single standalone HTML file or a portable ZIP bundle.

## Screenshots

<table>
  <tr>
    <td width="24%" valign="top">
      <strong>Capture popup</strong><br>
      <img src="assets/popup.png" alt="Element Snapshot capture popup" width="335">
    </td>
    <td width="76%" valign="top">
      <strong>Snapshot preview and export</strong><br>
      <img src="assets/preview.png" alt="Element Snapshot preview and export interface">
    </td>
  </tr>
</table>

## Features

- AMOLED dashboard interface with high-contrast rounded utility cards and a
  responsive popup/preview layout.
- Responsive element picker with animation, media, and scroll freezing.
- Multi-element selection with Shift-click to add, Ctrl/Cmd-click to toggle,
  Enter to finish, and clean document-order output without unrelated ancestors.
- One-click whole-page capture using the same cleanup, font, SVG, and export pipeline.
- Capture and hover sampling yield on an 8 ms work budget, with cancellation and
  early hidden-subtree pruning. Only exportable computed properties are retained.
- Normal and `:hover` visual states captured as compact computed-style differences.
- Compact output: repeated styles share a class when that saves space, box and
  border longhands collapse into shorthands, colors are written as hex, and values the
  export would produce anyway (SVG geometry already in attributes, `currentcolor`, a
  page-wide `border-box` reset) are omitted.
- Optional **Skip image & font data** mode for AI prompts keeps external image URLs,
  element sizes, font-family names and small data URLs (up to 2,048 characters).
  It skips font rules, canvas pixels, larger data URLs and SVG artwork or referenced
  definitions over 8,192 characters.
- Optional CSS/Web Animation recreation, including extracted keyframes and hover transitions.
- Removal of scripts, event handlers, page stylesheets, hidden elements, comments,
  and duplicate responsive image sources.
- Optional removal of classes, tracking `data-*` attributes, and IDs that are not
  referenced by the captured subtree.
- Live form values and lossless PNG snapshots of readable canvas elements.
  Password inputs are blank by default. **Include passwords this time** puts their
  values in plain text in the HTML and ZIP for a single capture.
- Open shadow DOM and assigned slots flattened into portable, styled HTML.
- Already loaded, readable images embedded as PNG or lossy WebP, whichever is smaller, without network requests,
  sharing the canvas pixel budget and reusing conversions for repeated images.
- Gradient text fills, text strokes, variable fonts, vertical text, masks, and
  additional SVG presentation properties retained in the capture.
- Generated `::before` and `::after` content, including many CSS/SVG icons.
- Local SVG sprite references, including external `<symbol>`, gradient, mask, and
  clip-path definitions used outside the selected subtree.
- Matching `@font-face` rules, embedding same-origin fonts available in Firefox's
  cache within a shared 4 MB limit. Cache misses never fall back to network requests.
- Standalone HTML export that keeps embedded base64/data URL assets in one file.
- ZIP export containing `index.html` and an `assets/` directory. It can extract
  embedded images, inline SVG icons, and embedded CSS backgrounds, masks, media,
  and fonts while rewriting their paths.
- Asset-count, response-stream, decoded-data, and total-size limits to prevent
  unexpectedly large exports.
- Inherited typography and color declarations emitted once instead of repeated
  on every descendant, while links and form controls retain values that Firefox
  would otherwise replace with native defaults; zero-width borders are omitted safely.
- Standards-mode style comparison preserves reset heading and paragraph margins.
- Estimated input-token count for the generated HTML, using the documented
  quad-token approximation rather than claiming an exact model tokenizer result.
- Persistent white/black preview background selector for checking light, dark,
  or translucent captured content without changing the exported HTML. Whole-page
  snapshots retain their real site background instead of being overridden.
- Wide captures retain their width in a horizontally scrollable preview, including
  pages that hide their own horizontal overflow.

## Project structure

- `content/select.js` controls page freezing, highlighting, selection, and cleanup.
- `content/capture.js` clones the selected DOM, removes noise, and serializes styles.
- `shared/i18n.js` and `_locales/<locale>/messages.json` provide browser-based WebExtension localization (currently English and German). To add another language, copy `_locales/en/messages.json` to `_locales/<locale>/messages.json` and translate its `message` values; `npm test` validates key and placeholder parity across all locales.
- `shared/quadtokens.js` contains the reusable input-token estimator.
- `preview/export.js` handles asset localization and ZIP creation.
- `preview/preview.js` controls the preview and export interface.

The quad-token estimate groups every four consecutive printable ASCII characters
into one pseudo-token. A remaining group of one to three printable characters is
one token, and every non-ASCII or non-printable character is one token. It is
intended as a predictable size estimate, not an exact count for a specific AI model.

## Try it in Firefox

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…**.
3. Select this project's `manifest.json`.
4. Open a normal website and click the **Element Snapshot** toolbar button.
5. Choose the cleanup options, click **Select an element**, hover the desired
   element, and click it.

The extension intentionally uses Firefox Manifest V2, `browser.*` WebExtension
APIs, and Gecko-specific manifest metadata. Chrome is not the compatibility
target for this version. This release has been validated on Firefox Desktop;
Android behavior has not been verified. Firefox 140 or newer is required.

The preview opens in a new tab. Copy the source, save the standalone HTML, or
export a ZIP bundle. Press **Esc** during selection to restore the page without
taking a snapshot.

Check the source before sharing it. Other form values, visible text and URLs can
contain private information, even with image and font data skipped.

ZIP export extracts embedded `data:` assets and inline SVG. Remote HTTP(S)
references are removed rather than fetched, so the add-on never transmits page URLs
or captured website content.

To use Element Snapshot in private windows, open `about:addons`, select
**Element Snapshot** and allow it to run in private windows. The preview opens
in the same window as the source page. Capture preferences are shared between
windows. Files you save and text you copy can outlast the private session.

Capture and export processing stays inside Firefox. Each pending snapshot is kept
in memory until its own preview tab reads it or closes. Saved snapshots include
an inert-content policy that
blocks scripts, frames, objects, forms, and non-embedded network resources. The
add-on performs no background collection or transmission.

## Verify the exporter

```bash
npm test
```

## Development shortcuts

If GNU Make is installed, the common development and release checks are available
through one small command surface:

```bash
make fast       # syntax checks and unit tests
make verify     # syntax, tests, Mozilla lint, and build
make clean      # remove generated artifacts
make release    # clean and run the complete release verification
```

Run `make` to print all available targets. The underlying npm commands continue to
work without Make: use `npm run fast`, `npm run verify`, `npm run clean`, or
`npm run release` on systems where GNU Make is unavailable.

## Build a Firefox release

Node.js 18 or newer is sufficient; the project has no package dependencies.

```bash
npm run build
```

The build reads the version from `manifest.json` and creates
`dist/element-snapshot-<version>.xpi`. Only `LICENSE`, the manifest, `_locales/`, and runtime
files from `background.js`, `content/`, `popup/`, `preview/`, and `shared/` are
included. Repository-only promotional screenshots in `assets/` are excluded.

The generated XPI is unsigned. It can be inspected as a ZIP archive and used in
Firefox development workflows; normal Firefox release installations require the
XPI to be submitted to Mozilla Add-ons for signing.

## Known browser limitations

- Closed shadow roots cannot be inspected.
- Flattened open shadow trees do not preserve separate ID scopes; duplicate IDs
  in different components can still collide in the exported document.
- Cross-origin canvas pixels cannot be read when the source page has tainted the
  canvas; readable canvases are converted to PNG.
- Remote HTTP(S) assets are not fetched and are removed from ZIP exports.
- Uncached or cross-origin fonts and remote CSS background images remain blocked
  by the snapshot policy. Font cache reads are skipped on pages controlled by a
  service worker, which could otherwise turn cache reads into network requests.
  Loaded `<img>` pixels can be embedded only when readable and within the shared
  pixel/text limits; images without CORS permission may still be missing.
- Without the original font, text can change width. The exporter keeps tightly
  fitted single-line labels together, but longer paragraphs may wrap differently.
- Scrollable panels start at the top when the exported document opens.
- Inline SVG extraction intentionally converts each top-level SVG to an `<img>`;
  leave that option disabled if the SVG needs DOM interaction.
- Canvas, WebGL, video-driven, and script-generated animations that do not expose
  Web Animation keyframes remain static snapshots.
- Firefox system pages and the Add-ons site do not allow extension injection.

The browser regression page is `tests/capture-fidelity-fixture.html`. Serve the
repository locally (for example, `python3 -m http.server 8765`) and open that page
in Firefox. Its console exposes `await runCaptureSafetyChecks()` and
`await runCaptureBenchmark(3000)` for cancellation, limits, and timing checks.

## License

Element Snapshot is released under the [MIT License](LICENSE).
