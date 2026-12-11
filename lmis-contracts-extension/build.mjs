import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { createRequire } from "module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

let esbuild;
try {
  esbuild = require("esbuild");
} catch {
  esbuild = require(path.resolve(__dirname, "../travel-agency-extension/node_modules/esbuild"));
}

const isWatch = process.argv.includes("--watch");
const distDir = path.join(__dirname, "dist");

function ensureDirectoryExistence(filePath) {
  const dirname = path.dirname(filePath);
  if (!fs.existsSync(dirname)) {
    fs.mkdirSync(dirname, { recursive: true });
  }
}

function copyFileSync(src, dest) {
  ensureDirectoryExistence(dest);
  fs.copyFileSync(src, dest);
}

function copyFolderSync(src, dest) {
  if (!fs.existsSync(src)) return;
  if (!fs.existsSync(dest)) fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyFolderSync(srcPath, destPath);
    } else {
      copyFileSync(srcPath, destPath);
    }
  }
}

function copyStaticAssets() {
  copyFileSync(path.join(__dirname, "manifest.json"), path.join(distDir, "manifest.json"));
  copyFileSync(path.join(__dirname, "src/popup/popup.html"), path.join(distDir, "popup/popup.html"));
  copyFileSync(path.join(__dirname, "src/popup/popup.css"), path.join(distDir, "popup/popup.css"));
  copyFolderSync(path.join(__dirname, "icons"), path.join(distDir, "icons"));
}

async function build() {
  if (!fs.existsSync(distDir)) {
    fs.mkdirSync(distDir, { recursive: true });
  }
  copyStaticAssets();

  const buildOptions = {
    entryPoints: [
      { in: "src/background/collectorWorker.ts", out: "background/collectorWorker" },
      { in: "src/popup/popup.ts", out: "popup/popup" },
    ],
    bundle: true,
    outdir: distDir,
    format: "esm",
    target: "es2022",
    sourcemap: true,
    minify: false,
    logLevel: "info",
  };

  if (isWatch) {
    const ctx = await esbuild.context(buildOptions);
    await ctx.watch();
    console.log("Watching Ethio-LMIS Contracts Collector for changes...");
  } else {
    await esbuild.build(buildOptions);
    console.log("✓ Built Ethio-LMIS Contracts Collector into dist/");
  }
}

build().catch((err) => {
  console.error("Build failed:", err);
  process.exit(1);
});
