// Builds the plugin into build/addon and packs it as dist/<name>-<version>.xpi.
//
//   node scripts/build.mjs           build once
//   node scripts/build.mjs --watch   build again after every change

import { build } from "esbuild";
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
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  await writeFile(manifestPath, `${JSON.stringify({ ...manifest, version }, null, 2)}\n`);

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

  const target = join(root, "dist", `${name}-${version}.xpi`);
  await mkdir(join(root, "dist"), { recursive: true });
  await writeFile(target, zip(await readFiles(out)));
  console.log(`Built ${target}`);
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
