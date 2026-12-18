import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { extractExplicitMemory, normalizeSearchText, rankRelevantRecords } from "../src/memory.js";

const root = process.cwd();
const requiredFiles = [
  "index.html", "styles.css", "manifest.webmanifest", "service-worker.js",
  "src/app.js", "src/memory.js", "src/storage.js", "src/device-capabilities.js", "src/resource-monitor.js", "src/local-ai.js", "src/ai-worker.js", "assets/ares-mark.svg",
  "docs/architecture.md", "docs/security.md"
];

for (const file of requiredFiles) {
  assert.ok(existsSync(path.resolve(root, file)), `Missing required file: ${file}`);
}

assert.equal(normalizeSearchText("Červená žiarovka"), "cervena ziarovka", "Memory search must normalize Slovak diacritics");
assert.equal(extractExplicitMemory("Zapamätaj si, že ARES je offline."), "ARES je offline.", "Explicit memory command must preserve the user's exact statement");
assert.equal(extractExplicitMemory("Prosím, zapamätaj si že mám POCO X7 Pro."), "mám POCO X7 Pro.", "Explicit memory command must accept polite Slovak phrasing");
assert.equal(extractExplicitMemory("Ulož do pamäte: Odpovedaj po slovensky."), "Odpovedaj po slovensky.", "Alternative explicit memory command must be recognized");
assert.equal(extractExplicitMemory("Ahoj ARES"), null, "Ordinary chat must never be silently stored as long-term memory");
const rankedMemory = rankRelevantRecords("grafika izometria", {
  memories: [{ id: "m1", title: "Grafický štýl", description: "izometrická grafika", updatedAt: 2 }],
  projects: [{ id: "p1", title: "Grafika", description: "grafika", updatedAt: 3 }],
  notes: []
}, 4);
assert.equal(rankedMemory[0]?.kind, "Dlhodobá pamäť", "Explicit memories must receive a relevance boost");
assert.ok(rankedMemory.length <= 4, "Retrieval must cap the number of prompt excerpts");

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

const serviceWorker = readFileSync(path.resolve(root, "service-worker.js"), "utf8");
assert.ok(serviceWorker.includes('const CACHE_NAME = "ares-shell-v16"'), "Resource monitor changes must invalidate the previous cached app shell");
assert.ok(serviceWorker.includes('"./src/resource-monitor.js"'), "Offline app shell must cache the resource monitor module");
assert.ok(serviceWorker.includes('"./src/memory.js"'), "Offline app shell must cache the local memory module");

const htmlSource = readFileSync(path.resolve(root, "index.html"), "utf8");
const resourceMonitor = readFileSync(path.resolve(root, "src/resource-monitor.js"), "utf8");
assert.ok(resourceMonitor.includes("performance.memory"), "Resource monitor must report browser-exposed JavaScript heap usage");
assert.ok(resourceMonitor.includes("measureUserAgentSpecificMemory"), "Resource monitor should use the page memory API when the browser permits it");
assert.ok(htmlSource.includes("JS HEAP ARES") && htmlSource.includes("RAM ZARIADENIA"), "Monitor labels must distinguish app heap from approximate device RAM");
assert.equal(css.split(".resource-monitor{position:relative;flex:none}").length - 1, 1, "Resource monitor styles must not be duplicated");
assert.ok(resourceMonitor.includes("navigator.deviceMemory"), "Resource monitor must show the browser-provided device RAM estimate");
assert.ok(resourceMonitor.includes("% vyťaženia skryté"), "Resource monitor must not invent CPU utilization values");
assert.ok(resourceMonitor.includes("% vyťaženia skryté"), "Resource monitor must not invent GPU utilization values");
assert.ok(htmlSource.includes('id="resource-monitor-toggle"'), "Chat top bar must expose the compact resource monitor");

const storage = readFileSync(path.resolve(root, "src/storage.js"), "utf8");
const memory = readFileSync(path.resolve(root, "src/memory.js"), "utf8");
const localAI = readFileSync(path.resolve(root, "src/local-ai.js"), "utf8");
const appSource = readFileSync(path.resolve(root, "src/app.js"), "utf8");
assert.ok(storage.includes("DB_VERSION = 3") && storage.includes("ai-conversations") && storage.includes("memories"), "IndexedDB must migrate safely to persistent conversation and memory stores");
assert.ok(storage.includes("loadAIConversation") && storage.includes("saveAIConversation") && storage.includes("clearAIConversation"), "Conversation persistence must support restore, save and explicit deletion");
assert.ok(storage.includes("requestPersistentStorage"), "ARES should request persistent browser storage when supported");
assert.ok(appSource.includes("restoreAIConversation()") && appSource.includes("persistAIConversation()"), "Chat history must survive app restarts using local IndexedDB");
assert.ok(appSource.includes("findRelevantWorkspaceContext(prompt)") && appSource.includes('listRecords("memories")'), "The assistant must retrieve relevant local memories, projects and notes for context");
assert.ok(memory.includes("export function extractExplicitMemory(prompt)"), "The user must be able to explicitly save a memory without model hallucination");
assert.ok(memory.includes("export function rankRelevantRecords"), "Memory retrieval must use a separate testable ranking module");
assert.ok(appSource.includes("Zapamätal som si to a uložil informáciu lokálne"), "Explicit memory save must confirm the exact stored content");
assert.ok(appSource.includes('action === "edit-memory"') && appSource.includes('action === "delete-memory"'), "Users must be able to edit and delete individual memories");
assert.ok(appSource.includes("requestPersistentStorage()"), "Settings must expose the browser's persistent-storage status");
assert.ok(htmlSource.includes('id="view-memories"') && htmlSource.includes('data-view="memories"'), "The long-term memory workspace must be navigable");
assert.ok(htmlSource.includes('data-action="new-memory"') && htmlSource.includes('id="storage-persistence-state"'), "The user must be able to add memories and inspect storage persistence");
assert.ok(localAI.includes("export async function resetLocalConversation()") && localAI.includes("gemmaTurnCount >= 4"), "Gemma conversation state must reset on chat deletion and periodically bound retained context");

assert.ok(htmlSource.includes('id="ai-clear-chat"'), "The user must have an explicit control to clear the saved conversation");
assert.ok(localAI.includes("await current?.delete?.()"), "Gemma conversation sessions must be explicitly disposed before reset");
assert.ok(localAI.includes("const recentMessages = messages.filter") && localAI.includes("slice(-4)"), "Both model adapters must receive a bounded recent context window");
assert.ok(localAI.includes("messages.slice(0, -1)"), "Gemma must restore prior conversation turns after a model reload");
assert.ok(localAI.includes("max_tokens: 192"), "Local AI generation must use a conservative mobile token budget");
assert.ok(localAI.includes("CreateWebWorkerMLCEngine"), "Local AI inference must run in a dedicated worker to keep the UI responsive");
assert.ok(localAI.includes("hasModelInCache"), "Local AI must check the persistent model cache");
assert.ok(localAI.includes("checkLocalModelCache"), "Local AI must expose a cache status check");
assert.ok(localAI.includes("@litert-lm/core@0.18.0"), "Experimental Gemma path must pin the LiteRT-LM web runtime");
assert.ok(localAI.includes("GEMMA_SIZE = 2008432640"), "Gemma web model must validate the expected file size");
assert.ok(localAI.includes("navigator.storage.getDirectory"), "Gemma model must be stored in origin-private storage");
assert.ok(localAI.includes("sendMessageStreaming"), "Gemma replies must use the LiteRT-LM streaming API");
assert.ok(htmlSource.includes('id="ai-model-select"') && htmlSource.includes("Gemma 4 E2B"), "AI model screen must expose the experimental model choice");
assert.ok(htmlSource.includes('id="view-chat"') && htmlSource.includes('id="ai-chat-form"'), "PWA must open with a dedicated chat-first screen");
assert.ok(appSource.includes('const views = ["chat"'), "Chat must be the primary navigation view");
assert.ok(appSource.includes('if (syncState) syncState.textContent'), "Network updates must tolerate the removed optional sync-state element");
assert.ok(appSource.includes('document.querySelectorAll("[data-view]").forEach((button) => {'), "Every navigation control must receive a direct click handler");
assert.ok(!appSource.includes('event.target.closest("[data-view]")'), "View navigation must not depend on delegated event-target traversal");
assert.ok(appSource.includes("startLocalAI().catch"), "A cached model must be auto-started on app launch");
assert.ok(appSource.includes("requestAnimationFrame(paintResponse)"), "Chat updates must be batched to animation frames");
assert.ok(appSource.includes("Spustiť uložený model") || appSource.includes("Spustiť vybraný model"), "App must offer a launch action for a cached model");
assert.ok(!appSource.includes('Prvé načítanie modelu vyžaduje internet.'), "Cached model startup must not be blocked while offline");

console.log(`ARES smoke checks passed: ${requiredFiles.length} required files, PWA manifest, module imports and offline CSS.`);