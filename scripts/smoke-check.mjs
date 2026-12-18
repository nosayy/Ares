import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { extractExplicitMemory, normalizeSearchText, rankRelevantRecords } from "../src/memory.js";
import { createGemmaTools } from "../src/gemma-tools.js";
import { createGemmaCodeTools } from "../src/code-tools.js";
import { EDITABLE_ARES_FILES, buildCodeProposal, applyCodePatch, isValidCodeProposal, computeLineDiff, validateModuleSyntax } from "../src/code-workspace.js";
import {
  buildVerifiedExperience,
  buildVerifiedCorrection,
  isVerifiedExperience,
  buildWebKnowledgeRecord,
  isVerifiedKnowledge,
  buildGemmaRule,
  isValidGemmaRule,
  exportTrainingDatasetJsonl,
  buildColabLoraScript
} from "../src/learning.js";
import {
  LOCAL_MODELS,
  AI_PERFORMANCE_PROFILES,
  buildGemmaInitialMessages,
  summarizeGemmaToolEvidence
} from "../src/local-ai.js";
import { classifyAgentTask, buildAgentTurnPrompt, buildAgentWorkflow, selectToolNamesForTask } from "../src/agent-core.js";
import { assertSafePublicUrl, extractReadableWebContent } from "../server/webSafety.js";
import { buildSandboxSrcdoc, extractRunnableSnippet, bundleGitHubHtmlGame } from "../src/game-sandbox.js";
import { createGemmaGithubTools } from "../src/github-client.js";

const root = process.cwd();
const serverSource = readFileSync(path.resolve(root, "server.js"), "utf8");
const renderConfig = readFileSync(path.resolve(root, "render.yaml"), "utf8");
assert.ok(serverSource.includes('app.get("/health"'), "Node backend must expose a readiness endpoint for hosting health checks");
assert.ok(renderConfig.includes("healthCheckPath: /health") && renderConfig.includes("startCommand: npm start"), "Render blueprint must start the Express server and use its health endpoint");
assert.ok(renderConfig.includes("key: NODE_ENV") && renderConfig.includes("value: production"), "Render backend must run with production security behavior");
assert.ok(renderConfig.includes("key: APP_URL") && renderConfig.includes("key: GITHUB_CLIENT_SECRET") && renderConfig.includes("key: SESSION_SECRET") && renderConfig.includes("generateValue: true"), "Render blueprint must require secrets/configuration to be supplied outside source control");
const oauthHelpersSource = readFileSync(path.resolve(root, "server/oauthHelpers.js"), "utf8");
assert.ok(oauthHelpersSource.includes("createSessionCookie") && oauthHelpersSource.includes("aes-256-gcm"), "GitHub access tokens must be encrypted in stateless cookies");
assert.ok(oauthHelpersSource.includes('sameSite: "lax"') && oauthHelpersSource.includes("httpOnly: true"), "GitHub auth cookies must use HttpOnly and SameSite=Lax");
const webSafetySource = readFileSync(path.resolve(root, "server/webSafety.js"), "utf8");
assert.ok(webSafetySource.includes("readResponseBodyLimited") && serverSource.includes("readResponseBodyLimited(response, 1500000)"), "Web learning must cap streamed response bodies");
assert.ok(!serverSource.includes('sameSite: "none"'), "GitHub auth cookies must not allow cross-site subrequests");
assert.ok(oauthHelpersSource.includes("createHmac") && !oauthHelpersSource.includes("new Map()"), "OAuth state must not depend on process-memory storage");
const requiredFiles = [
  "index.html", "styles.css", "manifest.webmanifest", "service-worker.js", "server.js", "render.yaml",
  "server/oauthHelpers.js", "server/webSafety.js", "tests/server-auth.test.js", "tests/web-safety.test.js",
  "src/app.js", "src/memory.js", "src/learning.js", "src/gemma-tools.js", "src/code-tools.js", "src/code-workspace.js",
  "src/github-client.js", "src/web-learning.js", "src/game-sandbox.js", "src/agent-core.js", "src/storage.js", "src/device-capabilities.js",
  "src/resource-monitor.js", "src/local-ai.js", "src/gemma-worker.js", "src/ai-worker.js", "assets/ares-mark.svg",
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
assert.equal(approvedExperience.status, "verified");
assert.equal(isVerifiedExperience(approvedExperience), true);
assert.equal(isVerifiedExperience({ ...approvedExperience, status: "candidate" }), false);
assert.equal(isVerifiedExperience({ ...approvedExperience, source: "automatic-model-capture" }), false);

const correctedExperience = buildVerifiedCorrection("Ako optimalizovať Canvas hru?", "Použi veľa intervalov a prekresľuj celý canvas.", "Použi offscreen cache, requestAnimationFrame a prekresľuj iba zmenené oblasti.", "exp-correction", 20);
assert.equal(correctedExperience.source, "user-approved-correction");
assert.equal(isVerifiedExperience(correctedExperience), true);

const webKnowledge = buildWebKnowledgeRecord({
  url: "https://developer.mozilla.org/en-US/docs/Games",
  title: "MDN Game Dev",
  content: "RequestAnimationFrame synchronizes canvas updates with browser refresh rate for smooth 60fps games.",
  topic: "Canvas",
  id: "know-1"
});
assert.equal(isVerifiedKnowledge(webKnowledge), true, "Web-learned knowledge must pass validation");
const rankedWithWeb = rankRelevantRecords("Canvas updates", { knowledge: [webKnowledge] }, 4);
assert.equal(rankedWithWeb[0]?.kind, "Znalosť z internetu", "Web-learned knowledge must be retrievable");

const gemmaRule = buildGemmaRule({
  title: "Canvas DPR a dotyk",
  rule: "Použi devicePixelRatio a touch-action: none na plátne.",
  trigger: "HTML5 Canvas",
  status: "active",
  id: "rule-1"
});
assert.equal(isValidGemmaRule(gemmaRule), true, "Gemma behavior rule must pass validation");
const loraExport = exportTrainingDatasetJsonl({
  experiences: [approvedExperience, correctedExperience],
  gemmaRules: [gemmaRule],
  knowledge: [webKnowledge]
});
assert.equal(loraExport.count, 4, "JSONL exporter must include verified experiences, active rules, and web knowledge");
assert.ok(loraExport.jsonl.split("\n").every((line) => JSON.parse(line).messages?.length === 3));
assert.ok(buildColabLoraScript().includes("gemma-4-E2B-it"), "Colab LoRA script must target Gemma 4 E2B");

const sourceSample = "export function answer() {\n  return 1;\n}\n";
const codeProposal = buildCodeProposal({ path: "src/agent-core.js", summary: "Oprava malej logickej podmienky v smerovaní.", oldText: "return 1;", newText: "return 2;", id: "proposal-test", now: 30 });
assert.equal(isValidCodeProposal(codeProposal), true, "Valid code patch must pass validation");
assert.equal(applyCodePatch(sourceSample, codeProposal), "export function answer() {\n  return 2;\n}\n");
assert.throws(() => applyCodePatch(sourceSample + sourceSample, codeProposal), /viackrát/);
assert.throws(() => applyCodePatch("no matching source", codeProposal), /nenachádza/);
assert.throws(() => buildCodeProposal({ path: "src/app.js", summary: "Zmena zakázaného modulu.", oldText: "a", newText: "b" }), /nie je povolený/);
assert.ok(!EDITABLE_ARES_FILES.some((file) => ["src/app.js", "src/storage.js", "src/local-ai.js"].includes(file.path)));

const newGameProposal = buildCodeProposal({
  path: "games/dodge/index.html",
  summary: "Vytvorenie novej mobilnej Canvas hry",
  oldText: "",
  newText: "<canvas id=\"g\"></canvas>",
  source: "github-create",
  id: "gh-create-1",
  now: 40
});
assert.equal(isValidCodeProposal(newGameProposal), true, "github-create proposal must pass validation");
assert.equal(applyCodePatch("", newGameProposal), "<canvas id=\"g\"></canvas>");

const diffResult = computeLineDiff("const a = 1;\nconst b = 2;", "const a = 1;\nconst b = 3;\nconst c = 4;");
assert.equal(diffResult.removed, 1);
assert.equal(diffResult.added, 2);
assert.equal(validateModuleSyntax("export function ok() { return 42; }").valid, true);
assert.equal(validateModuleSyntax("export function bad( { return; }").valid, false);

await assert.rejects(() => assertSafePublicUrl("http://127.0.0.1:3000/secret"), /IP adresy/);
await assert.rejects(() => assertSafePublicUrl("http://169.254.169.254/latest/meta-data/"), /IP adresy/);
await assert.rejects(() => assertSafePublicUrl("file:///etc/passwd"), /HTTP/);
const extractedWeb = extractReadableWebContent("<html><head><title>Test Hra</title></head><body><script>alert(1)</script><h1>Herná slučka</h1><p>Použi delta time pre stabilnú fyziku.</p></body></html>", "text/html", "https://example.com");
assert.equal(extractedWeb.title, "Test Hra");
assert.ok(extractedWeb.content.includes("Použi delta time") && !extractedWeb.content.includes("alert(1)"));

const agentCoreReal = readFileSync(path.resolve(root, "src/agent-core.js"), "utf8");
const codeProposalRecords = [];
const codeTools = createGemmaCodeTools({
  listRecords: async (store) => store === "code-files" ? [] : codeProposalRecords,
  saveRecord: async (store, record) => { if (store === "code-proposals") codeProposalRecords.push(record); },
  fetchSource: async (p) => p === "src/agent-core.js" ? agentCoreReal : ""
});
assert.deepEqual(codeTools.map((tool) => tool.name), ["list_ares_source_files", "read_ares_source_file", "propose_ares_code_patch"]);
const sourceList = await codeTools[0].execute({});
assert.equal(sourceList.files.length, 5);
const readAgentCore = await codeTools[1].execute({ path: "./agent-core.js", offset: 0 });
assert.equal(readAgentCore.path, "src/agent-core.js", "read_ares_source_file must normalize bare/relative paths like ./agent-core.js");
assert.ok(readAgentCore.content.includes("WORKFLOWS"), "First chunk must include top of src/agent-core.js");
assert.equal(readAgentCore.truncated, true, "read_ares_source_file must chunk >4200 char files to fit 4096-token KV cache");
assert.equal(readAgentCore.nextOffset, 4200);
let reconstructedAgentCore = readAgentCore.content;
let nextOffset = readAgentCore.nextOffset;
while (nextOffset != null) {
  const part = await codeTools[1].execute({ path: "agent-core.js", offset: nextOffset });
  reconstructedAgentCore += part.content;
  nextOffset = part.truncated ? part.nextOffset : null;
}
assert.ok(reconstructedAgentCore.includes("buildAgentTurnPrompt"), "Offset continuation must reconstruct full src/agent-core.js");

const savedGemmaRules = [];
const savedProjects = [];
const savedNotes = [];
let sandboxLoaded = null;
const gemmaTools = createGemmaTools({
  listRecords: async (store) => (store === "gemma-rules" ? savedGemmaRules : store === "projects" ? savedProjects : []),
  saveRecord: async (store, rec) => {
    if (store === "gemma-rules") savedGemmaRules.push(rec);
    if (store === "projects") savedProjects.push(rec);
    if (store === "notes") savedNotes.push(rec);
  },
  getWorkspaceCounts: async () => ({ projects: savedProjects.length, notes: savedNotes.length, memories: 1, experiences: 1, knowledge: 1, gemmaRules: savedGemmaRules.length }),
  onPreviewSandbox: async (payload) => { sandboxLoaded = payload; }
});
assert.ok(
  gemmaTools.some((t) => t.name === "list_gemma_behavior_rules") &&
  gemmaTools.some((t) => t.name === "propose_gemma_behavior_rule") &&
  gemmaTools.some((t) => t.name === "preview_in_game_sandbox") &&
  gemmaTools.some((t) => t.name === "create_or_update_project") &&
  gemmaTools.some((t) => t.name === "save_game_note")
);
await gemmaTools.find((t) => t.name === "propose_gemma_behavior_rule").execute({
  title: "Vyhni sa undefined",
  rule: "Pred prístupom k vlastnostiam over existenciu objektu."
});
assert.equal(savedGemmaRules.length, 1);
await gemmaTools.find((t) => t.name === "create_or_update_project").execute({
  title: "Cyber Runner",
  description: "Nekonečná mobilná 2D hra s dotykovým skokom a zbieraním energie."
});
assert.equal(savedProjects.length, 1);
await gemmaTools.find((t) => t.name === "save_game_note").execute({
  title: "Canvas touch fix",
  content: "Vždy nastav touch-action: none na herné plátno."
});
assert.equal(savedNotes.length, 1);
await gemmaTools.find((t) => t.name === "preview_in_game_sandbox").execute({
  title: "Cyber Runner",
  htmlCode: "<!doctype html><html><body><canvas id='c'></canvas></body></html>"
});
assert.equal(sandboxLoaded?.title, "Cyber Runner");

const ghTools = createGemmaGithubTools({ getActiveRepo: () => ({ owner: "test", name: "repo", branch: "main" }), saveRecord: async () => {} });
assert.ok(ghTools.some((tool) => tool.name === "github_create_file_proposal"), "GitHub tools must expose github_create_file_proposal");

const restoredGemmaHistory = buildGemmaInitialMessages([
  { role: "user", content: "Predchádzajúca otázka" },
  { role: "assistant", content: "Predchádzajúca odpoveď" },
  { role: "user", content: "Aktuálna otázka" }
]);
assert.equal(restoredGemmaHistory.length, 2);

const promptWithRules = buildAgentTurnPrompt({ prompt: "Uprav hru", gemmaRulesContext: "- Touch rule: touch-action: none" });
assert.ok(promptWithRules.includes("NAUČENÉ PRAVIDLÁ SPRÁVANIA GEMMY") && promptWithRules.includes("touch-action: none"));

assert.equal(classifyAgentTask("Oprav chybu, aplikácia padá pri načítaní").type, "debugging");
assert.equal(classifyAgentTask("Napíš JavaScript funkciu na uloženie projektu").type, "coding");
assert.equal(classifyAgentTask("Pripoj môj GitHub repozitár a urob commit").type, "github");
assert.equal(classifyAgentTask("Vyhľadaj na internete dokumentáciu k WebGPU").type, "research");

assert.deepEqual(selectToolNamesForTask(classifyAgentTask("Ahoj"), "Ahoj", "off"), []);
assert.equal(selectToolNamesForTask(classifyAgentTask("Ahoj"), "Ahoj", "all"), null);
assert.deepEqual(selectToolNamesForTask(classifyAgentTask("Ahoj ako sa máš?"), "Ahoj ako sa máš?", "auto"), []);
const githubAutoTools = selectToolNamesForTask(classifyAgentTask("Vypíš súbory v GitHub repozitári"), "Vypíš súbory v GitHub repozitári", "auto");
assert.ok(githubAutoTools.includes("github_list_repo_files") && !githubAutoTools.includes("search_web_knowledge"));

assert.ok(LOCAL_MODELS.some((m) => m.key === "gemma-4-e2b-web") && LOCAL_MODELS.some((m) => m.key === "gemma-4-e4b-web"));
assert.equal(AI_PERFORMANCE_PROFILES.eco.enableThinking, false);
assert.ok(AI_PERFORMANCE_PROFILES.deep.thinkingBudget > AI_PERFORMANCE_PROFILES.balanced.thinkingBudget);

const css = readFileSync(path.resolve(root, "styles.css"), "utf8");
assert.ok(!/@import\s+url\(["']https?:/i.test(css));
assert.equal(css.split(".resource-monitor{position:relative;flex:none}").length - 1, 1);

const sandboxHtml = buildSandboxSrcdoc("ctx.fillRect(0, 0, 10, 10);");
assert.ok(sandboxHtml.includes("<canvas") && sandboxHtml.includes("ares-sandbox"), "Game sandbox must wrap JS and attach error bridge");
assert.ok(extractRunnableSnippet("```html\n<canvas></canvas>\n```")?.includes("<canvas>"), "Snippet extractor must detect runnable HTML blocks");
const bundledMultiFile = await bundleGitHubHtmlGame(
  '<!doctype html><html><head><link rel="stylesheet" href="./style.css"></head><body><canvas></canvas><script src="game.js"></script><script src="https://evil.example/a.js"></script></body></html>',
  "games/demo/index.html",
  async (rel) => (rel === "games/demo/style.css" ? "body{margin:0}" : rel === "games/demo/game.js" ? "console.log('$& ok');" : "")
);
assert.ok(bundledMultiFile.includes("body{margin:0}") && bundledMultiFile.includes("console.log('$& ok')") && bundledMultiFile.includes("https://evil.example/a.js"), "Bundler must inline local relative assets and leave external links untouched");

const serviceWorker = readFileSync(path.resolve(root, "service-worker.js"), "utf8");
assert.ok(serviceWorker.includes('const CACHE_NAME = "ares-shell-v33"'));
assert.ok(
  serviceWorker.includes('"./src/github-client.js"') &&
  serviceWorker.includes('"./src/web-learning.js"') &&
  serviceWorker.includes('"./src/game-sandbox.js"') &&
  serviceWorker.includes('"./src/gemma-worker.js"')
);

const htmlSource = readFileSync(path.resolve(root, "index.html"), "utf8");
const storage = readFileSync(path.resolve(root, "src/storage.js"), "utf8");
const appSource = readFileSync(path.resolve(root, "src/app.js"), "utf8");
assert.ok(storage.includes("DB_VERSION = 7") && storage.includes('"knowledge"') && storage.includes('"gemma-rules"'));
assert.ok(
  htmlSource.includes('id="view-github" data-github-pane="files"') &&
  htmlSource.includes('id="github-new-repo-form"') &&
  htmlSource.includes('id="approve-all-proposals-btn"') &&
  htmlSource.includes('id="view-sandbox"') &&
  htmlSource.includes('id="sandbox-learn-error-btn"') &&
  htmlSource.includes('id="gemma-self-learning-panel"') &&
  htmlSource.includes('id="export-gemma-jsonl-btn"') &&
  htmlSource.includes('id="mobile-sheet"') &&
  htmlSource.includes('id="mobile-bottom-nav"') &&
  htmlSource.includes('id="live-activity-banner"') &&
  htmlSource.includes('id="chat-thinking-mode"') &&
  htmlSource.includes('id="chat-tool-mode"') &&
  htmlSource.includes('id="chat-cap-badge"') &&
  htmlSource.includes('id="ai-image-input"') &&
  htmlSource.includes('value="gemma-4-e4b-web"')
);
assert.ok(
  appSource.includes("activateLocalWorkingCopy") &&
  appSource.includes("rollbackCodeRevision") &&
  appSource.includes("commitGitHubFile") &&
  appSource.includes("createGitHubRepo") &&
  appSource.includes("approveAllPendingProposals") &&
  appSource.includes("bundleGitHubHtmlGame") &&
  appSource.includes("exportTrainingDatasetJsonl") &&
  appSource.includes("runLocalAIBenchmark") &&
  appSource.includes("selectToolNamesForTask") &&
  appSource.includes("getGemmaCapabilities") &&
  appSource.includes("speechSynthesis")
);

console.log(`ARES smoke checks passed: ${requiredFiles.length} required files, Gemma 2026 Worker/E4B/Vision/Thinking/Routing, Mobile Agent Shell, Rulebook & LoRA Export, GitHub Repo Creator/CI, Web Learning, and Benchmark.`);