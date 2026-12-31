// Builds the plugin into build/addon and packs it as dist/<name>-<version>.xpi.
// A release on GitHub consists of that file and dist/updates.json.
//
//   node scripts/build.mjs           build once
//   node scripts/build.mjs --watch   build again after every change

import { build } from "esbuild";
import { createHash } from "node:crypto";
import { watch } from "node:fs";
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { zip } from "./zip.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const out = join(root, "build", "addon");
const { name, version } = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
/** Libraries that end up in the plugin. */
const bundled = ["katex", "marked", "preact"];

async function buildAddon() {
  await rm(out, { recursive: true, force: true });
  await cp(join(root, "addon"), out, { recursive: true, filter: (path) => basename(path) !== ".DS_Store" });

  const manifestPath = join(out, "manifest.json");
  const manifest = { ...JSON.parse(await readFile(manifestPath, "utf8")), version };
  await writeFile(manifestPath, toJSON(manifest));

  const options = { bundle: true, format: "iife", target: "firefox140", charset: "utf8", logLevel: "warning" };
  await Promise.all([
    build({
      ...options,
      entryPoints: [join(root, "src/plugin/index.ts")],
      outfile: join(out, "content/plugin.js"),
      globalName: "ClaudeReaderPlugin",
    }),
    build({
      ...options,
      entryPoints: [join(root, "src/chat/index.tsx")],
      outfile: join(out, "content/chat.js"),
      jsx: "automatic",
      jsxImportSource: "preact",
    }),
    copyKatexStyles(),
    writeLicenses(),
  ]);

  const dist = join(root, "dist");
  const file = `${name}-${version}.xpi`;
  const xpi = zip(await readFiles(out));
  await mkdir(dist, { recursive: true });
  await writeFile(join(dist, file), xpi);
  await writeFile(join(dist, "updates.json"), toJSON(updateList(manifest, file, xpi)));
  console.log(`Built ${join(dist, file)}`);
}

/**
 * Tells Zotero that this version exists and where it is. `update_url` in the
 * manifest points to this file in the latest release.
 */
function updateList({ applications, homepage_url }, file, xpi) {
  const { id, strict_min_version, strict_max_version } = applications.zotero;
  const update = {
    version,
    update_link: `${homepage_url}/releases/download/v${version}/${file}`,
    update_hash: `sha256:${createHash("sha256").update(xpi).digest("hex")}`,
    applications: { zotero: { strict_min_version, strict_max_version } },
  };
  return { addons: { [id]: { updates: [update] } } };
}

function toJSON(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/** KaTeX's style sheet and fonts, without the formats that Zotero never loads. */
async function copyKatexStyles() {
  const source = join(root, "node_modules/katex/dist");
  const target = join(out, "content/katex");
  await mkdir(join(target, "fonts"), { recursive: true });
  const css = await readFile(join(source, "katex.css"), "utf8");
  await writeFile(
    join(target, "katex.css"),
    css.replace(/,\s*url\([^)]+\.(?:woff|ttf)\)\s*format\(["'][a-z]+["']\)/g, ""),
  );
  for (const font of await readdir(join(source, "fonts"))) {
    if (font.endsWith(".woff2")) await cp(join(source, "fonts", font), join(target, "fonts", font));
  }
}

async function writeLicenses() {
  const texts = await Promise.all(
    bundled.map(async (library) => {
      const dir = join(root, "node_modules", library);
      const file = (await readdir(dir)).find((entry) => /^licen[cs]e/i.test(entry));
      return `${library}\n${"=".repeat(library.length)}\n\n${await readFile(join(dir, file), "utf8")}`;
    }),
  );
  await writeFile(join(out, "THIRD_PARTY_LICENSES.txt"), texts.join("\n\n"));
}

/** All files in a folder, with paths relative to it. */
async function readFiles(dir) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  const paths = entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
  return Promise.all(
    paths.sort().map(async (path) => ({
      name: path.slice(dir.length + 1).replaceAll("\\", "/"),
      data: await readFile(path),
    })),
  );
}

await buildAddon();

if (process.argv.includes("--watch")) {
  let timer;
  const rebuild = () => {
    clearTimeout(timer);
    timer = setTimeout(() => buildAddon().catch((error) => console.error(error.message)), 100);
  };
  for (const dir of ["src", "addon"]) watch(join(root, dir), { recursive: true }, rebuild);
  console.log("Watching for changes…");
}
