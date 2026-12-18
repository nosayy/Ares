import {
  listRecords,
  saveRecord,
  deleteRecord,
  getWorkspaceCounts,
  loadAIConversation,
  saveAIConversation,
  clearAIConversation,
  requestPersistentStorage,
  exportWorkspaceSnapshot,
  importWorkspaceSnapshot
} from "./storage.js";
import { inspectDeviceCapabilities } from "./device-capabilities.js";
import {
  loadLocalModel,
  generateLocalReply,
  getLocalModelStatus,
  checkLocalModelCache,
  LOCAL_MODELS,
  getSelectedModelKey,
  setSelectedModel,
  getPerformanceProfileKey,
  setPerformanceProfileKey,
  runLocalAIBenchmark,
  resetLocalConversation,
  setGemmaTools,
  getLastGenerationStats,
  GEMMA_RUNTIME_INFO,
  cancelLocalGeneration,
  getGemmaCapabilities,
  isGemmaModelKey
} from "./local-ai.js";
import { initResourceMonitor, updateResourceAIState } from "./resource-monitor.js";
import { extractExplicitMemory, rankRelevantRecords } from "./memory.js";
import {
  buildVerifiedExperience,
  buildVerifiedCorrection,
  buildWebKnowledgeRecord,
  buildGemmaRule,
  isValidGemmaRule,
  exportTrainingDatasetJsonl,
  buildColabLoraScript
} from "./learning.js";
import { createGemmaTools } from "./gemma-tools.js";
import { createGemmaCodeTools } from "./code-tools.js";
import { EDITABLE_ARES_FILES, applyCodePatch, computeLineDiff, validateModuleSyntax } from "./code-workspace.js";
import { classifyAgentTask, buildAgentTurnPrompt, selectToolNamesForTask } from "./agent-core.js";
import {
  fetchGitHubAuthStatus,
  startGitHubOAuthPopup,
  connectGitHubTokenSession,
  disconnectGitHub,
  listGitHubRepos,
  createGitHubRepo,
  listGitHubBranches,
  listGitHubTree,
  readGitHubFile,
  commitGitHubFile,
  fetchGitHubActivity,
  createGitHubPullRequest,
  createGemmaGithubTools
} from "./github-client.js";
import { searchWebTopics, fetchReadableWebPage, createGemmaWebTools } from "./web-learning.js";
import { STARTER_GAME_TEMPLATES, buildSandboxSrcdoc, extractRunnableSnippet, bundleGitHubHtmlGame } from "./game-sandbox.js";

const $ = (selector) => document.querySelector(selector);
const views = ["chat", "code", "github", "sandbox", "memories", "projects", "notes", "ai", "settings"];
const viewTitles = {
  chat: "Chat",
  code: "Kód ARES",
  github: "GitHub",
  sandbox: "Náhľad hry",
  memories: "Pamäť a učenie",
  projects: "Projekty",
  notes: "Poznámky",
  ai: "AI model",
  settings: "Nastavenia"
};

let editorType = "projects";
let editingRecordId = null;
let editingCreatedAt = null;
let storagePersistencePromise = null;
let toastTimer;

const AI_SYSTEM_PROMPT = "Si Gemma, hlavný lokálny asistent ARES pre vývoj hier. Vždy odpovedaj po slovensky, prirodzene, jasne a priamo. Najprv odpovedz na skutočnú otázku používateľa; nevymýšľaj si súvislosti ani neodbiehaj. Pri zložitej úlohe navrhni krátky plán a potom postupuj po overiteľných krokoch. Rozlišuj potvrdené fakty, odhady a návrhy. Nikdy netvrď, že si otvorila alebo upravila súbor, spustila test, commitla na GitHub alebo vykonala akciu, ak to ARES skutočne neurobil. Máš prístup k lokálnym projektom, poznámkam, spomienkam, internetovým znalostiam a používateľom schváleným skúsenostiam cez search_local_workspace a get_local_workspace_overview. Vlastné pravidlá správania a ponaučenia z chýb bez zmeny kódu ARES rieš cez list_gemma_behavior_rules a propose_gemma_behavior_rule. Pri práci s vlastným kódom ARES použi list_ares_source_files, read_ares_source_file a propose_ares_code_patch. Pri práci s pripojeným GitHub repozitárom použi github_list_repo_files, github_read_file, github_propose_file_edit a github_create_file_proposal. Pri učení z internetu použi search_web_knowledge a learn_from_web_url. Každý návrh úpravy, nového súboru alebo pravidla čaká na schválenie používateľom. Tieto nástroje sú dostupné iba v hlavnom Gemma režime; ak ich aktuálny model nemá, povedz to a nepredstieraj prístup.";

let aiHistory = [{ role: "system", content: AI_SYSTEM_PROMPT }];
let projectSearchTimer = null;
let noteSearchTimer = null;
let githubSearchTimer = null;
let aiBusy = false;
let aiCanCancel = false;
let aiCacheStatus = { checking: false, cached: null, error: null, modelId: null };
let aiCacheCheckPromise = null;
let selectedModelKey = getSelectedModelKey();
let activeProjectTag = "";
try {
  activeProjectTag = localStorage.getItem("ares-active-project") || "";
} catch {}

let chatThinkingMode = "auto";
let chatToolMode = "auto";
let pendingImageAttachment = null;
let activeSpeechUtterance = null;
try {
  const savedThink = localStorage.getItem("ares-thinking-mode");
  if (["fast", "auto", "think"].includes(savedThink)) chatThinkingMode = savedThink;
  const savedTool = localStorage.getItem("ares-tool-mode");
  if (["auto", "all", "off"].includes(savedTool)) chatToolMode = savedTool;
} catch {}

// Live runtime override hooks for approved self-code modules
let activeClassifyAgentTask = classifyAgentTask;
let activeBuildAgentTurnPrompt = buildAgentTurnPrompt;
let activeRankRelevantRecords = rankRelevantRecords;
let activeExtractExplicitMemory = extractExplicitMemory;
const activeModuleOverrides = new Set();

// Live editing / tool activity state
let liveActivity = null;
let inspectedCodePath = EDITABLE_ARES_FILES[0].path;

// Game sandbox state
let sandboxInitialized = false;
let sandboxCustomCode = "";
let sandboxLastError = "";

// Voice recognition state
let activeSpeechRecognition = null;

// GitHub workspace state
const githubState = {
  connected: false,
  mode: null,
  user: null,
  oauthConfigured: false,
  repos: [],
  activeRepo: null,
  branches: [],
  files: [],
  currentFile: null
};

async function fetchAresSourceFile(path) {
  const response = await fetch("./" + path, { cache: "no-store" });
  if (!response.ok) throw new Error("Zdrojový súbor sa nepodarilo načítať (HTTP " + response.status + ").");
  return response.text();
}

function reportLiveActivity(activity) {
  liveActivity = { ...activity, updatedAt: Date.now() };
  renderLiveActivityBanner();
  renderCodeLiveBanner();
}

function renderLiveActivityBanner() {
  const banner = $("#live-activity-banner");
  if (!banner) return;
  if (!liveActivity) {
    banner.hidden = true;
    return;
  }
  banner.hidden = false;
  $("#live-activity-title").textContent = liveActivity.target
    ? `ARES · ${liveActivity.target}`
    : "ARES pracuje s nástrojom";
  $("#live-activity-detail").textContent = liveActivity.detail || "Prebieha operácia…";
}

function renderCodeLiveBanner() {
  const banner = $("#code-live-banner");
  if (!banner) return;
  if (!liveActivity || !["reading", "proposing", "proposed", "github-read"].includes(liveActivity.stage)) {
    banner.hidden = true;
    return;
  }
  banner.hidden = false;
  $("#code-live-banner-title").textContent = `Živá aktivita: ${liveActivity.target || "Kód"}`;
  $("#code-live-banner-detail").textContent = liveActivity.detail || "";
}

function registerAllGemmaTools() {
  setGemmaTools([
    ...createGemmaTools({
      listRecords,
      saveRecord,
      getWorkspaceCounts,
      onActivity: reportLiveActivity,
      onPreviewSandbox: async ({ title, htmlCode }) => {
        loadCodeIntoSandbox(htmlCode, title, true);
        showToast(`Gemma načítala hru „${title}“ do Sandboxu.`);
      }
    }),
    ...createGemmaCodeTools({ listRecords, saveRecord, fetchSource: fetchAresSourceFile, onActivity: reportLiveActivity }),
    ...createGemmaGithubTools({
      getActiveRepo: () => githubState.activeRepo,
      saveRecord,
      onActivity: reportLiveActivity
    }),
    ...createGemmaWebTools({ saveRecord, onActivity: reportLiveActivity })
  ]);
}

registerAllGemmaTools();

function showToast(message) {
  const toast = $("#toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2800);
}

function setSidebarOpen(open) {
  const sidebar = $("#sidebar");
  const backdrop = $("#sidebar-backdrop");
  if (sidebar) sidebar.classList.toggle("open", open);
  if (backdrop) backdrop.hidden = !open;
}

function setMobileSheetOpen(open) {
  const sheet = $("#mobile-sheet");
  const backdrop = $("#mobile-sheet-backdrop");
  if (sheet) sheet.hidden = !open;
  if (backdrop) backdrop.hidden = !open;
}

function setCodeMobileTab(tab) {
  const split = $("#code-studio-split");
  if (split) split.dataset.mobilePane = tab;
  document.querySelectorAll("[data-code-tab]").forEach((btn) => {
    const active = btn.dataset.codeTab === tab;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
}

function setGitHubMobileTab(tab) {
  const view = $("#view-github");
  const split = $("#github-studio-split");
  if (view) view.dataset.githubPane = tab;
  if (split) split.dataset.mobilePane = tab;
  document.querySelectorAll("[data-github-tab]").forEach((btn) => {
    const active = btn.dataset.githubTab === tab;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
  if (tab === "activity" && githubState.connected && githubState.activeRepo) {
    refreshGitHubActivity();
  }
}

function navigate(view) {
  if (!views.includes(view)) return;
  for (const name of views) {
    $(`#view-${name}`)?.classList.toggle("active", name === view);
  }
  document.querySelectorAll("[data-view]").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === view);
  });
  const titleEl = $("#page-title");
  if (titleEl) titleEl.textContent = viewTitles[view] || view;
  setSidebarOpen(false);
  setMobileSheetOpen(false);
  if (view === "projects") renderProjects();
  if (view === "notes") renderNotes();
  if (view === "memories") renderMemories();
  if (view === "code") renderCodeLab();
  if (view === "github") refreshGitHubView();
  if (view === "sandbox") ensureSandboxReady();
  if (view === "settings") renderSettings();
  if (view === "ai") {
    refreshAIState();
    checkAIModelCache();
  }
}

function escapeHTML(value = "") {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

function formatDate(timestamp) {
  if (!timestamp) return "—";
  return new Intl.DateTimeFormat("sk-SK", { day: "numeric", month: "short", year: "numeric" }).format(new Date(timestamp));
}

function renderDiffTableHTML(oldText, newText) {
  if (!String(oldText || "")) {
    const lines = String(newText || "").replace(/\r\n/g, "\n").split("\n").slice(0, 240);
    const rows = lines.map((line, index) => (
      `<div class="diff-row added"><span class="diff-ln"></span><span class="diff-ln">${index + 1}</span><span class="diff-sign">+</span><span class="diff-code">${escapeHTML(line)}</span></div>`
    )).join("");
    return `<div class="muted-meta tabular-nums" style="margin-bottom:6px">+${lines.length} riadkov · nový súbor</div><div class="diff-table">${rows}</div>`;
  }
  const { hunks, added, removed } = computeLineDiff(oldText, newText);
  const rows = hunks.map((line) => {
    const cls = line.type === "added" ? "added" : line.type === "removed" ? "removed" : "context";
    const sign = line.type === "added" ? "+" : line.type === "removed" ? "−" : " ";
    return `<div class="diff-row ${cls}"><span class="diff-ln">${line.oldLine ?? ""}</span><span class="diff-ln">${line.newLine ?? ""}</span><span class="diff-sign">${sign}</span><span class="diff-code">${escapeHTML(line.text)}</span></div>`;
  }).join("");
  return `<div class="muted-meta tabular-nums" style="margin-bottom:6px">+${added} riadkov · −${removed} riadkov</div><div class="diff-table">${rows}</div>`;
}

function renderLineNumberedCodeHTML(source) {
  const lines = String(source || "").replace(/\r\n/g, "\n").split("\n");
  return lines.map((line, index) => (
    `<div class="code-line"><span class="code-line-num">${index + 1}</span><span class="code-line-text">${escapeHTML(line)}</span></div>`
  )).join("");
}

function syncProjectSelectors(projects) {
  const activeSelect = $("#active-project-select");
  const knowledgeSelect = $("#knowledge-project-tag");
  const validTitles = new Set(projects.map((p) => p.title));
  if (activeProjectTag && !validTitles.has(activeProjectTag)) {
    activeProjectTag = "";
    try { localStorage.removeItem("ares-active-project"); } catch {}
  }

  const optionsHtml = projects.map((p) => `<option value="${escapeHTML(p.title)}">${escapeHTML(p.title)}</option>`).join("");
  if (activeSelect) {
    activeSelect.innerHTML = `<option value="">Všetky projekty</option>${optionsHtml}`;
    activeSelect.value = activeProjectTag;
  }
  if (knowledgeSelect) {
    const current = knowledgeSelect.value;
    knowledgeSelect.innerHTML = `<option value="">Všeobecná znalosť (pre všetky hry)</option>${optionsHtml}`;
    knowledgeSelect.value = validTitles.has(current) ? current : activeProjectTag;
  }
  const label = $("#chat-context-label");
  if (label) {
    label.textContent = activeProjectTag
      ? `Projekt: ${activeProjectTag} · Pamäť aktívna`
      : "Projekt: Všetky · Pamäť aktívna";
  }
}

async function renderProjects() {
  const projects = await listRecords("projects");
  syncProjectSelectors(projects);
  const query = ($("#project-search")?.value || "").trim().toLocaleLowerCase("sk");
  const filtered = projects.filter((project) => `${project.title} ${project.description}`.toLocaleLowerCase("sk").includes(query));
  const html = filtered.map((project) => (
    `<article class="project-item"><h3>${escapeHTML(project.title)}</h3><p>${escapeHTML(project.description || "Bez popisu.")}</p><div class="item-meta">UPRAVENÉ ${formatDate(project.updatedAt)}</div></article>`
  )).join("");
  $("#all-projects").innerHTML = html || `<div class="empty-state">${query ? "Nenašli sa žiadne zodpovedajúce projekty." : "Zatiaľ nemáš žiadny projekt. Vytvor prvý herný koncept."}</div>`;
  const recentProjects = $("#recent-projects");
  if (recentProjects) {
    recentProjects.innerHTML = projects.slice(0, 3).map((project) => (
      `<article class="project-item"><h3>${escapeHTML(project.title)}</h3><p>${escapeHTML(project.description || "Bez popisu.")}</p><div class="item-meta">UPRAVENÉ ${formatDate(project.updatedAt)}</div></article>`
    )).join("") || '<div class="empty-state compact">Zatiaľ tu nemáš žiadny projekt.</div>';
  }
}

async function renderNotes() {
  const notes = await listRecords("notes");
  const query = ($("#note-search")?.value || "").trim().toLocaleLowerCase("sk");
  const filtered = notes.filter((note) => `${note.title} ${note.description}`.toLocaleLowerCase("sk").includes(query));
  $("#notes-list").innerHTML = filtered.map((note) => (
    `<article class="note-item"><h3>${escapeHTML(note.title)}</h3><p>${escapeHTML(note.description || "Prázdna poznámka.")}</p><div class="item-meta">UPRAVENÉ ${formatDate(note.updatedAt)}</div></article>`
  )).join("") || `<div class="empty-state">${query ? "Nenašli sa žiadne poznámky." : "Zatiaľ tu nie sú poznámky. Zapíš si prvý nápad."}</div>`;
}

async function renderMemories() {
  const [memories, experiences, knowledge, projects, gemmaRules] = await Promise.all([
    listRecords("memories"),
    listRecords("experiences"),
    listRecords("knowledge").catch(() => []),
    listRecords("projects").catch(() => []),
    listRecords("gemma-rules").catch(() => [])
  ]);
  syncProjectSelectors(projects);

  const rulesHost = $("#gemma-rules-list");
  if (rulesHost) {
    const sortedRules = gemmaRules.filter(isValidGemmaRule).sort((a, b) => {
      const rank = { pending: 0, active: 1, disabled: 2 };
      return (rank[a.status] ?? 9) - (rank[b.status] ?? 9) || (b.updatedAt || 0) - (a.updatedAt || 0);
    });
    rulesHost.innerHTML = sortedRules.map((rule) => {
      const statusLabel = rule.status === "pending"
        ? "ČAKÁ NA SCHVÁLENIE"
        : rule.status === "active"
          ? "AKTÍVNE PRAVIDLO"
          : "VYPNUTÉ";
      const ruleBody = rule.rule || rule.description || "";
      return `<article class="note-item memory-item">
        <div class="memory-card-top"><span>${statusLabel}${rule.trigger ? ` · ${escapeHTML(rule.trigger)}` : ""}</span>
          <div class="memory-actions">
            ${rule.status === "pending" ? `<button class="text-button" type="button" data-action="approve-gemma-rule" data-id="${escapeHTML(rule.id)}">Schváliť</button>` : `<button class="text-button" type="button" data-action="toggle-gemma-rule" data-id="${escapeHTML(rule.id)}">${rule.status === "active" ? "Vypnúť" : "Zapnúť"}</button>`}
            <button class="text-button danger-text" type="button" data-action="delete-gemma-rule" data-id="${escapeHTML(rule.id)}">Odstrániť</button>
          </div>
        </div>
        <h3>${escapeHTML(rule.title)}</h3>
        <p>${escapeHTML(ruleBody)}</p>
        <div class="item-meta">${rule.source === "gemma-self-learned" ? "Navrhla Gemma" : "Vytvoril používateľ"} · ${formatDate(rule.updatedAt || rule.createdAt)}</div>
      </article>`;
    }).join("") || '<div class="empty-state">Zatiaľ nie sú uložené žiadne vlastné pravidlá Gemmy. Môžeš pridať pravidlo ručne alebo požiadať Gemmu, nech si zapíše ponaučenie cez <code>propose_gemma_behavior_rule</code>.</div>';
  }

  const knowledgeHost = $("#knowledge-list");
  if (knowledgeHost) {
    knowledgeHost.innerHTML = knowledge.map((item) => `<article class="note-item memory-item">
      <div class="memory-card-top"><span>ZNALOSŤ Z INTERNETU${item.projectTag ? ` · ${escapeHTML(item.projectTag)}` : item.topic ? ` · ${escapeHTML(item.topic)}` : ""}</span>
        <div class="memory-actions">
          <button class="text-button danger-text" type="button" data-action="delete-knowledge" data-id="${escapeHTML(item.id)}">Odstrániť</button>
        </div>
      </div>
      <h3>${escapeHTML(item.title)}</h3>
      <p>${escapeHTML(item.summary || item.description.slice(0, 260))}</p>
      <div class="item-meta">${escapeHTML(item.url)} · ${formatDate(item.updatedAt || item.createdAt)}</div>
    </article>`).join("") || '<div class="empty-state">Zatiaľ nie sú uložené žiadne znalosti z internetu. Vyhľadaj tému alebo načítaj URL vyššie.</div>';
  }

  const host = $("#memories-list");
  host.innerHTML = memories.map((memory) => `<article class="note-item memory-item">
    <div class="memory-card-top"><span>POUŽÍVATEĽOM ULOŽENÉ</span>
      <div class="memory-actions">
        <button class="text-button" type="button" data-action="edit-memory" data-id="${escapeHTML(memory.id)}">Upraviť</button>
        <button class="text-button danger-text" type="button" data-action="delete-memory" data-id="${escapeHTML(memory.id)}">Odstrániť</button>
      </div>
    </div>
    <h3>${escapeHTML(memory.title)}</h3><p>${escapeHTML(memory.description || "")}</p>
    <div class="item-meta">ULOŽENÉ ${formatDate(memory.updatedAt || memory.createdAt)}</div>
  </article>`).join("") || '<div class="empty-state">Zatiaľ nemáš uložené žiadne spomienky. Môžeš ich pridať tlačidlom alebo v chate napísať „Zapamätaj si, že…“.</div>';

  const experienceHost = $("#experiences-list");
  experienceHost.innerHTML = experiences.filter((item) => item.status === "verified").map((item) => `<article class="note-item memory-item experience-item">
    <div class="memory-card-top"><span>${item.source === "user-approved-correction" ? "OPRAVA POTVRDENÁ POUŽÍVATEĽOM" : "POTVRDENÉ POUŽÍVATEĽOM"}</span>
      <button class="text-button danger-text" type="button" data-action="delete-experience" data-id="${escapeHTML(item.id)}">Odstrániť</button>
    </div>
    <h3>${escapeHTML(item.title)}</h3><p><strong>Otázka:</strong> ${escapeHTML(item.question)}</p>${item.originalAnswer ? `<p><strong>Pôvodná odpoveď:</strong> ${escapeHTML(item.originalAnswer)}</p>` : ""}<p><strong>${item.source === "user-approved-correction" ? "Opravená odpoveď" : "Schválená odpoveď"}:</strong> ${escapeHTML(item.answer)}</p>
    <div class="item-meta">OVERENÉ ${formatDate(item.updatedAt || item.createdAt)}</div>
  </article>`).join("") || '<div class="empty-state">Zatiaľ tu nie sú overené skúsenosti. Po dobrej odpovedi ju môžeš schváliť priamo v chate.</div>';
}

async function inspectCodeModule(path) {
  inspectedCodePath = path;
  const [workingFiles, revisions] = await Promise.all([
    listRecords("code-files"),
    listRecords("code-revisions")
  ]);
  const working = workingFiles.find((item) => item.path === path);
  const content = working?.content ?? await fetchAresSourceFile(path);
  const isActivated = activeModuleOverrides.has(path);

  $("#code-inspector-title").textContent = path;
  $("#code-inspector-meta").textContent = working
    ? `Lokálna pracovná kópia${isActivated ? " · AKTÍVNA V RELÁCII" : " · pripravená na aktiváciu"}`
    : "Pôvodný zdrojový súbor";

  const viewer = $("#code-viewer");
  if (viewer) viewer.innerHTML = renderLineNumberedCodeHTML(content);

  const actionsHost = $("#code-inspector-actions");
  if (actionsHost) {
    const buttons = [];
    if (working) {
      buttons.push(`<button class="primary-button compact-btn" type="button" data-action="activate-code-file" data-path="${escapeHTML(path)}">${isActivated ? "Znova načítať" : "Aktivovať"}</button>`);
      buttons.push(`<button class="secondary-button compact-btn" type="button" data-action="download-code-file" data-path="${escapeHTML(path)}">Stiahnuť</button>`);
      if (githubState.connected && githubState.activeRepo) {
        buttons.push(`<button class="secondary-button compact-btn" type="button" data-action="push-code-to-github" data-path="${escapeHTML(path)}">Na GitHub</button>`);
        buttons.push(`<button class="secondary-button compact-btn" type="button" data-action="push-code-pr-github" data-path="${escapeHTML(path)}">GitHub + PR</button>`);
      }
    }
    actionsHost.innerHTML = buttons.join("");
  }

  const fileRevisions = revisions
    .filter((rev) => rev.path === path)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, 5);
  const revBlock = $("#code-revisions-block");
  const revList = $("#code-revisions-list");
  if (revBlock && revList) {
    revBlock.hidden = fileRevisions.length === 0;
    revList.innerHTML = fileRevisions.map((rev) => (
      `<div class="revision-row"><span>Záloha pred zmenou · ${formatDate(rev.createdAt)}</span><button class="secondary-button compact-btn" type="button" data-action="rollback-code-revision" data-id="${escapeHTML(rev.id)}">Vrátiť späť</button></div>`
    )).join("");
  }
}

async function renderCodeLab() {
  const [proposals, workingFiles] = await Promise.all([listRecords("code-proposals"), listRecords("code-files")]);
  const workingByPath = new Map(workingFiles.map((file) => [file.path, file]));
  const fileList = $("#code-source-files");
  if (fileList) {
    fileList.innerHTML = EDITABLE_ARES_FILES.map((file) => {
      const working = workingByPath.get(file.path);
      const selected = inspectedCodePath === file.path;
      const active = activeModuleOverrides.has(file.path);
      return `<article class="code-file-row ${selected ? "is-selected" : ""}">
        <div><strong>${escapeHTML(file.path)}</strong><small>${escapeHTML(file.purpose)}</small></div>
        <span class="code-file-state ${working ? "is-modified" : ""}">${active ? "AKTÍVNA ÚPRAVA" : working ? "LOKÁLNA ÚPRAVA" : "PÔVODNÝ ZDROJ"}</span>
        <button class="secondary-button compact-btn" type="button" data-action="inspect-code-file" data-path="${escapeHTML(file.path)}">Zobraziť</button>
      </article>`;
    }).join("");
  }

  renderCodeLiveBanner();

  const proposalHost = $("#code-proposals");
  if (!proposalHost) return;
  const ordered = proposals.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const pendingCount = ordered.filter((p) => p.status === "pending").length;
  const approveAllBtn = $("#approve-all-proposals-btn");
  if (approveAllBtn) {
    approveAllBtn.hidden = pendingCount < 2;
    approveAllBtn.textContent = `Schváliť všetko čakajúce (${pendingCount})`;
  }
  proposalHost.innerHTML = ordered.map((proposal) => {
    const isGitHubCreate = proposal.source === "github-create";
    const isGitHub = proposal.source === "github-proposed" || isGitHubCreate;
    const status = proposal.status === "pending"
      ? (isGitHubCreate ? "NOVÝ SÚBOR · ČAKÁ NA COMMIT" : "ČAKÁ NA SCHVÁLENIE")
      : proposal.status === "applied"
        ? (isGitHub ? "COMMITNUTÉ NA GITHUB" : "ULOŽENÉ V PRACOVNEJ KÓPII")
        : "ZAMIETNUTÉ";
    const targetLabel = isGitHub && proposal.meta?.owner
      ? `GitHub · ${proposal.meta.owner}/${proposal.meta.repo}/${proposal.path}`
      : proposal.path;
    const canSandboxTest = isGitHub && /\.(html?|js|mjs)$/i.test(proposal.path);
    const sandboxBtn = proposal.status === "pending" && canSandboxTest
      ? `<button class="secondary-button compact-btn" type="button" data-action="test-proposal-sandbox" data-id="${escapeHTML(proposal.id)}">▶ Otestovať v sandboxe</button>`
      : "";
    const actions = proposal.status === "pending"
      ? `<button class="primary-button compact-btn" type="button" data-action="approve-code-proposal" data-id="${escapeHTML(proposal.id)}">${isGitHub ? "Schváliť a commitnúť" : "Schváliť úpravu"}</button>${sandboxBtn}<button class="text-button danger-text" type="button" data-action="reject-code-proposal" data-id="${escapeHTML(proposal.id)}">Zamietnuť</button>`
      : proposal.status === "applied" && !isGitHub
        ? `<button class="secondary-button compact-btn" type="button" data-action="activate-code-file" data-path="${escapeHTML(proposal.path)}">Aktivovať</button><button class="secondary-button compact-btn" type="button" data-action="download-code-file" data-path="${escapeHTML(proposal.path)}">Stiahnuť</button>`
        : "";
    return `<article class="code-proposal-card">
      <div class="code-proposal-top"><span class="code-file-state">${status}</span><span>${escapeHTML(targetLabel)}</span></div>
      <h3>${escapeHTML(proposal.summary)}</h3>
      ${renderDiffTableHTML(proposal.oldText, proposal.newText)}
      <div class="code-proposal-actions">${actions}</div>
    </article>`;
  }).join("") || '<div class="empty-state">Gemma zatiaľ nenavrhla žiadne zmeny. V chate ju požiadaj o kontrolu modulov ARES alebo GitHub repozitára.</div>';

  await inspectCodeModule(inspectedCodePath).catch(() => {});
}

async function activateLocalWorkingCopy(path) {
  const working = (await listRecords("code-files")).find((item) => item.path === path);
  if (!working?.content) throw new Error("Pre tento modul zatiaľ neexistuje schválená lokálna úprava.");
  const syntax = validateModuleSyntax(working.content);
  if (!syntax.valid) throw new Error("Syntaktická kontrola zlyhala: " + syntax.error);

  const rewrittenSource = working.content.replace(
    /from\s+["']\.\/([^"']+)["']/g,
    (_, dep) => `from "${window.location.origin}/src/${dep}"`
  );
  const blobUrl = URL.createObjectURL(new Blob([rewrittenSource], { type: "text/javascript" }));
  try {
    const mod = await import(blobUrl);
    if (path === "src/agent-core.js" && typeof mod.classifyAgentTask === "function" && typeof mod.buildAgentTurnPrompt === "function") {
      activeClassifyAgentTask = mod.classifyAgentTask;
      activeBuildAgentTurnPrompt = mod.buildAgentTurnPrompt;
    } else if (path === "src/memory.js" && typeof mod.rankRelevantRecords === "function" && typeof mod.extractExplicitMemory === "function") {
      activeRankRelevantRecords = mod.rankRelevantRecords;
      activeExtractExplicitMemory = mod.extractExplicitMemory;
    } else if (path === "src/gemma-tools.js" && typeof mod.createGemmaTools === "function") {
      setGemmaTools([
        ...mod.createGemmaTools({ listRecords, getWorkspaceCounts }),
        ...createGemmaCodeTools({ listRecords, saveRecord, fetchSource: fetchAresSourceFile, onActivity: reportLiveActivity }),
        ...createGemmaGithubTools({ getActiveRepo: () => githubState.activeRepo, saveRecord, onActivity: reportLiveActivity }),
        ...createGemmaWebTools({ saveRecord, onActivity: reportLiveActivity })
      ]);
    }
    activeModuleOverrides.add(path);
    await renderCodeLab();
    showToast(`Lokálna úprava ${path} je aktívna v tejto relácii.`);
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

async function approveCodeProposal(id, { silentRender = false } = {}) {
  const proposal = (await listRecords("code-proposals")).find((item) => item.id === id);
  if (!proposal || proposal.status !== "pending") throw new Error("Návrh už nie je čakajúci na schválenie.");

  if (proposal.source === "github-proposed" || proposal.source === "github-create") {
    if (!githubState.connected) throw new Error("Najprv pripoj GitHub v časti GitHub.");
    const owner = proposal.meta?.owner || githubState.activeRepo?.owner;
    const repo = proposal.meta?.repo || githubState.activeRepo?.name;
    const branch = proposal.meta?.branch || githubState.activeRepo?.branch || "main";
    if (!owner || !repo) throw new Error("Chýba cieľový GitHub repozitár.");

    let sha = "";
    let updated = "";
    if (proposal.source === "github-create") {
      try {
        const existing = await readGitHubFile(owner, repo, proposal.path, branch);
        sha = existing.sha || "";
      } catch {
        // Creating a brand-new file in the repo
      }
      updated = proposal.newText;
    } else {
      const remote = await readGitHubFile(owner, repo, proposal.path, branch);
      sha = remote.sha;
      updated = applyCodePatch(remote.content, proposal);
    }

    const result = await commitGitHubFile({
      owner,
      repo,
      path: proposal.path,
      content: updated,
      message: proposal.summary,
      sha,
      branch
    });
    await saveRecord("code-proposals", { ...proposal, status: "applied", commitUrl: result.commitUrl || "", updatedAt: Date.now() });
    if (githubState.activeRepo?.owner === owner && githubState.activeRepo?.name === repo) {
      loadGitHubFileTree().catch(() => {});
      refreshGitHubActivity().catch(() => {});
    }
    if (!silentRender) {
      await renderCodeLab();
      showToast(`Zmena commitnutá do ${owner}/${repo} (${result.branch}).`);
    }
    return;
  }

  const working = (await listRecords("code-files")).find((item) => item.path === proposal.path);
  const currentSource = working?.content ?? await fetchAresSourceFile(proposal.path);
  const updatedSource = applyCodePatch(currentSource, proposal);
  const syntax = validateModuleSyntax(updatedSource);
  if (!syntax.valid) throw new Error("Návrh obsahuje syntaktickú chybu: " + syntax.error);

  const now = Date.now();
  await saveRecord("code-revisions", {
    id: crypto.randomUUID(),
    title: proposal.path,
    path: proposal.path,
    content: currentSource,
    proposalId: proposal.id,
    createdAt: now,
    updatedAt: now
  });
  await saveRecord("code-files", {
    id: proposal.path,
    title: proposal.path,
    path: proposal.path,
    content: updatedSource,
    source: "user-approved-local-working-copy",
    updatedAt: now,
    createdAt: working?.createdAt || now
  });
  await saveRecord("code-proposals", { ...proposal, status: "applied", appliedAt: now, updatedAt: now });
  inspectedCodePath = proposal.path;
  if (!silentRender) {
    await renderCodeLab();
    showToast("Úprava schválená v lokálnej pracovnej kópii.");
  }
}

async function approveAllPendingProposals() {
  const pending = (await listRecords("code-proposals"))
    .filter((item) => item.status === "pending")
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  if (!pending.length) return;
  let approved = 0;
  let lastError = null;
  for (const proposal of pending) {
    try {
      await approveCodeProposal(proposal.id, { silentRender: true });
      approved += 1;
    } catch (error) {
      lastError = error;
    }
  }
  await renderCodeLab();
  if (lastError) {
    showToast(`Schválených ${approved}/${pending.length}. Posledná chyba: ${lastError.message}`);
  } else {
    showToast(`Všetky návrhy (${approved}) boli schválené a spracované.`);
  }
}

async function testProposalInSandbox(proposalId) {
  const all = await listRecords("code-proposals");
  const proposal = all.find((item) => item.id === proposalId);
  if (!proposal) throw new Error("Návrh sa nenašiel.");
  let code = proposal.newText;
  const owner = proposal.meta?.owner || githubState.activeRepo?.owner;
  const repo = proposal.meta?.repo || githubState.activeRepo?.name;
  const branch = proposal.meta?.branch || githubState.activeRepo?.branch || "main";
  if (proposal.source === "github-proposed" && githubState.connected && owner && repo) {
    const remote = await readGitHubFile(owner, repo, proposal.path, branch);
    code = applyCodePatch(remote.content, proposal);
  }
  if (/\.html?$/i.test(proposal.path)) {
    const pendingByPath = new Map(
      all
        .filter((item) => item.status === "pending" && item.source === "github-create" && (!owner || item.meta?.owner === owner) && (!repo || item.meta?.repo === repo))
        .map((item) => [item.path, item.newText])
    );
    code = await bundleGitHubHtmlGame(code, proposal.path, async (relPath) => {
      if (pendingByPath.has(relPath)) return pendingByPath.get(relPath);
      if (githubState.connected && owner && repo) {
        const remote = await readGitHubFile(owner, repo, relPath, branch);
        return remote.content;
      }
      throw new Error("Súbor sa nenašiel");
    });
  }
  loadCodeIntoSandbox(code, `Návrh: ${proposal.path}`, true);
  navigate("sandbox");
}

async function rollbackCodeRevision(revisionId) {
  const revision = (await listRecords("code-revisions")).find((item) => item.id === revisionId);
  if (!revision || typeof revision.content !== "string") throw new Error("Revízia sa nenašla.");
  const now = Date.now();
  await saveRecord("code-files", {
    id: revision.path,
    title: revision.path,
    path: revision.path,
    content: revision.content,
    source: "user-approved-local-working-copy",
    updatedAt: now,
    createdAt: now
  });
  inspectedCodePath = revision.path;
  await renderCodeLab();
  showToast(`Obnovená predchádzajúca verzia pre ${revision.path}.`);
}

async function downloadCodeFile(path) {
  const working = (await listRecords("code-files")).find((item) => item.path === path);
  if (!working || typeof working.content !== "string") throw new Error("Lokálna upravená verzia sa nenašla.");
  const blob = new Blob([working.content], { type: "text/javascript;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = path.replaceAll("/", "_");
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast("Pripravil som upravený súbor na stiahnutie.");
}

async function pushCodeFileToGitHub(path, createPR = false) {
  if (!githubState.connected || !githubState.activeRepo) {
    throw new Error("Vyber najprv pripojený GitHub repozitár v časti GitHub.");
  }
  const working = (await listRecords("code-files")).find((item) => item.path === path);
  if (!working?.content) throw new Error("Lokálna pracovná kópia neexistuje.");
  const { owner, name, branch } = githubState.activeRepo;
  const slug = path.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase();
  const newBranch = createPR ? `ares/${slug}-${Date.now().toString().slice(-5)}` : "";
  const targetBranch = newBranch || branch;

  let sha = "";
  try {
    const existing = await readGitHubFile(owner, name, path, branch);
    sha = existing.sha;
  } catch {
    // Creating a new file in the repository if it does not exist yet
  }
  await commitGitHubFile({
    owner,
    repo: name,
    path,
    content: working.content,
    message: `ARES: aktualizácia modulu ${path}`,
    sha,
    branch,
    newBranch
  });
  if (createPR && newBranch) {
    const pr = await createGitHubPullRequest({
      owner,
      repo: name,
      title: `ARES: aktualizácia ${path}`,
      body: `Návrh zmeny pripravený a schválený lokálnym štúdiom ARES pre modul \`${path}\`.`,
      head: targetBranch,
      base: branch
    });
    showToast(`Pull Request #${pr.number} vytvorený v ${owner}/${name}.`);
    return;
  }
  showToast(`Súbor ${path} bol odoslaný do ${owner}/${name}.`);
}

// GitHub Workspace Logic
async function refreshGitHubView({ silent = false } = {}) {
  try {
    const status = await fetchGitHubAuthStatus();
    githubState.connected = Boolean(status.connected);
    githubState.mode = status.mode;
    githubState.user = status.user;
    githubState.oauthConfigured = Boolean(status.oauthConfigured);

    const title = $("#github-connection-title");
    const detail = $("#github-connection-detail");
    const oauthBtn = $("#github-oauth-btn");
    const disconnectBtn = $("#github-disconnect-btn");
    const callbackHint = $("#github-callback-hint");
    const callbackUrlEl = $("#github-callback-url");
    const tokenDetails = $("#github-token-details");
    const workspace = $("#github-workspace");

    if (callbackUrlEl) {
      callbackUrlEl.textContent = `${window.location.origin}/auth/callback`;
    }

    if (githubState.connected && githubState.user) {
      title.textContent = `Pripojený ako @${githubState.user.login}`;
      detail.textContent = githubState.mode === "oauth"
        ? "Pripojené cez GitHub OAuth reláciu."
        : "Pripojené cez zabezpečenú serverovú reláciu tokenom.";
      oauthBtn.hidden = true;
      disconnectBtn.hidden = false;
      if (callbackHint) callbackHint.hidden = true;
      tokenDetails.hidden = true;
      workspace.hidden = false;
      if (!githubState.repos.length) await loadGitHubRepositories();
    } else {
      title.textContent = "GitHub nie je pripojený";
      detail.textContent = githubState.oauthConfigured
        ? "Pripoj svoj účet cez GitHub OAuth alebo token."
        : "Pre OAuth nastav GITHUB_CLIENT_ID a GITHUB_CLIENT_SECRET v Secrets, alebo sa pripoj hneď cez osobný token nižšie.";
      oauthBtn.hidden = false;
      disconnectBtn.hidden = true;
      if (callbackHint) callbackHint.hidden = false;
      tokenDetails.hidden = false;
      workspace.hidden = true;
    }
  } catch (error) {
    if (!silent) showToast("Kontrola GitHubu zlyhala: " + (error?.message || String(error)));
  }
}

async function loadGitHubRepositories() {
  const repos = await listGitHubRepos();
  githubState.repos = repos;
  const select = $("#github-repo-select");
  if (!select) return;
  select.innerHTML = repos.map((repo) => (
    `<option value="${escapeHTML(repo.fullName)}">${escapeHTML(repo.fullName)}${repo.private ? " (súkromný)" : ""}</option>`
  )).join("") || '<option value="">Žiadne repozitáre</option>';
  if (repos.length) {
    let preferred = repos[0].fullName;
    try {
      const saved = localStorage.getItem("ares-active-github-repo");
      if (saved && repos.some((r) => r.fullName === saved)) preferred = saved;
    } catch {}
    select.value = preferred;
    await selectGitHubRepo(preferred);
  }
}

async function selectGitHubRepo(fullName) {
  const repo = githubState.repos.find((item) => item.fullName === fullName);
  if (!repo) return;
  try { localStorage.setItem("ares-active-github-repo", repo.fullName); } catch {}
  githubState.activeRepo = { owner: repo.owner, name: repo.name, branch: repo.defaultBranch || "main" };
  const branches = await listGitHubBranches(repo.owner, repo.name).catch(() => [{ name: repo.defaultBranch || "main" }]);
  githubState.branches = branches;
  const branchSelect = $("#github-branch-select");
  if (branchSelect) {
    branchSelect.innerHTML = branches.map((b) => `<option value="${escapeHTML(b.name)}">${escapeHTML(b.name)}</option>`).join("");
    branchSelect.value = githubState.activeRepo.branch;
  }
  await Promise.all([loadGitHubFileTree(), refreshGitHubActivity()]);
}

async function loadGitHubFileTree() {
  if (!githubState.activeRepo) return;
  const { owner, name, branch } = githubState.activeRepo;
  const tree = await listGitHubTree(owner, name, branch);
  githubState.files = tree.files || [];
  renderGitHubFileTree();
}

function renderGitHubFileTree() {
  const query = ($("#github-file-search")?.value || "").trim().toLowerCase();
  const filtered = githubState.files.filter((file) => !query || file.path.toLowerCase().includes(query));
  const countEl = $("#github-tree-count");
  if (countEl) countEl.textContent = `${filtered.length} súborov`;
  const host = $("#github-file-tree");
  if (!host) return;
  host.innerHTML = filtered.slice(0, 120).map((file) => {
    const active = githubState.currentFile?.path === file.path;
    return `<button class="github-tree-item ${active ? "active" : ""}" type="button" data-action="open-github-file" data-path="${escapeHTML(file.path)}"><span>${escapeHTML(file.path)}</span><span class="muted-meta tabular-nums">${Math.max(1, Math.round((file.size || 0) / 1024))} KB</span></button>`;
  }).join("") || '<div class="empty-state">Žiadne zodpovedajúce súbory.</div>';
}

async function openGitHubFileInEditor(path) {
  if (!githubState.activeRepo) return;
  const { owner, name, branch } = githubState.activeRepo;
  const file = await readGitHubFile(owner, name, path, branch);
  githubState.currentFile = { ...file, originalContent: file.content };
  $("#github-editor-title").textContent = file.path;
  $("#github-editor-meta").textContent = `${owner}/${name} · vetva ${branch}`;
  const textarea = $("#github-file-textarea");
  textarea.disabled = false;
  textarea.value = file.content;
  $("#github-reset-editor").hidden = false;
  $("#github-ask-ares-btn").hidden = false;
  $("#github-run-sandbox-btn").hidden = !/\.(html?|js|mjs)$/i.test(file.path);
  $("#github-commit-form").hidden = false;
  updateGitHubDiffPreview();
  renderGitHubFileTree();
  setGitHubMobileTab("editor");
}

function updateGitHubDiffPreview() {
  const preview = $("#github-diff-preview");
  const textarea = $("#github-file-textarea");
  if (!preview || !textarea || !githubState.currentFile) return;
  const current = textarea.value;
  if (current === githubState.currentFile.originalContent) {
    preview.hidden = true;
    preview.innerHTML = "";
    return;
  }
  preview.hidden = false;
  preview.innerHTML = renderDiffTableHTML(githubState.currentFile.originalContent, current);
}

async function refreshGitHubActivity() {
  if (!githubState.connected || !githubState.activeRepo) return;
  const { owner, name, branch } = githubState.activeRepo;
  const runsHost = $("#github-runs-list");
  const commitsHost = $("#github-commits-list");
  if (!runsHost || !commitsHost) return;
  runsHost.innerHTML = '<div class="muted-meta">Načítavam stav Actions…</div>';
  commitsHost.innerHTML = '<div class="muted-meta">Načítavam históriu commitov…</div>';
  try {
    const data = await fetchGitHubActivity(owner, name, branch);
    runsHost.innerHTML = (data.runs || []).map((run) => {
      const ok = run.conclusion === "success";
      const fail = ["failure", "cancelled", "timed_out"].includes(run.conclusion || "");
      const badgeClass = ok ? "ok" : fail ? "fail" : "run";
      const label = ok ? "✓ Úspech" : fail ? "✕ Zlyhanie" : "◌ Prebieha";
      return `<div class="revision-row">
        <div><strong>${escapeHTML(run.name)}</strong><div class="muted-meta">${escapeHTML(run.branch)} · ${formatDate(run.createdAt)}</div></div>
        <span class="ci-badge ${badgeClass}">${label}</span>
      </div>`;
    }).join("") || '<div class="empty-state">Žiadne nedávne GitHub Actions behy.</div>';

    commitsHost.innerHTML = (data.commits || []).map((commit) => (
      `<div class="revision-row">
        <div><strong>${escapeHTML(commit.message)}</strong><div class="muted-meta tabular-nums">${escapeHTML(commit.sha)} · ${escapeHTML(commit.author)}</div></div>
        ${commit.htmlUrl ? `<a href="${escapeHTML(commit.htmlUrl)}" target="_blank" rel="noopener noreferrer">Otvoriť</a>` : ""}
      </div>`
    )).join("") || '<div class="empty-state">Žiadne nedávne commity.</div>';
  } catch (error) {
    runsHost.innerHTML = `<div class="muted-meta">${escapeHTML(error?.message || "Nepodarilo sa načítať CI.")}</div>`;
    commitsHost.innerHTML = "";
  }
}

// Game Sandbox
function ensureSandboxReady() {
  if (sandboxInitialized) return;
  sandboxInitialized = true;
  const select = $("#sandbox-template-select");
  if (select) select.value = STARTER_GAME_TEMPLATES[0].id;
  loadCodeIntoSandbox(STARTER_GAME_TEMPLATES[0].code, STARTER_GAME_TEMPLATES[0].title, false);
}

function appendSandboxLog(level, message) {
  const host = $("#sandbox-console-logs");
  if (!host) return;
  const placeholder = host.querySelector(".muted-meta");
  if (placeholder) placeholder.remove();
  const row = document.createElement("div");
  row.className = `sandbox-log-row ${level === "error" ? "error" : ""}`;
  row.textContent = (level === "error" ? "CHYBA: " : "> ") + message;
  host.append(row);
  host.scrollTop = host.scrollHeight;
  if (level === "error") {
    sandboxLastError = message;
    const fixBtn = $("#sandbox-fix-error-btn");
    if (fixBtn) fixBtn.hidden = false;
    const learnBtn = $("#sandbox-learn-error-btn");
    if (learnBtn) learnBtn.hidden = false;
    const status = $("#sandbox-console-status");
    if (status) status.textContent = "Zachytená chyba skriptu";
  }
}

function runSandboxCode() {
  const textarea = $("#sandbox-code-input");
  const frame = $("#sandbox-frame");
  if (!textarea || !frame) return;
  sandboxLastError = "";
  const fixBtn = $("#sandbox-fix-error-btn");
  if (fixBtn) fixBtn.hidden = true;
  const learnBtn = $("#sandbox-learn-error-btn");
  if (learnBtn) learnBtn.hidden = true;
  const host = $("#sandbox-console-logs");
  if (host) host.innerHTML = '<div class="muted-meta">Hra beží v izolovanom sandboxe…</div>';
  const status = $("#sandbox-console-status");
  if (status) status.textContent = "Beží";
  frame.srcdoc = buildSandboxSrcdoc(textarea.value);
}

function loadCodeIntoSandbox(code, label = "Vlastný kód", autoRun = true) {
  sandboxInitialized = true;
  sandboxCustomCode = String(code || "");
  const select = $("#sandbox-template-select");
  const textarea = $("#sandbox-code-input");
  if (textarea) textarea.value = sandboxCustomCode;
  if (select) {
    const matched = STARTER_GAME_TEMPLATES.find((item) => item.code === sandboxCustomCode);
    select.value = matched ? matched.id : "custom";
  }
  const status = $("#sandbox-console-status");
  if (status) status.textContent = `Načítané: ${label}`;
  if (autoRun) runSandboxCode();
}

// Storage & Settings
async function getStoragePersistenceStatus() {
  if (!storagePersistencePromise) storagePersistencePromise = requestPersistentStorage();
  return storagePersistencePromise;
}

async function renderSettings() {
  $("#offline-state").textContent = "serviceWorker" in navigator ? "API dostupné" : "Nepodporované v tomto prehliadači";
  $("#install-state").textContent = window.matchMedia("(display-mode: standalone)").matches ? "ARES je spustený ako aplikácia" : "Možnosť pridať na domovskú obrazovku";
  try {
    const [counts, persistence] = await Promise.all([getWorkspaceCounts(), getStoragePersistenceStatus()]);
    $("#storage-state").textContent = `${counts.projects} projektov · ${counts.notes} poznámok · ${counts.memories} spomienok · ${counts.gemmaRules || 0} pravidiel Gemmy · ${counts.experiences || 0} skúseností · ${counts.knowledge || 0} web znalostí`;
    const persistenceState = $("#storage-persistence-state");
    if (persistenceState) {
      persistenceState.textContent = persistence.persisted
        ? "Úložisko chránené pred automatickým vymazaním"
        : "Prehliadač môže lokálne dáta pri nedostatku miesta odstrániť";
    }
  } catch (error) {
    $("#storage-state").textContent = error.message;
  }
}

function openEditor(type, record = null) {
  editorType = type;
  editingRecordId = record?.id || null;
  editingCreatedAt = record?.createdAt || null;
  const isProject = type === "projects";
  const isMemory = type === "memories";
  const isRule = type === "gemma-rules";
  const label = record
    ? (isRule ? "Upraviť pravidlo Gemmy" : "Upraviť záznam")
    : isProject ? "Nový herný projekt" : isMemory ? "Dlhodobá pamäť" : isRule ? "Príručka Gemmy" : "Nová poznámka";
  $("#dialog-eyebrow").textContent = label;
  $("#dialog-title").textContent = record
    ? (isRule ? "Upraviť pravidlo Gemmy" : "Upraviť spomienku")
    : isProject ? "Vytvoriť projekt" : isMemory ? "Uložiť spomienku" : isRule ? "Pridať pravidlo pre Gemmu" : "Zapísať nápad";
  $("#description-label").textContent = isProject
    ? "Krátky popis hry"
    : isMemory
      ? "Čo si má ARES pamätať"
      : isRule
        ? "Presné pravidlo alebo ponaučenie z chyby"
        : "Obsah poznámky";
  $("#entry-title").value = record?.title || "";
  $("#entry-description").value = record?.rule || record?.description || "";
  $("#entry-title").placeholder = isMemory
    ? "Napr. Preferovaný štýl práce"
    : isRule
      ? "Napr. Dotykové ovládanie na mobile"
      : "Názov projektu alebo poznámky";
  $("#entry-description").placeholder = isProject
    ? "Žáner, svet alebo hlavná myšlienka…"
    : isMemory
      ? "Napíš presnú informáciu, ktorú má ARES používať aj v ďalších rozhovoroch…"
      : isRule
        ? "Napr. Pri každej HTML5 hre použi touch-action: none a pointer events…"
        : "Zapíš svoj nápad…";
  $("#editor-dialog").showModal();
  $("#entry-title").focus();
}

async function saveEditor(event) {
  event.preventDefault();
  const title = $("#entry-title").value.trim();
  if (!title) return;
  const desc = $("#entry-description").value.trim();
  const now = Date.now();
  try {
    if (editorType === "gemma-rules") {
      const ruleRecord = buildGemmaRule({
        title,
        rule: desc,
        source: "user-created",
        status: "active",
        id: editingRecordId || crypto.randomUUID(),
        now: editingCreatedAt || now
      });
      if (editingCreatedAt) ruleRecord.updatedAt = now;
      await saveRecord("gemma-rules", ruleRecord);
    } else {
      await saveRecord(editorType, {
        id: editingRecordId || crypto.randomUUID(),
        title,
        description: desc,
        createdAt: editingCreatedAt || now,
        updatedAt: now,
        ...(editorType === "memories" ? { source: "user-managed" } : {})
      });
    }
    $("#editor-dialog").close();
    editingRecordId = null;
    editingCreatedAt = null;
    showToast(
      editorType === "projects"
        ? "Projekt bol uložený v zariadení."
        : editorType === "memories"
          ? "Spomienka bola uložená lokálne."
          : editorType === "gemma-rules"
            ? "Pravidlo pre Gemmu bolo uložené a aktivované."
            : "Poznámka bola uložená v zariadení."
    );
    await Promise.all([renderProjects(), renderNotes(), renderMemories(), renderSettings()]);
  } catch (error) {
    showToast(`Ukladanie zlyhalo: ${error.message}`);
  }
}

async function runDiagnostics() {
  const button = $("#run-diagnostics");
  button.disabled = true;
  button.textContent = "Testujem…";
  $("#capability-list").innerHTML = '<div class="empty-state">Prebieha kontrola rozhraní zariadenia…</div>';
  try {
    const report = await inspectDeviceCapabilities();
    $("#capability-list").innerHTML = report.results.map((item) => (
      `<div class="capability-row"><div><strong>${escapeHTML(item.label)}</strong><small>${escapeHTML(item.detail)}</small></div><div class="capability-value ${item.available ? "good" : ""}">${item.available ? "DOSTUPNÉ" : "NEDOSTUPNÉ"}<small>${escapeHTML(item.note)}</small></div></div>`
    )).join("");
    const bytes = report.device.storageUsage;
    const quota = report.device.storageQuota;
    const storageText = bytes != null && quota != null ? `${(bytes / 1048576).toFixed(1)} MB / ${(quota / 1048576).toFixed(0)} MB` : "Údaj nie je dostupný";
    $("#capability-list").insertAdjacentHTML("beforeend", `<div class="callout"><strong>Informácie o zariadení</strong><p>Platforma: ${escapeHTML(report.device.platform)} · RAM hint: ${escapeHTML(report.device.memoryHint)} · Logické jadrá: ${escapeHTML(report.device.coresHint)} · Úložisko: ${storageText} · Trvalé úložisko: ${report.device.persistent === null ? "neznáme" : report.device.persistent ? "áno" : "nie"}</p></div>`);
  } catch (error) {
    $("#capability-list").innerHTML = `<div class="empty-state">Diagnostika zlyhala: ${escapeHTML(error.message)}</div>`;
  } finally {
    button.disabled = false;
    button.textContent = "Spustiť test zariadenia";
  }
}

function renderAIPerformance() {
  const summary = $("#ai-performance-summary");
  const detail = $("#ai-performance-detail");
  if (!summary || !detail) return;
  if (!isGemmaModelKey(getSelectedModelKey())) {
    summary.textContent = "Aktívny je záložný model Qwen";
    detail.textContent = "Metriky Gemma sa zobrazia po prepnutí na hlavného asistenta.";
    return;
  }
  const stats = getLastGenerationStats();
  if (!stats) return;
  const firstToken = stats.firstTokenMs === null ? "nezistený" : (stats.firstTokenMs / 1000).toFixed(2) + " s";
  const total = (stats.totalMs / 1000).toFixed(2) + " s";
  summary.textContent = "Prvý token: " + firstToken + " · Celá odpoveď: " + total;
  const finishLabel = stats.finishReason === "max_tokens"
    ? "Dosiahnutý limit výstupu; pre dlhšiu odpoveď zmeň profil na Hlboký."
    : stats.finishReason === "stop" ? "Generovanie ukončené modelom." : "Lokálne streamovanie odpovede.";
  const toolLabel = (stats.toolCalls || []).length
    ? "Nástroje: " + stats.toolCalls.map((item) => item.name + (item.success ? " ✓" : " ✕") +
      (typeof item.resultCount === "number" ? " · " + item.resultCount + " výsledkov" : "")).join(", ")
    : "Nástroje: bez volania";
  const runtimeMode = stats.workerMode ? "WebGPU Worker" : "Main Thread";
  detail.textContent = `${stats.model || "Gemma 4"} · ${runtimeMode} · LiteRT-LM ${GEMMA_RUNTIME_INFO.version} · ${finishLabel} · ${toolLabel}`;
}

function appendGenerationEvidence(responseNode, stats) {
  const calls = Array.isArray(stats?.toolCalls) ? stats.toolCalls : [];
  if (!calls.length || !responseNode?.parentElement) return;

  const details = document.createElement("details");
  details.className = "agent-steps-disclosure";
  const summary = document.createElement("summary");
  const okCount = calls.filter((c) => c.success !== false).length;
  summary.textContent = `Použité nástroje ARES · ${okCount}/${calls.length} krokov`;

  const list = document.createElement("div");
  list.className = "agent-steps-list";

  for (const call of calls) {
    const row = document.createElement("div");
    row.className = "agent-step-row";
    const left = document.createElement("span");
    const statusIcon = call.success === false ? "✕" : "✓";
    let label = `${statusIcon} ${call.name}`;
    if (call.path) label += ` · ${call.path}`;
    else if (typeof call.resultCount === "number") label += ` · ${call.resultCount} výsledkov`;
    else if (call.counts) label += ` · ${call.counts.projects} proj. / ${call.counts.memories} pam.`;
    if (call.success === false && call.errorMessage) label += ` · ${call.errorMessage}`;
    left.textContent = label;
    const right = document.createElement("span");
    right.className = "tabular-nums";
    right.textContent = `${call.durationMs || 0} ms`;
    row.append(left, right);
    list.append(row);
  }

  const codeProposals = calls.filter((c) => ["propose_ares_code_patch", "github_propose_file_edit", "github_create_file_proposal"].includes(c.name) && c.success !== false);
  if (codeProposals.length) {
    const jump = document.createElement("button");
    jump.type = "button";
    jump.className = "secondary-button compact-btn";
    jump.textContent = "Skontrolovať v Kód ARES";
    jump.addEventListener("click", () => {
      setCodeMobileTab("list");
      navigate("code");
    });
    list.append(jump);
  }

  if (calls.some((c) => c.name === "preview_in_game_sandbox" && c.success !== false)) {
    const jumpSandbox = document.createElement("button");
    jumpSandbox.type = "button";
    jumpSandbox.className = "chat-sandbox-button";
    jumpSandbox.textContent = "▶ Otvoriť hru v Sandboxe";
    jumpSandbox.addEventListener("click", () => navigate("sandbox"));
    list.append(jumpSandbox);
  }

  if (calls.some((c) => c.name === "propose_gemma_behavior_rule" && c.success !== false)) {
    const jumpRule = document.createElement("button");
    jumpRule.type = "button";
    jumpRule.className = "secondary-button compact-btn";
    jumpRule.textContent = "Skontrolovať pravidlo";
    jumpRule.addEventListener("click", () => navigate("memories"));
    list.append(jumpRule);
  }

  details.append(summary, list);
  responseNode.parentElement.append(details);
}

function appendChatActionBar(responseNode, question, answer) {
  if (!responseNode?.parentElement || !question || !answer) return;
  const bar = document.createElement("div");
  bar.className = "chat-message-actions";

  const snippet = extractRunnableSnippet(answer);
  if (snippet) {
    const runBtn = document.createElement("button");
    runBtn.type = "button";
    runBtn.className = "chat-sandbox-button";
    runBtn.textContent = "▶ Spustiť v náhľade hry";
    runBtn.addEventListener("click", () => {
      loadCodeIntoSandbox(snippet, "Ukážka z chatu", true);
      navigate("sandbox");
    });
    bar.append(runBtn);
  }

  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    const speakBtn = document.createElement("button");
    speakBtn.type = "button";
    speakBtn.className = "learning-save-button";
    speakBtn.textContent = "🔊 Prečítať";
    speakBtn.addEventListener("click", () => {
      if (window.speechSynthesis.speaking && activeSpeechUtterance) {
        window.speechSynthesis.cancel();
        activeSpeechUtterance = null;
        speakBtn.textContent = "🔊 Prečítať";
        return;
      }
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(String(answer).slice(0, 1500));
      utter.lang = "sk-SK";
      utter.rate = 1.05;
      activeSpeechUtterance = utter;
      speakBtn.textContent = "⏹ Stíšiť";
      utter.onend = utter.onerror = () => {
        activeSpeechUtterance = null;
        speakBtn.textContent = "🔊 Prečítať";
      };
      window.speechSynthesis.speak(utter);
    });
    bar.append(speakBtn);
  }

  const saveBtn = document.createElement("button");
  saveBtn.type = "button";
  saveBtn.className = "learning-save-button";
  saveBtn.dataset.action = "save-experience";
  saveBtn.dataset.question = String(question).slice(0, 2000);
  saveBtn.dataset.answer = String(answer).slice(0, 4000);
  saveBtn.textContent = "Uložiť ako overenú skúsenosť";
  bar.append(saveBtn);

  const correctBtn = document.createElement("button");
  correctBtn.type = "button";
  correctBtn.className = "learning-correct-button";
  correctBtn.dataset.action = "correct-experience";
  correctBtn.dataset.question = String(question).slice(0, 2000);
  correctBtn.dataset.originalAnswer = String(answer).slice(0, 4000);
  correctBtn.textContent = "Opraviť odpoveď";
  bar.append(correctBtn);

  responseNode.parentElement.append(bar);
}

function openCorrectionEditor(button) {
  const container = button?.closest(".ai-message");
  if (!container || container.querySelector(".learning-correction-form")) return;
  const form = document.createElement("form");
  form.className = "learning-correction-form";
  const label = document.createElement("label");
  label.textContent = "Ako mala Gemma správne odpovedať?";
  const textarea = document.createElement("textarea");
  textarea.name = "correction";
  textarea.required = true;
  textarea.minLength = 8;
  textarea.maxLength = 4000;
  textarea.rows = 4;
  textarea.placeholder = "Napíš správnu odpoveď alebo opravený postup…";
  const hint = document.createElement("small");
  hint.textContent = "Oprava sa uloží lokálne a bude mať pri vyhľadávaní prednosť pred bežnými príkladmi.";
  const actions = document.createElement("div");
  actions.className = "learning-correction-actions";
  const save = document.createElement("button");
  save.type = "submit";
  save.className = "primary-button compact-btn";
  save.textContent = "Uložiť opravu";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "text-button";
  cancel.textContent = "Zrušiť";
  cancel.addEventListener("click", () => {
    button.disabled = false;
    form.remove();
  });
  actions.append(save, cancel);
  form.append(label, textarea, hint, actions);
  container.append(form);
  button.disabled = true;
  textarea.focus();
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    save.disabled = true;
    try {
      const record = buildVerifiedCorrection(
        button.dataset.question,
        button.dataset.originalAnswer,
        textarea.value,
        crypto.randomUUID()
      );
      await saveRecord("experiences", record);
      button.textContent = "✓ Oprava uložená";
      button.disabled = true;
      form.remove();
      await renderMemories();
      await renderSettings();
      showToast("Oprava schválená. Gemma ju pri podobných otázkach uprednostní.");
    } catch (error) {
      save.disabled = false;
      showToast("Opravu sa nepodarilo uložiť: " + (error?.message || String(error)));
    }
  });
}

function appendAIMessage(role, text, { imagePreviewUrl = "" } = {}) {
  const host = $("#ai-messages");
  const article = document.createElement("article");
  article.className = `ai-message ${role}`;
  const name = document.createElement("strong");
  const modelKey = getSelectedModelKey();
  name.textContent = role === "user"
    ? "TY"
    : modelKey === "gemma-4-e4b-web"
      ? "ARES · GEMMA 4 E4B PRO"
      : modelKey === "gemma-4-e2b-web"
        ? "ARES · GEMMA 4 E2B"
        : "ARES · QWEN";
  article.append(name);
  if (imagePreviewUrl) {
    const img = document.createElement("img");
    img.className = "chat-user-image";
    img.src = imagePreviewUrl;
    img.alt = "Priložený obrázok";
    article.append(img);
  }
  const body = document.createElement("p");
  body.textContent = text;
  article.append(body);
  host.append(article);
  host.scrollTop = host.scrollHeight;
  return body;
}

async function persistAIConversation() {
  try {
    await saveAIConversation(aiHistory.slice(1));
  } catch (error) {
    console.warn("ARES conversation persistence failed:", error);
    showToast("Históriu sa nepodarilo uložiť: " + (error?.message || String(error)));
  }
}

async function restoreAIConversation() {
  const stored = await loadAIConversation();
  const messages = stored.filter((message) => message && ["user", "assistant"].includes(message.role) && typeof message.content === "string").slice(-8);
  aiHistory = [{ role: "system", content: AI_SYSTEM_PROMPT }, ...messages];
  if (messages.length) {
    const host = $("#ai-messages");
    host.replaceChildren();
    let lastUserPrompt = "";
    for (const message of messages) {
      const bodyNode = appendAIMessage(message.role, message.content);
      if (message.role === "user") {
        lastUserPrompt = message.content;
      } else if (message.role === "assistant" && lastUserPrompt) {
        appendChatActionBar(bodyNode, lastUserPrompt, message.content);
      }
    }
  }
}

async function findRelevantWorkspaceContext(prompt, includeWorkspace = false) {
  try {
    const [experiences, knowledge, workspace] = await Promise.all([
      listRecords("experiences"),
      listRecords("knowledge").catch(() => []),
      includeWorkspace
        ? Promise.all([listRecords("projects"), listRecords("notes"), listRecords("memories")])
        : Promise.resolve([[], [], []])
    ]);
    const [projects, notes, memories] = workspace;
    const candidates = activeRankRelevantRecords(
      prompt,
      { projects, notes, memories, experiences, knowledge },
      4,
      activeProjectTag
    );
    if (!candidates.length) return "";
    const entries = candidates.map(({ record, kind }) => {
      const detail = String(record.summary || record.description || "").replace(/\s+/g, " ").slice(0, 440);
      return "- [" + kind + "] " + record.title + (detail ? ": " + detail : "");
    });
    return "Relevantné lokálne záznamy ARES (pamäť obsahuje iba informácie, ktoré používateľ výslovne uložil alebo schválil):\n" + entries.join("\n");
  } catch (error) {
    console.warn("ARES workspace recall failed:", error);
    return "";
  }
}

async function getActiveGemmaRulesContext() {
  try {
    const rules = await listRecords("gemma-rules");
    const active = rules
      .filter((item) => isValidGemmaRule(item) && item.status === "active")
      .slice(0, 8);
    if (!active.length) return "";
    return active.map((item) => `- ${item.title}: ${item.rule || item.description}`).join("\n");
  } catch {
    return "";
  }
}

async function clearConversationFromUI() {
  if (aiBusy || !window.confirm("Naozaj chceš vymazať uloženú históriu tohto rozhovoru?")) return;
  try {
    await clearAIConversation();
    await resetLocalConversation();
    aiHistory = [{ role: "system", content: AI_SYSTEM_PROMPT }];
    const host = $("#ai-messages");
    host.replaceChildren();
    appendAIMessage("assistant", "Som pripravený pomôcť s herným dizajnom, kódom, GitHubom, sandboxom aj učením z internetu.");
    showToast("Lokálna história rozhovoru bola vymazaná.");
  } catch (error) {
    showToast("Históriu sa nepodarilo vymazať: " + (error?.message || String(error)));
  }
}

function refreshAIState() {
  const status = getLocalModelStatus();
  const ready = status.ready;
  const model = LOCAL_MODELS.find((item) => item.key === selectedModelKey) || LOCAL_MODELS[0];
  updateResourceAIState({ ready, loading: aiBusy && !ready, generating: aiBusy && ready });

  const topTrigger = $("#topbar-ai-trigger");
  const topLabel = $("#topbar-ai-label");
  const topDot = $("#topbar-ai-dot");
  if (topTrigger && topLabel && topDot) {
    topTrigger.classList.toggle("is-ready", ready);
    topDot.style.background = ready ? "var(--green)" : "var(--amber)";
    topLabel.textContent = ready ? "AI pripravená" : aiBusy ? "Načítavam…" : aiCacheStatus.cached ? "Model uložený" : "AI čaká";
  }

  $("#ai-state-pill").textContent = ready ? "MODEL PRIPRAVENÝ" : aiCacheStatus.checking ? "KONTROLUJEM ÚLOŽISKO" : aiCacheStatus.cached ? "MODEL ULOŽENÝ" : "MODEL NIE JE NAČÍTANÝ";
  $("#ai-state-pill").classList.toggle("ready", ready || aiCacheStatus.cached === true);
  $("#ai-state-title").textContent = ready ? "Lokálna AI je spustená" : aiCacheStatus.checking ? "Kontrolujem uložený model" : aiCacheStatus.cached ? "Model už máš stiahnutý" : "Pripravený na prvé spustenie";
  $("#ai-state-detail").textContent = ready
    ? "Model " + status.modelId + " beží v tomto zariadení."
    : aiCacheStatus.checking
      ? "ARES overuje, či je vybraný model uložený v tomto zariadení."
      : aiCacheStatus.cached
        ? "Model " + aiCacheStatus.modelId + " je uložený lokálne."
        : aiCacheStatus.error ? "Kontrola úložiska zlyhala: " + aiCacheStatus.error : model.description;
  $("#ai-model-select").value = selectedModelKey;
  $("#ai-model-select").disabled = aiBusy;
  const profileSelect = $("#ai-profile-select");
  if (profileSelect) {
    profileSelect.value = getPerformanceProfileKey();
    profileSelect.disabled = aiBusy;
  }
  const benchmarkBtn = $("#run-ai-benchmark");
  if (benchmarkBtn) benchmarkBtn.disabled = !ready || aiBusy;
  $("#ai-model-title").textContent = model.name;
  $("#ai-model-size").textContent = model.runtime + " · " + model.size + (isGemmaModelKey(selectedModelKey) ? " · LiteRT-LM " + GEMMA_RUNTIME_INFO.version : "");
  $("#ai-model-description").textContent = model.description;
  $("#ai-model-warning").textContent = isGemmaModelKey(selectedModelKey)
    ? "HLAVNÝ MOZOG 2026 · Gemma 4 beží v izolovanom WebGPU Workeri mimo UI vlákna (nulové záseky), podporuje riadené myslenie, obrázky, adaptívne dekódovanie, GitHub, Sandbox aj učenie z webu."
    : "ZÁLOŽNÝ ASISTENT · Qwen2.5 sa načítava cez WebLLM a ukladá do cache prehliadača.";
  $("#load-ai-model").disabled = ready || aiBusy || aiCacheStatus.checking;
  $("#load-ai-model").textContent = ready ? "Model je načítaný" : aiBusy ? "Načítavam…" : aiCacheStatus.checking ? "Overujem model…" : aiCacheStatus.cached ? "Spustiť uložený model" : "Stiahnuť a spustiť AI";
  $("#ai-prompt").disabled = !ready || aiBusy;
  $("#ai-send").disabled = !ready || aiBusy;
  const imgBtn = $("#ai-image-btn");
  if (imgBtn) imgBtn.disabled = !ready || aiBusy || !isGemmaModelKey(selectedModelKey);
  const thinkSelect = $("#chat-thinking-mode");
  if (thinkSelect) thinkSelect.value = chatThinkingMode;
  const toolSelect = $("#chat-tool-mode");
  if (toolSelect) toolSelect.value = chatToolMode;
  const capBadge = $("#chat-cap-badge");
  if (capBadge) {
    const caps = getGemmaCapabilities();
    if (!ready) {
      capBadge.textContent = isGemmaModelKey(selectedModelKey) ? "WebGPU Worker" : "WebLLM";
    } else if (!isGemmaModelKey(selectedModelKey)) {
      capBadge.textContent = "Qwen · Worker";
    } else {
      const tags = [caps.worker ? "Worker" : "Main"];
      if (caps.vision) tags.push("Vision");
      if (caps.int8Kv) tags.push("INT8");
      if (caps.speculative) tags.push("MTP");
      capBadge.textContent = tags.join(" · ");
    }
  }
  const stopButton = $("#ai-stop");
  if (stopButton) {
    stopButton.hidden = !aiCanCancel || !isGemmaModelKey(selectedModelKey);
    stopButton.disabled = !aiCanCancel;
  }
  const clearChatButton = $("#ai-clear-chat");
  if (clearChatButton) clearChatButton.disabled = aiBusy;
  const gate = $("#chat-model-gate");
  if (gate) {
    $("#chat-model-title").textContent = ready ? "ARES je pripravený" : aiBusy ? "ARES načítava model…" : aiCacheStatus.checking ? "Kontrolujem uložený model…" : aiCacheStatus.cached ? "Model je uložený – pripravujem ho" : "Lokálny model ešte nie je spustený";
    $("#chat-model-detail").textContent = ready
      ? "Beží " + model.name + ". Môžeš písať."
      : aiCacheStatus.cached ? "Vybraný model je uložený v zariadení. Spusti ho v časti AI model."
      : aiCacheStatus.error ? "WebGPU nie je pripravené – GitHub, Kód ARES, Sandbox a učenie z webu fungujú aj bez modelu."
      : "Spusti lokálny model v časti AI model (ostatné nástroje štúdia fungujú ihneď).";
    $("#chat-model-dot").style.background = ready ? "var(--green)" : "var(--amber)";
    gate.classList.toggle("is-ready", ready);
  }
}

async function checkAIModelCache() {
  if (getLocalModelStatus().ready || aiCacheCheckPromise) return aiCacheCheckPromise;
  aiCacheStatus = { checking: true, cached: null, error: null, modelId: null };
  refreshAIState();
  aiCacheCheckPromise = (async () => {
    try {
      aiCacheStatus = { ...(await checkLocalModelCache()), checking: false, error: null };
    } catch (error) {
      aiCacheStatus = { checking: false, cached: null, error: error?.message || String(error), modelId: null };
    } finally {
      aiCacheCheckPromise = null;
      refreshAIState();
    }
  })();
  return aiCacheCheckPromise;
}

async function startLocalAI() {
  if (aiBusy || getLocalModelStatus().ready) return;
  aiBusy = true;
  refreshAIState();
  $("#ai-progress-wrap").hidden = false;
  $("#ai-progress-text").textContent = aiCacheStatus.cached
    ? "Načítavam už uložený model do Web Workera…"
    : selectedModelKey === "gemma-4-e4b-web"
      ? "Pripravujem stiahnutie Gemma 4 E4B Pro (2,97 GB)…"
      : selectedModelKey === "gemma-4-e2b-web"
        ? "Pripravujem stiahnutie Gemma 4 E2B (2,01 GB)…"
        : "Kontrolujem WebGPU a lokálnu cache…";
  try {
    await loadLocalModel((progress) => {
      const percent = Number.isFinite(progress.progress) ? Math.max(0, Math.min(100, progress.progress * 100)) : null;
      $("#ai-progress-bar").style.width = percent === null ? "12%" : `${percent}%`;
      $("#ai-progress-text").textContent = progress.text || (percent === null ? "Načítavam runtime…" : `Sťahujem model: ${percent.toFixed(0)} %`);
    });
    $("#ai-progress-bar").style.width = "100%";
    $("#ai-progress-text").textContent = "Model je pripravený. Súbory zostali uložené lokálne.";
    aiCacheStatus = { checking: false, cached: true, error: null, modelId: getLocalModelStatus().modelId };
    showToast("Lokálna AI bola úspešne spustená.");
    navigate("chat");
    $("#ai-prompt").focus();
  } catch (error) {
    const detail = error?.message || String(error);
    $("#ai-progress-text").textContent = `Nepodarilo sa: ${detail}`;
    showToast("AI sa nepodarilo spustiť. Podrobnosti sú v časti AI model.");
  } finally {
    aiCanCancel = false;
    aiBusy = false;
    refreshAIState();
  }
}

async function sendPromptDirectly(text) {
  const promptEl = $("#ai-prompt");
  if (!promptEl) return;
  promptEl.value = String(text || "").slice(0, 2000);
  autoResizeComposer();
  navigate("chat");
  if (!getLocalModelStatus().ready) {
    showToast("Najprv spusti AI model, potom odošli pripravenú správu.");
    return;
  }
  await sendAIMessage(new Event("submit"));
}

function clearPendingImageAttachment() {
  if (pendingImageAttachment?.previewUrl) {
    try { URL.revokeObjectURL(pendingImageAttachment.previewUrl); } catch {}
  }
  pendingImageAttachment = null;
  const bar = $("#chat-attachment-bar");
  if (bar) bar.hidden = true;
  const input = $("#ai-image-input");
  if (input) input.value = "";
}

async function sendAIMessage(event) {
  event.preventDefault();
  const promptEl = $("#ai-prompt");
  const slashMenu = $("#slash-menu");
  if (slashMenu) slashMenu.hidden = true;
  const rawInput = promptEl.value.trim().slice(0, 2000);
  const hasImage = Boolean(pendingImageAttachment?.data);
  if ((!rawInput && !hasImage) || aiBusy || !getLocalModelStatus().ready) return;

  const effectiveInput = rawInput || "Analyzuj priložený obrázok a navrhni, ako ho vylepšiť alebo použiť v hre.";
  const prompt = effectiveInput
    .replace(/^\/github\s+/i, "V pripojenom GitHub repozitári: ")
    .replace(/^\/kod\s+/i, "V kóde ARES: ")
    .replace(/^\/web\s+/i, "Vyhľadaj na internete a nauč sa: ");

  const attachmentSnapshot = hasImage
    ? { data: pendingImageAttachment.data, name: pendingImageAttachment.name, previewUrl: pendingImageAttachment.previewUrl }
    : null;
  if (attachmentSnapshot) {
    pendingImageAttachment = null;
    const bar = $("#chat-attachment-bar");
    if (bar) bar.hidden = true;
    const imgInput = $("#ai-image-input");
    if (imgInput) imgInput.value = "";
  }

  promptEl.value = "";
  autoResizeComposer();
  aiHistory.push({ role: "user", content: prompt });
  appendAIMessage("user", prompt, { imagePreviewUrl: attachmentSnapshot?.previewUrl || "" });
  const responseNode = appendAIMessage("assistant", "Gemma spracúva požiadavku…");

  const thoughtBox = document.createElement("details");
  thoughtBox.className = "gemma-thought-box";
  thoughtBox.hidden = true;
  const thoughtSummary = document.createElement("summary");
  thoughtSummary.textContent = "🧠 Ako Gemma uvažovala";
  const thoughtPre = document.createElement("pre");
  thoughtBox.append(thoughtSummary, thoughtPre);
  responseNode.parentElement.insertBefore(thoughtBox, responseNode);

  aiBusy = true;
  refreshAIState();
  try {
    await persistAIConversation();
    const explicitMemory = activeExtractExplicitMemory(prompt);
    if (explicitMemory) {
      const now = Date.now();
      const title = explicitMemory.length > 64 ? explicitMemory.slice(0, 61).trimEnd() + "…" : explicitMemory;
      await saveRecord("memories", {
        id: crypto.randomUUID(),
        title,
        description: explicitMemory,
        projectTag: activeProjectTag,
        source: "explicit-user-command",
        createdAt: now,
        updatedAt: now
      });
      const confirmation = "Zapamätal som si to a uložil informáciu lokálne: " + explicitMemory;
      responseNode.textContent = confirmation;
      aiHistory.push({ role: "assistant", content: confirmation });
      await persistAIConversation();
      await renderMemories();
      showToast("Nová spomienka uložená v zariadení.");
      return;
    }
    const task = activeClassifyAgentTask(prompt);
    const [workspaceContext, gemmaRulesContext] = await Promise.all([
      findRelevantWorkspaceContext(prompt, task.requiresWorkspaceContext),
      getActiveGemmaRulesContext()
    ]);
    const generationHistory = [...aiHistory];
    const lastIndex = generationHistory.length - 1;
    generationHistory[lastIndex] = {
      role: "user",
      content: activeBuildAgentTurnPrompt({ prompt, task, workspaceContext, gemmaRulesContext })
    };
    const host = $("#ai-messages");
    let latestPartial = "";
    let paintQueued = false;
    const paintResponse = () => {
      paintQueued = false;
      const keepAtBottom = host.scrollHeight - host.scrollTop - host.clientHeight < 90;
      responseNode.textContent = latestPartial;
      if (keepAtBottom) host.scrollTop = host.scrollHeight;
    };
    aiCanCancel = isGemmaModelKey(selectedModelKey);
    refreshAIState();
    const allowedToolNames = selectToolNamesForTask(task, prompt, chatToolMode);
    const answer = await generateLocalReply(
      generationHistory,
      (partial) => {
        latestPartial = partial;
        if (!paintQueued) {
          paintQueued = true;
          requestAnimationFrame(paintResponse);
        }
      },
      (status) => {
        if (!latestPartial && status) responseNode.textContent = status;
      },
      {
        allowedToolNames,
        thinkingMode: chatThinkingMode,
        imageAttachment: attachmentSnapshot,
        onThought: (thoughtText) => {
          if (!thoughtText) return;
          thoughtBox.hidden = false;
          thoughtPre.textContent = thoughtText;
        }
      }
    );
    if (paintQueued) paintResponse();
    else if (answer) responseNode.textContent = answer;
    renderAIPerformance();
    appendGenerationEvidence(responseNode, getLastGenerationStats());
    if (answer) {
      appendChatActionBar(responseNode, prompt, answer);
    }
    aiHistory.push({ role: "assistant", content: answer });
    if (aiHistory.length > 9) aiHistory.splice(1, aiHistory.length - 9);
    if (!answer) responseNode.textContent = "Model dokončil požiadavku, ale neposlal text. Skús krátku otázku.";
    await persistAIConversation();
  } catch (error) {
    responseNode.textContent = error?.name === "AbortError" ? "Generovanie bolo zastavené." : `Generovanie zlyhalo: ${error?.message || String(error)}`;
    aiHistory.pop();
    await persistAIConversation();
  } finally {
    aiBusy = false;
    refreshAIState();
    $("#ai-prompt").focus();
  }
}

function updateNetworkState() {
  const online = navigator.onLine;
  const networkLabel = $("#network-label");
  const networkDot = $("#network-dot");
  const syncState = $("#sync-state");
  if (networkLabel) networkLabel.textContent = online ? "Online" : "Offline";
  if (networkDot) networkDot.style.background = online ? "var(--green)" : "var(--amber)";
  if (syncState) syncState.textContent = online ? "Lokálne dáta · internet dostupný" : "Pracuješ bez internetu";
}

function autoResizeComposer() {
  const el = $("#ai-prompt");
  if (!el) return;
  el.style.height = "auto";
  el.style.height = Math.min(128, Math.max(44, el.scrollHeight)) + "px";
}

// Bind direct click handlers to every [data-view] button
document.querySelectorAll("[data-view]").forEach((button) => {
  button.addEventListener("click", (event) => {
    event.preventDefault();
    try {
      navigate(button.dataset.view);
    } catch (error) {
      console.error("ARES navigation failed:", error);
      showToast(`Nepodarilo sa otvoriť časť aplikácie: ${error?.message || String(error)}`);
    }
  });
});

$("#mobile-more-btn")?.addEventListener("click", () => {
  setMobileSheetOpen(Boolean($("#mobile-sheet")?.hidden));
});
$("#mobile-sheet-close")?.addEventListener("click", () => setMobileSheetOpen(false));
$("#mobile-sheet-backdrop")?.addEventListener("click", () => setMobileSheetOpen(false));
$("#sidebar-backdrop")?.addEventListener("click", () => setSidebarOpen(false));
$("#menu-toggle")?.addEventListener("click", () => {
  setSidebarOpen(!$("#sidebar")?.classList.contains("open"));
});

$("#active-project-select")?.addEventListener("change", (event) => {
  activeProjectTag = event.target.value;
  try {
    if (activeProjectTag) localStorage.setItem("ares-active-project", activeProjectTag);
    else localStorage.removeItem("ares-active-project");
  } catch {}
  const kSelect = $("#knowledge-project-tag");
  if (kSelect) kSelect.value = activeProjectTag;
  const label = $("#chat-context-label");
  if (label) {
    label.textContent = activeProjectTag
      ? `Projekt: ${activeProjectTag} · Pamäť aktívna`
      : "Projekt: Všetky · Pamäť aktívna";
  }
  showToast(activeProjectTag ? `Aktívny kontext projektu: ${activeProjectTag}` : "Kontext nastavený na všetky projekty.");
});

document.querySelectorAll("[data-code-tab]").forEach((btn) => {
  btn.addEventListener("click", () => setCodeMobileTab(btn.dataset.codeTab));
});
document.querySelectorAll("[data-github-tab]").forEach((btn) => {
  btn.addEventListener("click", () => setGitHubMobileTab(btn.dataset.githubTab));
});

$("#live-activity-inspect")?.addEventListener("click", () => {
  if (liveActivity?.stage?.startsWith("web") || liveActivity?.stage === "gemma-rule") {
    navigate("memories");
  } else if (liveActivity?.stage?.startsWith("github")) {
    setGitHubMobileTab("editor");
    navigate("github");
  } else {
    if (liveActivity?.target && EDITABLE_ARES_FILES.some((f) => f.path === liveActivity.target)) {
      inspectedCodePath = liveActivity.target;
    }
    setCodeMobileTab("inspector");
    navigate("code");
  }
});

// Chat 2026 Mode Selectors & Multimodal Image Attachment
$("#chat-thinking-mode")?.addEventListener("change", (event) => {
  chatThinkingMode = event.target.value;
  try { localStorage.setItem("ares-thinking-mode", chatThinkingMode); } catch {}
});
$("#chat-tool-mode")?.addEventListener("change", (event) => {
  chatToolMode = event.target.value;
  try { localStorage.setItem("ares-tool-mode", chatToolMode); } catch {}
});
$("#ai-image-btn")?.addEventListener("click", () => {
  if (!getGemmaCapabilities().vision) {
    showToast("Aktuálne spustený engine nemá zapnutý Vision modul.");
    return;
  }
  $("#ai-image-input")?.click();
});
$("#chat-attachment-clear")?.addEventListener("click", clearPendingImageAttachment);
$("#ai-image-input")?.addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const bitmap = await createImageBitmap(file);
    const maxDim = 768;
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.86));
    const buffer = await blob.arrayBuffer();
    clearPendingImageAttachment();
    const previewUrl = URL.createObjectURL(blob);
    pendingImageAttachment = {
      name: file.name,
      data: new Uint8Array(buffer),
      previewUrl
    };
    const thumb = $("#chat-attachment-thumb");
    if (thumb) thumb.src = previewUrl;
    const nameEl = $("#chat-attachment-name");
    if (nameEl) nameEl.textContent = `${file.name} (${width}×${height})`;
    const bar = $("#chat-attachment-bar");
    if (bar) bar.hidden = false;
  } catch (error) {
    showToast("Obrázok sa nepodarilo spracovať: " + (error?.message || String(error)));
  }
});

// Quick action chips & Slash menu
document.querySelectorAll(".quick-chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    sendPromptDirectly(chip.dataset.prompt || "");
  });
});

$("#ai-prompt")?.addEventListener("input", () => {
  autoResizeComposer();
  const value = $("#ai-prompt")?.value || "";
  const slashMenu = $("#slash-menu");
  if (slashMenu) slashMenu.hidden = !value.startsWith("/");
});

document.querySelectorAll(".slash-item").forEach((item) => {
  item.addEventListener("click", () => {
    const slashMenu = $("#slash-menu");
    if (slashMenu) slashMenu.hidden = true;
    if (item.dataset.action === "open-sandbox") {
      $("#ai-prompt").value = "";
      autoResizeComposer();
      navigate("sandbox");
      return;
    }
    const promptEl = $("#ai-prompt");
    if (promptEl && item.dataset.slash) {
      promptEl.value = item.dataset.slash;
      autoResizeComposer();
      promptEl.focus();
    }
  });
});

// Voice Dictation
$("#ai-voice-btn")?.addEventListener("click", () => {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  const btn = $("#ai-voice-btn");
  if (!SpeechRec) {
    showToast("Hlasové diktovanie nie je v tomto prehliadači podporované.");
    return;
  }
  if (activeSpeechRecognition) {
    activeSpeechRecognition.stop();
    activeSpeechRecognition = null;
    btn?.classList.remove("is-listening");
    return;
  }
  const recognition = new SpeechRec();
  recognition.lang = "sk-SK";
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;
  activeSpeechRecognition = recognition;
  btn?.classList.add("is-listening");

  recognition.onresult = (event) => {
    const transcript = event.results?.[0]?.[0]?.transcript?.trim();
    const promptEl = $("#ai-prompt");
    if (transcript && promptEl) {
      promptEl.value = promptEl.value ? `${promptEl.value.trimEnd()} ${transcript}` : transcript;
      autoResizeComposer();
      promptEl.focus();
    }
  };
  recognition.onerror = (event) => {
    showToast("Hlasový vstup zlyhal: " + (event.error || "neznáma chyba"));
  };
  recognition.onend = () => {
    activeSpeechRecognition = null;
    btn?.classList.remove("is-listening");
  };
  recognition.start();
});

// Delegated workspace actions
document.addEventListener("click", async (event) => {
  const target = event.target instanceof Element ? event.target : event.target?.parentElement;
  const actionButton = target?.closest("[data-action]");
  if (!actionButton) return;
  const action = actionButton.dataset.action;

  if (action === "new-project") openEditor("projects");
  if (action === "new-note") openEditor("notes");
  if (action === "new-memory") openEditor("memories");
  if (action === "new-gemma-rule") openEditor("gemma-rules");

  if (action === "inspect-code-file") {
    try {
      await inspectCodeModule(actionButton.dataset.path);
      await renderCodeLab();
      setCodeMobileTab("inspector");
    } catch (error) {
      showToast("Nepodarilo sa načítať modul: " + (error?.message || String(error)));
    }
  }
  if (action === "activate-code-file") {
    try { await activateLocalWorkingCopy(actionButton.dataset.path); }
    catch (error) { showToast("Aktivácia zlyhala: " + (error?.message || String(error))); }
  }
  if (action === "rollback-code-revision") {
    try { await rollbackCodeRevision(actionButton.dataset.id); }
    catch (error) { showToast("Vrátenie revízie zlyhalo: " + (error?.message || String(error))); }
  }
  if (action === "push-code-to-github" || action === "push-code-pr-github") {
    actionButton.disabled = true;
    try { await pushCodeFileToGitHub(actionButton.dataset.path, action === "push-code-pr-github"); }
    catch (error) { showToast("Odoslanie na GitHub zlyhalo: " + (error?.message || String(error))); }
    finally { actionButton.disabled = false; }
  }
  if (action === "approve-code-proposal") {
    actionButton.disabled = true;
    try { await approveCodeProposal(actionButton.dataset.id); }
    catch (error) { actionButton.disabled = false; showToast("Úpravu sa nepodarilo schváliť: " + (error?.message || String(error))); }
  }
  if (action === "test-proposal-sandbox") {
    actionButton.disabled = true;
    try { await testProposalInSandbox(actionButton.dataset.id); }
    catch (error) { showToast("Spustenie návrhu zlyhalo: " + (error?.message || String(error))); }
    finally { actionButton.disabled = false; }
  }
  if (action === "reject-code-proposal") {
    try {
      const proposal = (await listRecords("code-proposals")).find((item) => item.id === actionButton.dataset.id);
      if (proposal?.status === "pending") await saveRecord("code-proposals", { ...proposal, status: "rejected", updatedAt: Date.now() });
      await renderCodeLab();
      showToast("Návrh bol zamietnutý.");
    } catch (error) { showToast("Návrh sa nepodarilo zamietnuť: " + (error?.message || String(error))); }
  }
  if (action === "download-code-file") {
    try { await downloadCodeFile(actionButton.dataset.path); }
    catch (error) { showToast("Súbor sa nepodarilo stiahnuť: " + (error?.message || String(error))); }
  }
  if (action === "open-github-file") {
    try { await openGitHubFileInEditor(actionButton.dataset.path); }
    catch (error) { showToast("Načítanie súboru z GitHubu zlyhalo: " + (error?.message || String(error))); }
  }
  if (action === "learn-search-url") {
    actionButton.disabled = true;
    try {
      const page = await fetchReadableWebPage(actionButton.dataset.url);
      renderWebPreview(page);
    } catch (error) {
      showToast("Načítanie článku zlyhalo: " + (error?.message || String(error)));
    } finally {
      actionButton.disabled = false;
    }
  }
  if (action === "delete-knowledge" && window.confirm("Odstrániť túto naučenú znalosť?")) {
    try {
      await deleteRecord("knowledge", actionButton.dataset.id);
      await Promise.all([renderMemories(), renderSettings()]);
      showToast("Znalosť bola odstránená.");
    } catch (error) { showToast("Odstránenie zlyhalo: " + error.message); }
  }
  if (action === "correct-experience") openCorrectionEditor(actionButton);
  if (action === "save-experience") {
    actionButton.disabled = true;
    try {
      const record = buildVerifiedExperience(actionButton.dataset.question, actionButton.dataset.answer, crypto.randomUUID());
      await saveRecord("experiences", record);
      actionButton.disabled = true;
      actionButton.textContent = "✓ Uložené";
      await Promise.all([renderMemories(), renderSettings()]);
      showToast("Skúsenosť schválená a uložená lokálne.");
    } catch (error) {
      actionButton.disabled = false;
      showToast("Skúsenosť sa nepodarilo uložiť: " + (error?.message || String(error)));
    }
  }
  if (action === "delete-experience" && window.confirm("Naozaj chceš odstrániť túto overenú skúsenosť?")) {
    try {
      await deleteRecord("experiences", actionButton.dataset.id);
      await Promise.all([renderMemories(), renderSettings()]);
      showToast("Overená skúsenosť bola odstránená.");
    } catch (error) { showToast("Skúsenosť sa nepodarilo odstrániť: " + (error?.message || String(error))); }
  }
  if (action === "edit-memory") {
    try {
      const items = await listRecords("memories");
      const memory = items.find((item) => item.id === actionButton.dataset.id);
      if (memory) openEditor("memories", memory);
    } catch (error) { showToast("Spomienku sa nepodarilo načítať: " + error.message); }
  }
  if (action === "delete-memory" && window.confirm("Naozaj chceš odstrániť túto uloženú spomienku?")) {
    try {
      await deleteRecord("memories", actionButton.dataset.id);
      await Promise.all([renderMemories(), renderSettings()]);
      showToast("Spomienka bola odstránená.");
    } catch (error) { showToast("Spomienku sa nepodarilo odstrániť: " + error.message); }
  }
  if (action === "approve-gemma-rule" || action === "toggle-gemma-rule") {
    try {
      const rules = await listRecords("gemma-rules");
      const found = rules.find((r) => r.id === actionButton.dataset.id);
      if (found) {
        const nextStatus = action === "approve-gemma-rule"
          ? "active"
          : (found.status === "active" ? "disabled" : "active");
        await saveRecord("gemma-rules", { ...found, status: nextStatus, updatedAt: Date.now() });
        await Promise.all([renderMemories(), renderSettings()]);
        showToast(nextStatus === "active" ? "Pravidlo Gemmy je aktívne." : "Pravidlo Gemmy bolo vypnuté.");
      }
    } catch (error) { showToast("Úprava pravidla zlyhala: " + (error?.message || String(error))); }
  }
  if (action === "delete-gemma-rule" && window.confirm("Odstrániť toto pravidlo z príručky Gemmy?")) {
    try {
      await deleteRecord("gemma-rules", actionButton.dataset.id);
      await Promise.all([renderMemories(), renderSettings()]);
      showToast("Pravidlo Gemmy bolo odstránené.");
    } catch (error) { showToast("Pravidlo sa nepodarilo odstrániť: " + (error?.message || String(error))); }
  }
});

// Web learning forms + Gemma summarization
function renderWebPreview(page) {
  const box = $("#web-preview-box");
  if (!box) return;
  let customSummary = "";
  box.hidden = false;
  box.innerHTML = `
    <div class="section-heading">
      <div><strong>${escapeHTML(page.title)}</strong><div class="muted-meta">${escapeHTML(page.url)}</div></div>
      <div class="sandbox-actions">
        <button class="secondary-button compact-btn" id="summarize-web-knowledge-btn" type="button">Zhrnúť Gemmou</button>
        <button class="primary-button compact-btn" id="save-web-knowledge-btn" type="button">Uložiť znalosť</button>
      </div>
    </div>
    <pre id="web-preview-text">${escapeHTML(page.content.slice(0, 3500))}</pre>
  `;
  $("#summarize-web-knowledge-btn")?.addEventListener("click", async () => {
    const btn = $("#summarize-web-knowledge-btn");
    if (!getLocalModelStatus().ready) {
      showToast("Pre zhrnutie najprv spusti AI model v časti AI model.");
      return;
    }
    btn.disabled = true;
    btn.textContent = "Zhrňujem…";
    try {
      const summary = await generateLocalReply([
        { role: "system", content: "Si technický asistent ARES. Zhrň text po slovensky do 4 stručných odrážok pre vývoj hier." },
        { role: "user", content: `Zhrň najdôležitejšie fakty a postupy z tohto článku (${page.title}):\n\n${page.content.slice(0, 3200)}` }
      ]);
      if (summary) {
        customSummary = summary;
        const pre = $("#web-preview-text");
        if (pre) pre.textContent = `ZHRNUTIE ARES:\n${summary}\n\n---\nPÔVODNÝ TEXT:\n${page.content.slice(0, 2000)}`;
        showToast("Zhrnutie je pripravené na uloženie.");
      }
    } catch (error) {
      showToast("Zhrnutie zlyhalo: " + (error?.message || String(error)));
    } finally {
      btn.disabled = false;
      btn.textContent = "Zhrnúť Gemmou";
    }
  });
  $("#save-web-knowledge-btn")?.addEventListener("click", async () => {
    try {
      const record = buildWebKnowledgeRecord({
        url: page.url,
        title: page.title,
        summary: customSummary || page.summary,
        content: page.content,
        topic: ($("#web-search-input")?.value || "").trim(),
        projectTag: ($("#knowledge-project-tag")?.value || activeProjectTag || "").trim(),
        id: crypto.randomUUID()
      });
      await saveRecord("knowledge", record);
      box.hidden = true;
      await Promise.all([renderMemories(), renderSettings()]);
      showToast("Poznatok uložený do dlhodobej znalostnej bázy ARES.");
    } catch (error) {
      showToast("Uloženie zlyhalo: " + (error?.message || String(error)));
    }
  });
}

$("#web-search-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const query = $("#web-search-input").value.trim();
  if (!query) return;
  const host = $("#web-search-results");
  host.hidden = false;
  host.innerHTML = '<div class="muted-meta">Vyhľadávam verejné zdroje na internete…</div>';
  try {
    const results = await searchWebTopics(query);
    host.innerHTML = results.map((item) => `
      <div class="web-result-row">
        <div>
          <span class="muted-meta">${escapeHTML(item.source)}</span>
          <strong>${escapeHTML(item.title)}</strong>
          <p>${escapeHTML(item.snippet)}</p>
        </div>
        <button class="secondary-button compact-btn" type="button" data-action="learn-search-url" data-url="${escapeHTML(item.url)}">Načítať text</button>
      </div>
    `).join("") || '<div class="muted-meta">Nenašli sa žiadne verejné výsledky. Skús iný výraz alebo zadaj priamu URL.</div>';
  } catch (error) {
    host.innerHTML = `<div class="muted-meta">Vyhľadávanie zlyhalo: ${escapeHTML(error?.message || String(error))}</div>`;
  }
});

$("#web-fetch-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const url = $("#web-url-input").value.trim();
  if (!url) return;
  try {
    const page = await fetchReadableWebPage(url);
    renderWebPreview(page);
    showToast("Obsah zo stránky načítaný. Môžeš ho zhrnúť alebo rovno uložiť.");
  } catch (error) {
    showToast("Načítanie stránky zlyhalo: " + (error?.message || String(error)));
  }
});

// GitHub UI listeners
$("#github-copy-callback")?.addEventListener("click", async () => {
  const callbackUrl = `${window.location.origin}/auth/callback`;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(callbackUrl);
    } else {
      throw new Error("Clipboard unavailable");
    }
    showToast("Callback URL skopírovaná.");
  } catch {
    const el = $("#github-callback-url");
    if (el && window.getSelection) {
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
    showToast("Skopíruj označenú Callback URL: " + callbackUrl);
  }
});

$("#github-oauth-btn")?.addEventListener("click", async () => {
  try {
    await startGitHubOAuthPopup({
      onStateChange: (busy) => {
        const btn = $("#github-oauth-btn");
        if (btn) {
          btn.disabled = busy;
          btn.textContent = busy ? "Čakám na GitHub…" : "Pripojiť cez GitHub OAuth";
        }
      },
      onSuccess: async () => {
        await refreshGitHubView();
        showToast("GitHub bol úspešne pripojený.");
      },
      onError: (msg) => showToast(msg)
    });
  } catch (error) {
    showToast(error?.message || "OAuth pripojenie zlyhalo.");
  }
});

$("#github-token-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = $("#github-token-input");
  const token = input.value.trim();
  if (!token) return;
  try {
    await connectGitHubTokenSession(token);
    input.value = "";
    await refreshGitHubView();
    showToast("GitHub token overený a pripojený do relácie servera.");
  } catch (error) {
    showToast(error?.message || String(error));
  }
});

$("#github-disconnect-btn")?.addEventListener("click", async () => {
  try {
    await disconnectGitHub();
    try { localStorage.removeItem("ares-active-github-repo"); } catch {}
    githubState.connected = false;
    githubState.repos = [];
    githubState.activeRepo = null;
    githubState.currentFile = null;
    await refreshGitHubView();
    showToast("GitHub bol odpojený.");
  } catch (error) {
    showToast(error?.message || String(error));
  }
});

$("#github-repo-select")?.addEventListener("change", (event) => {
  selectGitHubRepo(event.target.value).catch((err) => showToast(err.message));
});

$("#github-branch-select")?.addEventListener("change", (event) => {
  if (!githubState.activeRepo) return;
  githubState.activeRepo.branch = event.target.value;
  Promise.all([loadGitHubFileTree(), refreshGitHubActivity()]).catch((err) => showToast(err.message));
});

$("#github-file-search")?.addEventListener("input", () => {
  clearTimeout(githubSearchTimer);
  githubSearchTimer = setTimeout(renderGitHubFileTree, 150);
});

$("#github-file-textarea")?.addEventListener("input", updateGitHubDiffPreview);

$("#github-reset-editor")?.addEventListener("click", () => {
  if (!githubState.currentFile) return;
  $("#github-file-textarea").value = githubState.currentFile.originalContent;
  updateGitHubDiffPreview();
});

$("#github-ask-ares-btn")?.addEventListener("click", () => {
  if (!githubState.activeRepo || !githubState.currentFile) return;
  const { owner, name, branch } = githubState.activeRepo;
  sendPromptDirectly(`Prečítaj a skontroluj súbor ${githubState.currentFile.path} v GitHub repozitári ${owner}/${name} (vetva ${branch}) a priprav návrh jeho vylepšenia alebo opravy.`);
});

$("#approve-all-proposals-btn")?.addEventListener("click", async () => {
  const btn = $("#approve-all-proposals-btn");
  if (!btn) return;
  btn.disabled = true;
  try {
    await approveAllPendingProposals();
  } catch (error) {
    showToast("Hromadné schválenie zlyhalo: " + (error?.message || String(error)));
  } finally {
    btn.disabled = false;
  }
});

$("#github-toggle-new-repo")?.addEventListener("click", () => {
  const form = $("#github-new-repo-form");
  if (form) form.hidden = !form.hidden;
  if (form && !form.hidden) $("#github-new-repo-name")?.focus();
});

$("#github-cancel-new-repo")?.addEventListener("click", () => {
  const form = $("#github-new-repo-form");
  if (form) form.hidden = true;
});

$("#github-new-repo-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = $("#github-new-repo-name")?.value.trim();
  const description = $("#github-new-repo-desc")?.value.trim() || "";
  const isPrivate = Boolean($("#github-new-repo-private")?.checked);
  if (!name) return;
  const btn = $("#github-create-repo-btn");
  if (btn) btn.disabled = true;
  try {
    const repo = await createGitHubRepo({ name, description, isPrivate });
    $("#github-new-repo-form").reset();
    $("#github-new-repo-form").hidden = true;
    await loadGitHubRepositories();
    const select = $("#github-repo-select");
    if (select && repo?.fullName) {
      select.value = repo.fullName;
      await selectGitHubRepo(repo.fullName);
    }
    showToast(`Repozitár ${repo?.fullName || name} bol vytvorený.`);
  } catch (error) {
    showToast("Vytvorenie repozitára zlyhalo: " + (error?.message || String(error)));
  } finally {
    if (btn) btn.disabled = false;
  }
});

$("#github-run-sandbox-btn")?.addEventListener("click", async () => {
  if (!githubState.currentFile) return;
  let code = $("#github-file-textarea").value;
  if (/\.html?$/i.test(githubState.currentFile.path) && githubState.activeRepo) {
    const { owner, name, branch } = githubState.activeRepo;
    code = await bundleGitHubHtmlGame(code, githubState.currentFile.path, async (relPath) => {
      const file = await readGitHubFile(owner, name, relPath, branch);
      return file.content;
    });
  }
  loadCodeIntoSandbox(code, githubState.currentFile.path, true);
  navigate("sandbox");
});

$("#github-refresh-activity")?.addEventListener("click", () => {
  refreshGitHubActivity();
});

$("#github-commit-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!githubState.activeRepo || !githubState.currentFile) return;
  const message = $("#github-commit-message").value.trim();
  const newBranch = $("#github-new-branch").value.trim();
  const createPR = Boolean($("#github-create-pr")?.checked);
  const content = $("#github-file-textarea").value;
  const btn = $("#github-commit-btn");
  btn.disabled = true;
  try {
    const baseBranch = githubState.activeRepo.branch;
    const result = await commitGitHubFile({
      owner: githubState.activeRepo.owner,
      repo: githubState.activeRepo.name,
      path: githubState.currentFile.path,
      content,
      message,
      sha: githubState.currentFile.sha,
      branch: baseBranch,
      newBranch
    });
    githubState.currentFile.sha = result.sha;
    githubState.currentFile.originalContent = content;
    $("#github-commit-message").value = "";
    $("#github-new-branch").value = "";
    updateGitHubDiffPreview();

    if (createPR && newBranch && newBranch !== baseBranch) {
      const pr = await createGitHubPullRequest({
        owner: githubState.activeRepo.owner,
        repo: githubState.activeRepo.name,
        title: message,
        body: `Úprava súboru \`${githubState.currentFile.path}\` z ARES štúdia.`,
        head: result.branch,
        base: baseBranch
      });
      showToast(`Commit odoslaný a Pull Request #${pr.number} vytvorený.`);
    } else {
      showToast(`Commit odoslaný do vetvy ${result.branch}.`);
    }

    if (newBranch) {
      githubState.activeRepo.branch = result.branch;
      await selectGitHubRepo(`${githubState.activeRepo.owner}/${githubState.activeRepo.name}`);
    } else {
      await refreshGitHubActivity();
    }
  } catch (error) {
    showToast("Commit zlyhal: " + (error?.message || String(error)));
  } finally {
    btn.disabled = false;
  }
});

// Game Sandbox Listeners
$("#sandbox-template-select")?.addEventListener("change", (event) => {
  const val = event.target.value;
  if (val === "custom") {
    loadCodeIntoSandbox(sandboxCustomCode || $("#sandbox-code-input")?.value || "", "Vlastný kód", true);
    return;
  }
  const tpl = STARTER_GAME_TEMPLATES.find((item) => item.id === val);
  if (tpl) loadCodeIntoSandbox(tpl.code, tpl.title, true);
});

$("#sandbox-run-btn")?.addEventListener("click", runSandboxCode);
$("#sandbox-toggle-code-btn")?.addEventListener("click", () => {
  const card = $("#sandbox-code-card");
  if (card) card.hidden = !card.hidden;
});
$("#sandbox-clear-console")?.addEventListener("click", () => {
  const host = $("#sandbox-console-logs");
  if (host) host.innerHTML = '<div class="muted-meta">Konzola vyčistená.</div>';
  const fixBtn = $("#sandbox-fix-error-btn");
  if (fixBtn) fixBtn.hidden = true;
  const learnBtn = $("#sandbox-learn-error-btn");
  if (learnBtn) learnBtn.hidden = true;
});
$("#sandbox-ask-ares")?.addEventListener("click", () => {
  const code = ($("#sandbox-code-input")?.value || "").slice(0, 1400);
  sendPromptDirectly(`Vylepši tento kód hry pre mobilné ovládanie a plynulý beh:\n\n\`\`\`html\n${code}\n\`\`\``);
});
$("#sandbox-fix-error-btn")?.addEventListener("click", () => {
  if (!sandboxLastError) return;
  const code = ($("#sandbox-code-input")?.value || "").slice(0, 1100);
  sendPromptDirectly(`Oprav túto chybu v hernom sandboxe: "${sandboxLastError}". Tu je ukážka kódu:\n\n\`\`\`html\n${code}\n\`\`\``);
});
$("#sandbox-learn-error-btn")?.addEventListener("click", () => {
  if (!sandboxLastError) return;
  openEditor("gemma-rules", {
    title: "Vyhnúť sa chybe zo sandboxu",
    rule: `Pri generovaní alebo úprave herného kódu sa vyhni tejto chybe zachytenej v sandboxe: "${sandboxLastError.slice(0, 320)}".`
  });
});

function triggerTextDownload(filename, content, mime = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

$("#export-gemma-jsonl-btn")?.addEventListener("click", async () => {
  try {
    const [experiences, gemmaRules, knowledge, memories] = await Promise.all([
      listRecords("experiences"),
      listRecords("gemma-rules").catch(() => []),
      listRecords("knowledge").catch(() => []),
      listRecords("memories")
    ]);
    const dataset = exportTrainingDatasetJsonl({ experiences, gemmaRules, knowledge, memories });
    if (!dataset.count) {
      showToast("Najprv schváľ skúsenosti, pravidlá Gemmy, spomienky alebo znalosti z internetu.");
      return;
    }
    triggerTextDownload(`ares-gemma-training-${new Date().toISOString().slice(0, 10)}.jsonl`, dataset.jsonl + "\n", "application/x-ndjson");
    showToast(`Exportovaný tréningový dataset (${dataset.count} záznamov: ${dataset.breakdown.experiences} skús., ${dataset.breakdown.rules} pravidiel, ${dataset.breakdown.knowledge} web).`);
  } catch (error) {
    showToast("Export datasetu zlyhal: " + (error?.message || String(error)));
  }
});

$("#export-gemma-lora-btn")?.addEventListener("click", () => {
  try {
    const script = buildColabLoraScript({ datasetFilename: `ares-gemma-training-${new Date().toISOString().slice(0, 10)}.jsonl` });
    triggerTextDownload("train_ares_gemma_lora.py", script, "text/x-python");
    showToast("Colab LoRA skript pre Gemma 4 E2B bol stiahnutý.");
  } catch (error) {
    showToast("Export skriptu zlyhal: " + (error?.message || String(error)));
  }
});

window.addEventListener("message", (event) => {
  const frame = $("#sandbox-frame");
  if (!frame || event.source !== frame.contentWindow) return;
  if (event.data?.source !== "ares-sandbox") return;
  appendSandboxLog(event.data.level === "error" ? "error" : "log", event.data.message);
});

// Backup Export / Import
$("#export-backup-btn")?.addEventListener("click", async () => {
  try {
    const snapshot = await exportWorkspaceSnapshot();
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `ares-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("Záloha ARES bola stiahnutá.");
  } catch (error) {
    showToast("Export zálohy zlyhal: " + (error?.message || String(error)));
  }
});

$("#import-backup-input")?.addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const snapshot = JSON.parse(text);
    const count = await importWorkspaceSnapshot(snapshot);
    await Promise.all([renderProjects(), renderNotes(), renderMemories(), renderCodeLab(), renderSettings()]);
    showToast(`Obnovených ${count} záznamov zo zálohy.`);
  } catch (error) {
    showToast("Obnova zálohy zlyhala: " + (error?.message || String(error)));
  } finally {
    event.target.value = "";
  }
});

$("#editor-form").addEventListener("submit", saveEditor);
$("#cancel-editor").addEventListener("click", () => $("#editor-dialog").close());
const diagnosticsButton = $("#run-diagnostics");
if (diagnosticsButton) diagnosticsButton.addEventListener("click", runDiagnostics);

$("#ai-model-select").addEventListener("change", async (event) => {
  try {
    selectedModelKey = event.target.value;
    await setSelectedModel(selectedModelKey);
    aiCacheStatus = { checking: false, cached: null, error: null, modelId: null };
    refreshAIState();
    await checkAIModelCache();
  } catch (error) {
    showToast("Zmena modelu zlyhala: " + (error?.message || String(error)));
    event.target.value = getSelectedModelKey();
  }
});

$("#ai-profile-select")?.addEventListener("change", async (event) => {
  try {
    await setPerformanceProfileKey(event.target.value);
    showToast("Výkonnostný profil AI bol aktualizovaný.");
  } catch (error) {
    showToast("Zmena profilu zlyhala: " + (error?.message || String(error)));
  }
});

$("#run-ai-benchmark")?.addEventListener("click", async () => {
  const btn = $("#run-ai-benchmark");
  if (aiBusy || !getLocalModelStatus().ready) return;
  aiBusy = true;
  btn.disabled = true;
  btn.textContent = "Meriam…";
  try {
    const res = await runLocalAIBenchmark();
    $("#ai-performance-summary").textContent = `TTFT: ${(res.ttftMs / 1000).toFixed(2)} s · Rýchlosť: ~${res.estTokensPerSec} tok/s · Spolu: ${(res.totalMs / 1000).toFixed(2)} s`;
    $("#ai-performance-detail").textContent = `Profil ${res.profile} · ${res.chars} znakov · Ukážka: "${res.sample}"`;
    showToast("Benchmark dokončený.");
  } catch (error) {
    showToast("Benchmark zlyhal: " + (error?.message || String(error)));
  } finally {
    aiBusy = false;
    btn.textContent = "Spustiť benchmark";
    refreshAIState();
  }
});

$("#load-ai-model").addEventListener("click", () => {
  startLocalAI().catch((error) => {
    console.error("ARES AI click handler failed:", error);
    const progress = $("#ai-progress-wrap");
    progress.hidden = false;
    $("#ai-progress-text").textContent = `Spustenie zlyhalo: ${error?.message || String(error)}`;
  });
});

$("#ai-chat-form").addEventListener("submit", sendAIMessage);
$("#ai-stop").addEventListener("click", () => {
  if (!aiCanCancel || !cancelLocalGeneration()) return;
  $("#ai-stop").disabled = true;
  showToast("Zastavujem generovanie Gemma…");
});
$("#ai-clear-chat").addEventListener("click", clearConversationFromUI);

$("#project-search").addEventListener("input", () => {
  clearTimeout(projectSearchTimer);
  projectSearchTimer = setTimeout(() => renderProjects(), 180);
});
$("#note-search").addEventListener("input", () => {
  clearTimeout(noteSearchTimer);
  noteSearchTimer = setTimeout(() => renderNotes(), 180);
});

window.addEventListener("online", updateNetworkState);
window.addEventListener("offline", updateNetworkState);

async function registerOfflineSupport() {
  if (!("serviceWorker" in navigator)) return;
  try {
    await navigator.serviceWorker.register("./service-worker.js");
  } catch (error) {
    console.warn("ARES offline worker registration failed:", error);
  }
}

async function start() {
  initResourceMonitor();
  refreshAIState();
  updateNetworkState();
  await registerOfflineSupport();
  try {
    await Promise.all([renderProjects(), renderNotes(), renderSettings()]);
    refreshGitHubView({ silent: true }).catch(() => {});
    selectedModelKey = getSelectedModelKey();
    await restoreAIConversation();
    await checkAIModelCache();
    if (aiCacheStatus.cached && !getLocalModelStatus().ready) {
      startLocalAI().catch((error) => {
        console.error("ARES cached model auto-start failed:", error);
        showToast("Automatické spustenie AI zlyhalo. Skús ho spustiť v časti AI model.");
      });
    }
  } catch (error) {
    showToast(`Lokálne úložisko nie je dostupné: ${error.message}`);
  }
}
start();