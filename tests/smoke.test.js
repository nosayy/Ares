import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => readFile(path.join(root, file), "utf8");

test("web app manifest is valid and points to an existing app icon", async () => {
  const manifest = JSON.parse(await read("manifest.webmanifest"));
  assert.equal(manifest.lang, "sk");
  assert.equal(manifest.display, "standalone");
  assert.ok(manifest.icons.length > 0);
  for (const icon of manifest.icons) {
    assert.ok(existsSync(path.join(root, icon.src.replace(/^\.\//, ""))), `Missing icon: ${icon.src}`);
  }
});

test("service worker precache contains only existing local shell files", async () => {
  const worker = await read("service-worker.js");
  const block = worker.match(/const APP_SHELL = \[([\s\S]*?)\];/);
  assert.ok(block, "APP_SHELL list must exist");
  const entries = [...block[1].matchAll(/"([^"]+)"/g)].map((match) => match[1]);
  assert.ok(entries.includes("./index.html"));
  assert.ok(entries.includes("./src/app.js"));
  for (const entry of entries) {
    if (entry === "./") continue;
    assert.ok(existsSync(path.join(root, entry.replace(/^\.\//, ""))), `Missing precache file: ${entry}`);
  }
});

test("application module imports resolve to existing local files", async () => {
  const app = await read("src/app.js");
  const imports = [...app.matchAll(/from\s+["'](\.\/[^"']+)["']/g)].map((match) => match[1]);
  assert.ok(imports.length >= 2);
  for (const specifier of imports) {
    assert.ok(existsSync(path.join(root, "src", specifier.replace(/^\.\//, ""))), `Missing module: ${specifier}`);
  }
});

test("app shell does not require remote font stylesheets", async () => {
  const css = await read("styles.css");
  assert.doesNotMatch(css, /@import\s+url\(["']https?:/i);
});