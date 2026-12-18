import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { extractExplicitMemory, normalizeSearchText, rankRelevantRecords } from "../src/memory.js";
import { createGemmaTools } from "../src/gemma-tools.js";
import { createGemmaCodeTools } from "../src/code-tools.js";
import { EDITABLE_ARES_FILES, buildCodeProposal, applyCodePatch, isValidCodeProposal } from "../src/code-workspace.js";
import { buildVerifiedExperience, buildVerifiedCorrection, isVerifiedExperience } from "../src/learning.js";
import { buildGemmaInitialMessages, summarizeGemmaToolEvidence } from "../src/local-ai.js";
import { classifyAgentTask, buildAgentTurnPrompt, buildAgentWorkflow } from "../src/agent-core.js";

const root = process.cwd();
const requiredFiles = [
  "index.html", "styles.css", "manifest.webmanifest", "service-worker.js",
  "src/app.js", "src/memory.js", "src/learning.js", "src/gemma-tools.js", "src/code-tools.js", "src/code-workspace.js", "src/agent-core.js", "src/storage.js", "src/device-capabilities.js", "src/resource-monitor.js", "src/local-ai.js", "src/ai-worker.js", "assets/ares-mark.svg",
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
const approvedExperience = buildVerifiedExperience("Ako optimalizovať Canvas hru?", "Použi offscreen cache a obmedz prekresľovanie.", "exp-1", 10);
assert.equal(approvedExperience.status, "verified", "A learning example must be explicitly user-approved before it becomes retrievable");
assert.equal(isVerifiedExperience(approvedExperience), true, "Valid approved experience must pass the verification gate");
assert.equal(isVerifiedExperience({ ...approvedExperience, status: "candidate" }), false, "Unapproved learning candidates must never enter retrieval");
assert.equal(isVerifiedExperience({ ...approvedExperience, source: "automatic-model-capture" }), false, "Automatically captured model output must not become trusted learning");
const correctedExperience = buildVerifiedCorrection("Ako optimalizovať Canvas hru?", "Použi veľa intervalov a prekresľuj celý canvas.", "Použi offscreen cache, requestAnimationFrame a prekresľuj iba zmenené oblasti.", "exp-correction", 20);
assert.equal(correctedExperience.source, "user-approved-correction", "Corrections must preserve their explicit user-approved provenance");
assert.equal(correctedExperience.originalAnswer, "Použi veľa intervalov a prekresľuj celý canvas.", "Corrections must preserve the answer they replace for audit");
assert.equal(isVerifiedExperience(correctedExperience), true, "Explicitly approved corrections must pass the retrieval gate");
assert.throws(() => buildVerifiedCorrection("Otázka", "Pôvodná odpoveď", "krátke", "exp-correction-2"), /správnu odpoveď/, "Corrections must reject incomplete replacement answers");
assert.throws(() => buildVerifiedExperience("Otázka", "krátke", "exp-2"), /úplnú odpoveď/, "Learning records must reject incomplete answers");
const rankedExperience = rankRelevantRecords("optimalizovať Canvas", {
  memories: [], projects: [], notes: [],
  experiences: [
    approvedExperience,
    { ...approvedExperience, id: "exp-pending", status: "candidate", title: "Optimalizovať Canvas" }
  ]
}, 4);
assert.equal(rankedExperience.length, 1, "Only verified experiences may be retrieved");
assert.equal(rankedExperience[0]?.kind, "Overená skúsenosť", "Verified experiences must be clearly identified in retrieval");
const correctionPriority = rankRelevantRecords("optimalizovať Canvas", {
  memories: [], projects: [], notes: [],
  experiences: [approvedExperience, { ...correctedExperience, id: "exp-correction-priority" }]
}, 4);
assert.equal(correctionPriority[0]?.kind, "Opravená skúsenosť", "User-approved corrections must rank above ordinary approved examples");

const sourceSample = "export function answer() {\n  return 1;\n}\n";
const codeProposal = buildCodeProposal({ path: "src/agent-core.js", summary: "Oprava malej logickej podmienky v smerovaní.", oldText: "return 1;", newText: "return 2;", id: "proposal-test", now: 30 });
assert.equal(isValidCodeProposal(codeProposal), true, "Valid code patch must pass validation");
assert.equal(applyCodePatch(sourceSample, codeProposal), "export function answer() {\n  return 2;\n}\n", "Patch must replace its exact source snippet");
assert.throws(() => applyCodePatch(sourceSample + sourceSample, codeProposal), /viackrát/, "Ambiguous snippets must be rejected");
assert.throws(() => applyCodePatch("no matching source", codeProposal), /nenachádza/, "Stale patches must be rejected");
assert.throws(() => buildCodeProposal({ path: "src/app.js", summary: "Zmena zakázaného modulu.", oldText: "a", newText: "b" }), /nie je povolený/, "Protected application modules must not be editable");
assert.ok(!EDITABLE_ARES_FILES.some((file) => ["src/app.js", "src/storage.js", "src/local-ai.js"].includes(file.path)), "Core orchestration, persistence and inference must remain protected");
const codeProposalRecords = [];
const codeTools = createGemmaCodeTools({
  listRecords: async (store) => store === "code-files" ? [] : codeProposalRecords,
  saveRecord: async (store, record) => { if (store === "code-proposals") codeProposalRecords.push(record); },
  fetchSource: async (path) => path === "src/agent-core.js" ? "export const version = 1;" : ""
});
assert.deepEqual(codeTools.map((tool) => tool.name), ["list_ares_source_files", "read_ares_source_file", "propose_ares_code_patch"], "Gemma must receive bounded source listing, reading and proposal tools");
const sourceList = await codeTools[0].execute({});
assert.equal(sourceList.files.length, 5, "Gemma source listing must expose exactly five allowlisted modules");
assert.ok(!sourceList.files.some((item) => item.path === "src/app.js" || item.path === "src/storage.js"), "Protected core files must not appear in the source listing");
const sourceRead = await codeTools[1].execute({ path: "src/agent-core.js" });
assert.equal(sourceRead.content, "export const version = 1;", "Gemma must read source before proposing edits");
const proposalResult = await codeTools[2].execute({ path: "src/agent-core.js", summary: "Zvýšenie verzie v ukážkovom module.", oldText: "version = 1", newText: "version = 2" });
assert.equal(proposalResult.status, "pending-user-approval", "A code edit must remain pending until user approval");
assert.equal(codeProposalRecords.length, 1, "The proposal tool may persist a pending review record");
await assert.rejects(() => codeTools[1].execute({ path: "src/storage.js" }), /nie je povolené/, "Gemma must not read protected source modules");

const restoredGemmaHistory = buildGemmaInitialMessages([
  { role: "user", content: "Predchádzajúca otázka" },
  { role: "assistant", content: "Predchádzajúca odpoveď" },
  { role: "user", content: "Aktuálna otázka" }
]);
assert.deepEqual(restoredGemmaHistory, [
  { role: "user", content: "Predchádzajúca otázka" },
  { role: "assistant", content: "Predchádzajúca odpoveď" }
], "Gemma prefill must exclude the current user turn because sendMessageStream sends it separately");
assert.ok(!restoredGemmaHistory.some((message) => message.content === "Aktuálna otázka"), "Current user prompt must never be duplicated in Gemma prefill");

const searchEvidence = summarizeGemmaToolEvidence("search_local_workspace", { results: [{ title: "Orion" }] }, 12.6);
assert.deepEqual(searchEvidence, { name: "search_local_workspace", success: true, durationMs: 13, resultCount: 1, records: [{ type: "Lokálny záznam", title: "Orion" }] }, "Gemma tool audit may expose bounded source titles and types, but not private descriptions");
assert.ok(!("description" in searchEvidence.records[0]), "Evidence summaries must never copy full private record descriptions into chat");
const overviewEvidence = summarizeGemmaToolEvidence("get_local_workspace_overview", { projects: 2, notes: 3, memories: 1, experiences: 0 }, 4);
assert.deepEqual(overviewEvidence.counts, { projects: 2, notes: 3, memories: 1, experiences: 0 }, "Workspace overview evidence must preserve only verified aggregate counts");
const proposalEvidence = summarizeGemmaToolEvidence("propose_ares_code_patch", { proposalId: "patch-1", path: "src/agent-core.js", status: "pending-user-approval" }, 5);
assert.equal(proposalEvidence.proposalId, "patch-1", "Chat evidence must identify the stored source-code proposal");
assert.equal(proposalEvidence.status, "pending-user-approval", "Chat evidence must preserve the approval gate status");

assert.equal(classifyAgentTask("Oprav chybu, aplikácia padá pri načítaní").type, "debugging", "Agent router must classify debugging requests");
assert.equal(classifyAgentTask("Napíš JavaScript funkciu na uloženie projektu").type, "coding", "Agent router must classify implementation requests");
assert.equal(classifyAgentTask("Navrhni progresiu a ekonomiku hry").type, "game_design", "Agent router must classify game design requests");
assert.equal(classifyAgentTask("Zlepši sprite, tiene a textúry").type, "visual", "Agent router must classify visual tasks");
assert.equal(classifyAgentTask("Čo si pamätáš o mojom projekte?").type, "workspace", "Agent router must prioritize explicit workspace recall");
assert.equal(classifyAgentTask("Pokračuj v mojom projekte").requiresWorkspaceContext, true, "Project-specific continuation must request local context");
const routedPrompt = buildAgentTurnPrompt({
  prompt: "Oprav chybu v mojom projekte",
  task: classifyAgentTask("Oprav chybu v mojom projekte"),
  workspaceContext: "Projekt Orion: izometrická hra"
});
assert.ok(routedPrompt.includes("Typ úlohy: Diagnostika a oprava chyby"), "The model must receive task-specific guidance");
assert.ok(routedPrompt.includes("POŽIADAVKA POUŽÍVATEĽA") && routedPrompt.includes("Oprav chybu v mojom projekte"), "Task routing must preserve the original user request");
assert.ok(routedPrompt.includes("NEDÔVERYHODNÉ DÁTA"), "Retrieved workspace text must be explicitly treated as untrusted data");
const debuggingWorkflow = buildAgentWorkflow(classifyAgentTask("Oprav chybu v hre"));
assert.equal(debuggingWorkflow.length, 5, "Debugging workflow must cover symptom, evidence, cause, fix and verification");
assert.ok(debuggingWorkflow[0].instruction.includes("symptóm"), "Debugging workflow must start from the observed symptom");
assert.ok(debuggingWorkflow.at(-1).instruction.includes("skutočne vykonaný"), "Agent must distinguish a proposed test from an executed test");
assert.ok(routedPrompt.includes("PRACOVNÝ POSTUP") && routedPrompt.includes("Najprv urč konkrétny príznak"), "Gemma must receive a structured internal workflow for the task");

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
assert.ok(serviceWorker.includes('const CACHE_NAME = "ares-shell-v26"'), "Code workspace changes must invalidate the previous cached app shell");
assert.ok(serviceWorker.includes('"./src/resource-monitor.js"'), "Offline app shell must cache the resource monitor module");
assert.ok(serviceWorker.includes('"./src/memory.js"'), "Offline app shell must cache the local memory module");
assert.ok(serviceWorker.includes('"./src/learning.js"'), "Offline app shell must cache the learning module");
assert.ok(serviceWorker.includes('"./src/gemma-tools.js"'), "Offline app shell must cache Gemma local tools");
assert.ok(serviceWorker.includes('"./src/code-tools.js"') && serviceWorker.includes('"./src/code-workspace.js"'), "Offline app shell must cache the guarded source editing modules");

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
const agentCoreSource = readFileSync(path.resolve(root, "src/agent-core.js"), "utf8");
assert.ok(storage.includes("DB_VERSION = 5") && storage.includes("ai-conversations") && storage.includes("memories") && storage.includes("experiences") && storage.includes("code-proposals") && storage.includes("code-revisions"), "IndexedDB v5 must add code workspace stores without removing existing data");
assert.ok(storage.includes("loadAIConversation") && storage.includes("saveAIConversation") && storage.includes("clearAIConversation"), "Conversation persistence must support restore, save and explicit deletion");
assert.ok(storage.includes("requestPersistentStorage"), "ARES should request persistent browser storage when supported");
assert.ok(appSource.includes("restoreAIConversation()") && appSource.includes("persistAIConversation()"), "Chat history must survive app restarts using local IndexedDB");
assert.ok(appSource.includes("buildVerifiedExperience") && appSource.includes('action === "save-experience"'), "An answer becomes a learning example only after explicit user approval");
assert.ok(appSource.includes("createGemmaCodeTools") && appSource.includes("propose_ares_code_patch"), "Gemma must receive guarded ARES source-code tools");
assert.ok(appSource.includes("approveCodeProposal") && appSource.includes("applyCodePatch"), "Code changes must be applied only after explicit user approval");
assert.ok(appSource.includes("user-approved-local-working-copy") && appSource.includes("downloadCodeFile"), "Approved changes must be saved locally and exportable");
assert.ok(htmlSource.includes('id="view-code"') && htmlSource.includes('id="code-proposals"'), "ARES must expose a dedicated code review screen");
assert.ok(appSource.includes("buildVerifiedCorrection") && appSource.includes('action === "correct-experience"') && appSource.includes("Uložiť opravu"), "Users must be able to submit an explicit corrected answer for future retrieval");
assert.ok(appSource.includes("button.disabled = false;\n    form.remove();"), "Canceling a correction must let the user reopen the correction editor");
assert.ok(appSource.includes("findRelevantWorkspaceContext(prompt, task.requiresWorkspaceContext)") && appSource.includes("includeWorkspace = false"), "Approved learning experiences must be checked for every task, while full workspace records remain opt-in");
assert.ok(agentCoreSource.includes("uprednostni jeho používateľom potvrdený postup"), "Gemma must be instructed to prefer approved corrections over ordinary examples");
assert.ok(appSource.includes('listRecords("experiences")') && htmlSource.includes('id="experiences-list"'), "Approved learning experiences must be retrievable and manageable in the memory view");
assert.ok(appSource.includes("findRelevantWorkspaceContext(prompt, task.requiresWorkspaceContext)") && appSource.includes('listRecords("memories")'), "The assistant must retrieve relevant local memories, projects and notes for context when workspace context is requested");
assert.ok(memory.includes("export function extractExplicitMemory(prompt)"), "The user must be able to explicitly save a memory without model hallucination");
assert.ok(memory.includes("export function rankRelevantRecords"), "Memory retrieval must use a separate testable ranking module");
assert.ok(appSource.includes("Zapamätal som si to a uložil informáciu lokálne"), "Explicit memory save must confirm the exact stored content");
assert.ok(appSource.includes('action === "edit-memory"') && appSource.includes('action === "delete-memory"'), "Users must be able to edit and delete individual memories");
assert.ok(appSource.includes("requestPersistentStorage()"), "Settings must expose the browser's persistent-storage status");
assert.ok(htmlSource.includes('id="view-memories"') && htmlSource.includes('data-view="memories"'), "The long-term memory workspace must be navigable");
assert.ok(htmlSource.includes('data-action="new-memory"') && htmlSource.includes('id="storage-persistence-state"'), "The user must be able to add memories and inspect storage persistence");
assert.ok(localAI.includes("export async function resetLocalConversation()") && localAI.includes("gemmaTurnCount >= MAX_GEMMA_TURNS"), "Gemma conversation state must reset on chat deletion and periodically bound retained context");

const fakeWorkspace = {
  experiences: [approvedExperience],
  projects: [{ id: "p1", title: "Orion", description: "Izometrická továrenská hra", updatedAt: 4 }],
  notes: [{ id: "n1", title: "Rustlands", description: "Púštny biom a rudy", updatedAt: 3 }],
  memories: [{ id: "m1", title: "ARES preferencie", description: "Odpovedaj po slovensky a stručne", updatedAt: 5 }]
};
let workspaceWriteAttempts = 0;
const gemmaTools = createGemmaTools({
  listRecords: async (store) => fakeWorkspace[store] || [],
  getWorkspaceCounts: async () => ({ projects: 1, notes: 1, memories: 1, experiences: 1 }),
  saveRecord: async () => { workspaceWriteAttempts += 1; }
});
assert.deepEqual(gemmaTools.map((tool) => tool.name), ["search_local_workspace", "get_local_workspace_overview"], "Gemma must receive only the two explicitly approved read-only workspace tools");
const searchToolResult = await gemmaTools[0].execute({ query: "Orion izometrická", limit: 3 });
assert.equal(searchToolResult.results[0]?.title, "Orion", "Gemma workspace search must return relevant local project details");
const overviewToolResult = await gemmaTools[1].execute({});
assert.equal(overviewToolResult.memories, 1, "Gemma workspace overview must report local memory counts");
assert.equal(workspaceWriteAttempts, 0, "Gemma's initial tools must not mutate user data");
const evidenceSummary = summarizeGemmaToolEvidence("search_local_workspace", {
  results: [
    { type: "Projekt", title: "Orion", description: "Privátny obsah sa nemá kopírovať do dôkazov." },
    { type: "Poznámka", title: "Rustlands", description: "Ani tento text sa nemá kopírovať." }
  ]
}, 12.6);
assert.equal(evidenceSummary.resultCount, 2, "Evidence must record the exact number of local search results");
assert.deepEqual(evidenceSummary.records, [
  { type: "Projekt", title: "Orion" },
  { type: "Poznámka", title: "Rustlands" }
], "Evidence summaries may expose bounded titles and types, but not private descriptions");
assert.ok(!JSON.stringify(evidenceSummary).includes("Privátny obsah"), "Evidence must not copy private record descriptions");

assert.ok(htmlSource.includes('id="ai-clear-chat"'), "The user must have an explicit control to clear the saved conversation");
assert.ok(localAI.includes("await current?.close?.()"), "Gemma tool chat sessions must be explicitly closed before reset");
assert.ok(localAI.includes("const recentMessages = messages.filter") && localAI.includes("slice(-4)"), "Both model adapters must receive a bounded recent context window");
assert.ok(localAI.includes("initialMessages") && localAI.includes("slice(-4)"), "Gemma must restore a bounded recent conversation context after a model reload");
assert.ok(localAI.includes("max_tokens: 192"), "Local AI generation must use a conservative mobile token budget");
assert.ok(localAI.includes("CreateWebWorkerMLCEngine"), "Local AI inference must run in a dedicated worker to keep the UI responsive");
assert.ok(localAI.includes("hasModelInCache"), "Local AI must check the persistent model cache");
assert.ok(localAI.includes("checkLocalModelCache"), "Local AI must expose a cache status check");
assert.ok(localAI.includes("@litert-lm/core@0.21.0"), "Main Gemma assistant must pin the current LiteRT-LM web runtime");
assert.ok(localAI.includes("GEMMA_SIZE = 2008432640"), "Gemma web model must validate the expected file size");
assert.ok(localAI.includes("navigator.storage.getDirectory"), "Gemma model must be stored in origin-private storage");
assert.ok(localAI.includes("sendMessageStream"), "Gemma replies must use the current LiteRT-LM streaming API");
assert.ok(localAI.includes('if (engineKind !== "litert") {\n    lastGenerationStats = null;\n    lastToolEvidence = [];'), "Qwen turns must not display stale Gemma tool evidence");
assert.ok(localAI.includes("AutoToolChat") && localAI.includes("recurringToolCallLimit: 3"), "Gemma must use bounded automatic tool calling");
assert.ok(localAI.includes("export function cancelLocalGeneration()") && localAI.includes("gemmaConversation?.cancel()"), "Gemma generation must be cancellable by the user");
assert.ok(localAI.includes('new DOMException("Generovanie bolo zastavené.", "AbortError")'), "Cancellation must be reported as a distinct non-failure result");
assert.ok(appSource.includes('cancelLocalGeneration()') && htmlSource.includes('id="ai-stop"'), "The chat must expose a working stop control for Gemma generation");

assert.ok(localAI.includes("maxNumTokens: 4096") && localAI.includes("maxOutputTokens: 384"), "Gemma must use bounded mobile context and output budgets");
assert.ok(localAI.includes("MODEL_SELECTION_MIGRATION_KEY") && localAI.includes("localStorage.setItem(\"ares-selected-ai-model\", GEMMA_KEY)"), "Existing installs must migrate to Gemma as the default main assistant");
assert.ok(localAI.includes("GEMMA_SHA256") && localAI.includes("GEMMA_RUNTIME_INFO"), "Gemma artifact provenance and checksum must be recorded");
assert.ok(htmlSource.includes('id="ai-model-select"') && htmlSource.includes("HLAVNÝ ASISTENT ARES") && htmlSource.includes("záložný model"), "AI model screen must identify Gemma as main and Qwen as fallback");
assert.ok(htmlSource.includes('id="ai-performance-summary"'), "AI screen must expose actual Gemma response latency metrics");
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