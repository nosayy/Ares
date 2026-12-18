import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const requiredFiles = [
  "index.html",
  "styles.css",
  "manifest.webmanifest",
  "service-worker.js",
  "src/app.js",
  "src/storage.js",
  "src/device-capabilities.js",
  "assets/ares-mark.svg",
  "docs/architecture.md",
  "docs/security.md"
];

test("all required ARES app-shell files are present", () => {
  for (const file of requiredFiles) {
    assert.equal(existsSync(path.resolve(root, file)), true, `Missing required file: ${file}`);
  }
});

test("PWA manifest is valid JSON and declares a standalone Slovak app", () => {
  const manifest = JSON.parse(readFileSync(path.resolve(root, "manifest.webmanifest"), "utf8"));
  assert.equal(manifest.lang, "sk");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.start_url, "./");
  assert.equal(manifest.icons[0].src, "./assets/ares-mark.svg");
});

test("application modules reference existing local modules", () => {
  const app = readFileSync(path.resolve(root, "src/app.js"), "utf8");
  const imports = [...app.matchAll(/from\s+["']\.\/([^"']+)["']/g)].map((match) => match[1]);
  assert.ok(imports.length >= 2, "Expected local module imports in app.js");
  for (const file of imports) {
    assert.equal(existsSync(path.resolve(root, "src", file)), true, `Missing imported module: ${file}`);
  }
});

test("offline shell does not depend on remote font imports", () => {
  const css = readFileSync(path.resolve(root, "styles.css"), "utf8");
  assert.equal(/@import\s+url\(["']https?:/i.test(css), false);
});