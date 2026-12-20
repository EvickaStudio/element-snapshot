const fs = require("node:fs");
const path = require("node:path");
const { ZipArchive } = require("../preview/export.js");

const projectRoot = path.resolve(__dirname, "..");
const releaseEntries = [
  "LICENSE",
  "manifest.json",
  "_locales",
  "background.js",
  "icons",
  "content",
  "popup",
  "preview",
  "shared"
];

function collectFiles(entry) {
  const absolute = path.join(projectRoot, entry);
  if (!fs.existsSync(absolute)) throw new Error(`Missing release entry: ${entry}`);
  if (fs.statSync(absolute).isFile()) return [entry];

  return fs.readdirSync(absolute, { withFileTypes: true }).flatMap((child) => {
    const relative = path.posix.join(entry, child.name);
    return child.isDirectory() ? collectFiles(relative) : [relative];
  });
}

async function build() {
  const manifestPath = path.join(projectRoot, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (manifest.manifest_version !== 2) throw new Error("Release manifest must remain Firefox Manifest V2.");
  if (!manifest.version) throw new Error("Manifest version is required.");

  const files = releaseEntries.flatMap(collectFiles).sort();
  // A fixed UTC timestamp makes reviewer rebuilds byte-for-byte reproducible.
  const archive = new ZipArchive(new Date("1980-01-01T00:00:00.000Z"));
  for (const relative of files) {
    const bytes = new Uint8Array(fs.readFileSync(path.join(projectRoot, relative)));
    archive.add(relative, bytes);
  }

  const outputDirectory = path.join(projectRoot, "dist");
  const safeVersion = manifest.version.replace(/[^0-9A-Za-z._-]/g, "-");
  const outputPath = path.join(outputDirectory, `element-snapshot-${safeVersion}.xpi`);
  fs.mkdirSync(outputDirectory, { recursive: true });
  fs.writeFileSync(outputPath, Buffer.from(await archive.build().arrayBuffer()));

  const relativeOutput = path.relative(projectRoot, outputPath);
  const { size } = fs.statSync(outputPath);
  console.log(`Built ${relativeOutput} (${files.length} files, ${(size / 1024).toFixed(1)} KB)`);
}

build().catch((error) => {
  console.error(`Build failed: ${error.message}`);
  process.exitCode = 1;
});
