import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const requiredFiles = [
  "index.html", "styles.css", "manifest.webmanifest", "service-worker.js",
  "src/app.js", "src/storage.js", "src/device-capabilities.js", "src/local-ai.js", "assets/ares-mark.svg",
  "docs/architecture.md", "docs/security.md"
];

for (const file of requiredFiles) {
  assert.ok(existsSync(path.resolve(root, file)), `Missing required file: ${file}`);
}

const manifest = JSON.parse(readFileSync(path.resolve(root, "manifest.webmanifest"), "utf8"));
assert.equal(manifest.lang, "sk");
assert.equal(manifest.display, "standalone");
assert.equal(manifest.start_url, "./");
assert.ok(existsSync(path.resolve(root, manifest.icons[0].src)));

const app = readFileSync(path.resolve(root, "src/app.js"), "utf8");
const imports = [...app.matchAll(/from\s+["']\.\/([^"']+)["']/g)].map((match) => match[1]);
assert.ok(imports.length >= 2, "Expected local module imports in src/app.js");
for (const file of imports) {
  assert.ok(existsSync(path.resolve(root, "src", file)), `Missing imported module: ${file}`);
}

const css = readFileSync(path.resolve(root, "styles.css"), "utf8");
assert.ok(!/@import\s+url\(["']https?:/i.test(css), "Offline shell must not require remote font imports");

console.log(`ARES smoke checks passed: ${requiredFiles.length} required files, PWA manifest, module imports and offline CSS.`);