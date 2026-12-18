import { listRecords, saveRecord, deleteRecord, getWorkspaceCounts, loadAIConversation, saveAIConversation, clearAIConversation, requestPersistentStorage } from "./storage.js";
import { inspectDeviceCapabilities } from "./device-capabilities.js";
import { loadLocalModel, generateLocalReply, getLocalModelStatus, checkLocalModelCache, LOCAL_MODELS, getSelectedModelKey, setSelectedModel, resetLocalConversation, setGemmaTools, getLastGenerationStats, GEMMA_RUNTIME_INFO, cancelLocalGeneration } from "./local-ai.js";
import { initResourceMonitor, updateResourceAIState } from "./resource-monitor.js";
import { extractExplicitMemory, rankRelevantRecords } from "./memory.js";
import { buildVerifiedExperience, buildVerifiedCorrection } from "./learning.js";
import { createGemmaTools } from "./gemma-tools.js";
import { createGemmaCodeTools } from "./code-tools.js";
import { EDITABLE_ARES_FILES, applyCodePatch } from "./code-workspace.js";
import { classifyAgentTask, buildAgentTurnPrompt } from "./agent-core.js";

const $ = (selector) => document.querySelector(selector);
const views = ["chat", "projects", "notes", "memories", "code", "ai", "settings"];
const viewTitles = { chat: "Chat", projects: "Projekty", notes: "Poznámky", memories: "Pamäť", code: "Kód ARES", ai: "AI model", settings: "Nastavenia" };
let editorType = "projects";
let editingRecordId = null;
let editingCreatedAt = null;
let storagePersistencePromise = null;
let toastTimer;
const AI_SYSTEM_PROMPT = "Si Gemma, hlavný lokálny asistent ARES pre vývoj hier. Vždy odpovedaj po slovensky, prirodzene, jasne a priamo. Najprv odpovedz na skutočnú otázku používateľa; nevymýšľaj si súvislosti ani neodbiehaj. Pri zložitej úlohe navrhni krátky plán a potom postupuj po overiteľných krokoch. Rozlišuj potvrdené fakty, odhady a návrhy. Nikdy netvrď, že si otvorila alebo upravila súbor, spustila test, použila internet alebo vykonala akciu, ak to ARES skutočne neurobil. Máš prístup k lokálnym projektom, poznámkam, výslovne uloženým spomienkam a používateľom schváleným skúsenostiam. Schválené skúsenosti používaj ako príklady, nie ako automaticky platné fakty; vždy posúď ich vhodnosť pre aktuálnu úlohu. Ak otázka závisí od týchto údajov, použi nástroj search_local_workspace; pri otázke na počty záznamov použi get_local_workspace_overview. Pri požiadavke na kontrolu vlastného kódu použi list_ares_source_files a read_ares_source_file. Pred návrhom opravy si prečítaj presný súbor a použi propose_ares_code_patch s malou jednoznačnou zmenou. Návrh je iba čakajúci na schválenie používateľa; nikdy netvrď, že je aplikovaný. Tieto nástroje sú dostupné iba v hlavnom Gemma režime; ak ich aktuálny model nemá, povedz to a nepredstieraj prístup. Neobchádzaj zoznam povolených súborov ani bezpečnostné hranice. Nespúšťaj ani nevymýšľaj výsledky testov. Nikdy nevydávaj chýbajúce údaje za fakty. Ak si záznamy odporujú alebo nestačia, povedz to. Nežiadaj používateľa opakovane o údaje, ktoré už máš v aktuálnom kontexte. Uprednostni užitočnú odpoveď pred zbytočne dlhým vysvetľovaním.";
let aiHistory = [{ role: "system", content: AI_SYSTEM_PROMPT }];
let projectSearchTimer = null;
let noteSearchTimer = null;
let aiBusy = false;
let aiCanCancel = false;
let aiCacheStatus = { checking: false, cached: null, error: null, modelId: null };
let aiCacheCheckPromise = null;
let selectedModelKey = getSelectedModelKey();
async function fetchAresSourceFile(path) {
  const response = await fetch("./" + path, { cache: "no-store" });
  if (!response.ok) throw new Error("Zdrojový súbor sa nepodarilo načítať (HTTP " + response.status + ").");
  return response.text();
}

setGemmaTools([
  ...createGemmaTools({ listRecords, getWorkspaceCounts }),
  ...createGemmaCodeTools({ listRecords, saveRecord, fetchSource: fetchAresSourceFile })
]);

function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
}

function navigate(view) {
  if (!views.includes(view)) return;
  for (const name of views) {
    $(`#view-${name}`).classList.toggle("active", name === view);
  }
  document.querySelectorAll("[data-view]").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === view);
  });
  $("#page-title").textContent = viewTitles[view];
  $("#sidebar").classList.remove("open");
  if (view === "projects") renderProjects();
  if (view === "notes") renderNotes();
  if (view === "memories") renderMemories();
  if (view === "code") renderCodeLab();
  if (view === "settings") renderSettings();
  if (view === "ai") { refreshAIState(); checkAIModelCache(); }
}

function escapeHTML(value = "") {
  return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

function formatDate(timestamp) {
  return new Intl.DateTimeFormat("sk-SK", { day: "numeric", month: "short", year: "numeric" }).format(new Date(timestamp));
}

async function renderProjects() {
  const projects = await listRecords("projects");
  const query = ($("#project-search")?.value || "").trim().toLocaleLowerCase("sk");
  const filtered = projects.filter((project) => `${project.title} ${project.description}`.toLocaleLowerCase("sk").includes(query));
  const html = filtered.map((project) => `<article class="project-item"><h3>${escapeHTML(project.title)}</h3><p>${escapeHTML(project.description || "Bez popisu.")}</p><div class="item-meta">UPRAVENÉ ${formatDate(project.updatedAt)}</div></article>`).join("");
  $("#all-projects").innerHTML = html || `<div class="empty-state">${query ? "Nenašli sa žiadne zodpovedajúce projekty." : "Zatiaľ nemáš žiadny projekt. Vytvor prvý herný koncept."}</div>`;
  const recentProjects = $("#recent-projects");
  if (recentProjects) {
    recentProjects.innerHTML = projects.slice(0, 3).map((project) => `<article class="project-item"><h3>${escapeHTML(project.title)}</h3><p>${escapeHTML(project.description || "Bez popisu.")}</p><div class="item-meta">UPRAVENÉ ${formatDate(project.updatedAt)}</div></article>`).join("") || '<div class="empty-state compact">Zatiaľ tu nemáš žiadny projekt. Začni vytvorením prvého.</div>';
  }
}

async function renderNotes() {
  const notes = await listRecords("notes");
  const query = ($("#note-search")?.value || "").trim().toLocaleLowerCase("sk");
  const filtered = notes.filter((note) => `${note.title} ${note.description}`.toLocaleLowerCase("sk").includes(query));
  $("#notes-list").innerHTML = filtered.map((note) => `<article class="note-item"><h3>${escapeHTML(note.title)}</h3><p>${escapeHTML(note.description || "Prázdna poznámka.")}</p><div class="item-meta">UPRAVENÉ ${formatDate(note.updatedAt)}</div></article>`).join("") || `<div class="empty-state">${query ? "Nenašli sa žiadne poznámky." : "Zatiaľ tu nie sú poznámky. Zapíš si prvý nápad."}</div>`;
}

async function renderMemories() {
  const [memories, experiences] = await Promise.all([listRecords("memories"), listRecords("experiences")]);
  const host = $("#memories-list");
  host.innerHTML = memories.map((memory) => `<article class="note-item memory-item">
    <div class="memory-card-top"><span class="memory-kind">POUŽÍVATEĽOM ULOŽENÉ</span>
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
    <div class="memory-card-top"><span class="memory-kind">${item.source === "user-approved-correction" ? "OPRAVA POTVRDENÁ POUŽÍVATEĽOM" : "POTVRDENÉ POUŽÍVATEĽOM"}</span>
      <button class="text-button danger-text" type="button" data-action="delete-experience" data-id="${escapeHTML(item.id)}">Odstrániť</button>
    </div>
    <h3>${escapeHTML(item.title)}</h3><p><strong>Otázka:</strong> ${escapeHTML(item.question)}</p>${item.originalAnswer ? `<p><strong>Pôvodná odpoveď:</strong> ${escapeHTML(item.originalAnswer)}</p>` : ""}<p><strong>${item.source === "user-approved-correction" ? "Opravená odpoveď" : "Schválená odpoveď"}:</strong> ${escapeHTML(item.answer)}</p>
    <div class="item-meta">OVERENÉ ${formatDate(item.updatedAt || item.createdAt)}</div>
  </article>`).join("") || '<div class="empty-state">Zatiaľ tu nie sú overené skúsenosti. Po dobrej odpovedi ju môžeš schváliť priamo v chate.</div>';
}


async function renderCodeLab() {
  const [proposals, workingFiles] = await Promise.all([listRecords("code-proposals"), listRecords("code-files")]);
  const workingByPath = new Map(workingFiles.map((file) => [file.path, file]));
  const fileList = $("#code-source-files");
  if (fileList) {
    fileList.innerHTML = EDITABLE_ARES_FILES.map((file) => {
      const working = workingByPath.get(file.path);
      return `<article class="code-file-row"><div><strong>${escapeHTML(file.path)}</strong><small>${escapeHTML(file.purpose)}</small></div><span class="code-file-state">${working ? "LOKÁLNA ÚPRAVA" : "PÔVODNÝ ZDROJ"}</span>${working ? `<button class="text-button" type="button" data-action="download-code-file" data-path="${escapeHTML(file.path)}">Stiahnuť</button>` : ""}</article>`;
    }).join("");
  }
  const proposalHost = $("#code-proposals");
  if (!proposalHost) return;
  const ordered = proposals.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  proposalHost.innerHTML = ordered.map((proposal) => {
    const status = proposal.status === "pending" ? "ČAKÁ NA SCHVÁLENIE" : proposal.status === "applied" ? "ULOŽENÉ V PRACOVNEJ KÓPII" : "ZAMIETNUTÉ";
    const actions = proposal.status === "pending"
      ? `<button class="primary-button" type="button" data-action="approve-code-proposal" data-id="${escapeHTML(proposal.id)}">Schváliť úpravu</button><button class="text-button danger-text" type="button" data-action="reject-code-proposal" data-id="${escapeHTML(proposal.id)}">Zamietnuť</button>`
      : proposal.status === "applied"
        ? `<button class="secondary-button" type="button" data-action="download-code-file" data-path="${escapeHTML(proposal.path)}">Stiahnuť upravený súbor</button>`
        : "";
    return `<article class="code-proposal-card"><div class="code-proposal-top"><span class="code-file-state">${status}</span><small>${escapeHTML(proposal.path)}</small></div><h3>${escapeHTML(proposal.summary)}</h3><details><summary>Ukážka navrhovanej zmeny</summary><div class="code-diff-label">PÔVODNÝ ÚSEK</div><pre class="code-diff before">${escapeHTML(proposal.oldText)}</pre><div class="code-diff-label">NOVÝ ÚSEK</div><pre class="code-diff after">${escapeHTML(proposal.newText)}</pre></details><div class="code-proposal-actions">${actions}</div></article>`;
  }).join("") || '<div class="empty-state">Gemma zatiaľ nenavrhla žiadne zmeny. V chate ju môžeš požiadať, aby skontrolovala vlastný kód ARES.</div>';
}

async function approveCodeProposal(id) {
  const proposal = (await listRecords("code-proposals")).find((item) => item.id === id);
  if (!proposal || proposal.status !== "pending") throw new Error("Návrh už nie je čakajúci na schválenie.");
  const working = (await listRecords("code-files")).find((item) => item.path === proposal.path);
  const currentSource = working?.content ?? await fetchAresSourceFile(proposal.path);
  const updatedSource = applyCodePatch(currentSource, proposal);
  const now = Date.now();
  await saveRecord("code-revisions", {
    id: crypto.randomUUID(), title: proposal.path, path: proposal.path,
    content: currentSource, proposalId: proposal.id, createdAt: now, updatedAt: now
  });
  await saveRecord("code-files", {
    id: proposal.path, title: proposal.path, path: proposal.path,
    content: updatedSource, source: "user-approved-local-working-copy",
    updatedAt: now, createdAt: working?.createdAt || now
  });
  await saveRecord("code-proposals", { ...proposal, status: "applied", appliedAt: now, updatedAt: now });
  await renderCodeLab();
  showToast("Úprava schválená v lokálnej pracovnej kópii. Bežiaca aplikácia sa nezmenila.");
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

async function getStoragePersistenceStatus() {
  if (!storagePersistencePromise) storagePersistencePromise = requestPersistentStorage();
  return storagePersistencePromise;
}

async function renderSettings() {
  $("#offline-state").textContent = "serviceWorker" in navigator ? "API dostupné" : "Nepodporované v tomto prehliadači";
  $("#install-state").textContent = window.matchMedia("(display-mode: standalone)").matches ? "ARES je spustený ako aplikácia" : "Možnosť pridať na domovskú obrazovku";
  try {
    const [counts, persistence] = await Promise.all([getWorkspaceCounts(), getStoragePersistenceStatus()]);
    $("#storage-state").textContent = `${counts.projects} projektov · ${counts.notes} poznámok · ${counts.memories} spomienok · ${counts.experiences || 0} skúseností`;
    const persistenceState = $("#storage-persistence-state");
    if (persistenceState) persistenceState.textContent = persistence.persisted ? "Úložisko chránené pred automatickým vymazaním" : "Prehliadač môže lokálne dáta pri nedostatku miesta odstrániť";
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
  const label = record ? "UPRAVIŤ ZÁZNAM" : isProject ? "NOVÝ HERNÝ PROJEKT" : isMemory ? "DLHODOBÁ PAMÄŤ" : "NOVÁ POZNÁMKA";
  $("#dialog-eyebrow").textContent = label;
  $("#dialog-title").textContent = record ? "Upraviť spomienku" : isProject ? "Vytvoriť projekt" : isMemory ? "Uložiť spomienku" : "Zapísať nápad";
  $("#description-label").textContent = isProject ? "Krátky popis hry" : isMemory ? "Čo si má ARES pamätať" : "Obsah poznámky";
  $("#entry-title").value = record?.title || "";
  $("#entry-description").value = record?.description || "";
  $("#entry-title").placeholder = isMemory ? "Napr. Preferovaný štýl práce" : "Názov projektu alebo poznámky";
  $("#entry-description").placeholder = isProject ? "Žáner, svet alebo hlavná myšlienka…" : isMemory ? "Napíš presnú informáciu, ktorú má ARES používať aj v ďalších rozhovoroch…" : "Zapíš svoj nápad…";
  $("#editor-dialog").showModal();
  $("#entry-title").focus();
}

async function saveEditor(event) {
  event.preventDefault();
  const title = $("#entry-title").value.trim();
  if (!title) return;
  const now = Date.now();
  try {
    await saveRecord(editorType, {
      id: editingRecordId || crypto.randomUUID(),
      title,
      description: $("#entry-description").value.trim(),
      createdAt: editingCreatedAt || now,
      updatedAt: now,
      ...(editorType === "memories" ? { source: "user-managed" } : {})
    });
    $("#editor-dialog").close();
    editingRecordId = null;
    editingCreatedAt = null;
    showToast(editorType === "projects" ? "Projekt bol uložený v zariadení." : editorType === "memories" ? "Spomienka bola uložená lokálne." : "Poznámka bola uložená v zariadení.");
    await renderProjects();
    await renderNotes();
    await renderMemories();
    await renderSettings();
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
    $("#capability-list").innerHTML = report.results.map((item) => `<div class="capability-row"><div><strong>${escapeHTML(item.label)}</strong><small>${escapeHTML(item.detail)}</small></div><div class="capability-value ${item.available ? "good" : ""}">${item.available ? "DOSTUPNÉ" : "NEDOSTUPNÉ"}<small>${escapeHTML(item.note)}</small></div></div>`).join("");
    const bytes = report.device.storageUsage;
    const quota = report.device.storageQuota;
    const storageText = bytes != null && quota != null ? `${(bytes / 1048576).toFixed(1)} MB / ${(quota / 1048576).toFixed(0)} MB` : "Údaj nie je dostupný";
    $("#capability-list").insertAdjacentHTML("beforeend", `<div class="callout"><strong>Informácie o zariadení</strong><p>Platforma: ${escapeHTML(report.device.platform)} · RAM hint: ${escapeHTML(report.device.memoryHint)} · Logické jadrá: ${escapeHTML(report.device.coresHint)} · Úložisko: ${storageText} · Trvalé úložisko: ${report.device.persistent === null ? "neznáme" : report.device.persistent ? "áno" : "nie"}</p><p>Tieto hodnoty sú len orientačné. Nepotvrdzujú, že konkrétny AI model sa zmestí do pamäte alebo bude dostatočne rýchly.</p></div>`);
  } catch (error) {
    $("#capability-list").innerHTML = `<div class="empty-state">Diagnostika zlyhala: ${escapeHTML(error.message)}</div>`;
  } finally {
    button.disabled = false;
    button.textContent = "Spustiť test znova";
  }
}


function renderAIPerformance() {
  const summary = $("#ai-performance-summary");
  const detail = $("#ai-performance-detail");
  if (!summary || !detail) return;
  if (getSelectedModelKey() !== "gemma-4-e2b-web") {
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
    ? "Dosiahnutý limit výstupu; pri dôležitej odpovedi požiadaj o pokračovanie."
    : stats.finishReason === "stop" ? "Generovanie ukončené modelom." : "Lokálne streamovanie odpovede.";
  const toolLabel = (stats.toolCalls || []).length
    ? "Nástroje: " + stats.toolCalls.map((item) => item.name + (item.success ? " ✓" : " ✕") +
      (typeof item.resultCount === "number" ? " · " + item.resultCount + " výsledkov" : "")).join(", ")
    : "Nástroje: bez volania";
  detail.textContent = "Gemma 4 E2B · LiteRT-LM " + GEMMA_RUNTIME_INFO.version + " · " + finishLabel + " · " + toolLabel;
}

function appendGenerationEvidence(responseNode, stats) {
  const calls = Array.isArray(stats?.toolCalls) ? stats.toolCalls : [];
  if (!calls.length || !responseNode?.parentElement) return;

  const failed = calls.filter((call) => call.success === false);
  const codeProposals = calls.filter((call) => call.name === "propose_ares_code_patch" && call.success !== false);
  const records = calls.flatMap((call) => Array.isArray(call.records) ? call.records : []);
  const uniqueRecords = [...new Map(records.map((record) => [record.type + ":" + record.title, record])).values()];
  const note = document.createElement("small");
  note.className = "ai-evidence";

  if (failed.length) {
    note.textContent = "Overenie lokálnych podkladov: aspoň jeden nástroj zlyhal; odpoveď nemusí vychádzať z uložených záznamov.";
  } else if (codeProposals.length) {\n    note.textContent = "Gemma pripravila návrh opravy " + codeProposals.map((call) => call.path || "zdrojového kódu").join(", ") + ". Skontroluj ho a schváľ v časti Kód ARES.";\n  } else if (uniqueRecords.length) {
    note.textContent = "Použité lokálne podklady: " + uniqueRecords.map((record) => record.title + " (" + record.type + ")").join(" · ");
  } else {
    const searchCalls = calls.filter((call) => call.name === "search_local_workspace");
    if (searchCalls.length && searchCalls.every((call) => call.resultCount === 0)) {
      note.textContent = "Lokálne vyhľadávanie prebehlo, ale nenašlo relevantné uložené záznamy.";
    } else {
      const overview = calls.find((call) => call.name === "get_local_workspace_overview" && call.counts);
      note.textContent = overview
        ? "Lokálne úložisko: " + overview.counts.projects + " projektov · " + overview.counts.notes + " poznámok · " + overview.counts.memories + " spomienok · " + (overview.counts.experiences || 0) + " overených skúseností."
        : "ARES použil lokálny nástroj; konkrétne záznamy neboli vrátené.";
    }
  }

  responseNode.parentElement.append(note);
}

function appendExperienceAction(responseNode, question, answer) {
  if (!responseNode?.parentElement || !question || !answer) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "text-button learning-save-button";
  button.dataset.action = "save-experience";
  button.dataset.question = String(question).slice(0, 2000);
  button.dataset.answer = String(answer).slice(0, 4000);
  button.textContent = "✦ Uložiť ako overenú skúsenosť";
  responseNode.parentElement.append(button);
}


function appendCorrectionAction(responseNode, question, originalAnswer) {
  if (!responseNode?.parentElement || !question || !originalAnswer) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "text-button learning-correct-button";
  button.dataset.action = "correct-experience";
  button.dataset.question = String(question).slice(0, 2000);
  button.dataset.originalAnswer = String(originalAnswer).slice(0, 4000);
  button.textContent = "↺ Opraviť odpoveď a naučiť Gemmu";
  responseNode.parentElement.append(button);
}

function openCorrectionEditor(button) {
  if (!button?.parentElement || button.parentElement.querySelector(".learning-correction-form")) return;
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
  save.className = "primary-button";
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
  button.insertAdjacentElement("afterend", form);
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

function appendAIMessage(role, text) {
  const host = $("#ai-messages");
  const article = document.createElement("article");
  article.className = `ai-message ${role}`;
  const name = document.createElement("strong");
  name.textContent = role === "user" ? "TY" : getSelectedModelKey() === "gemma-4-e2b-web" ? "ARES · GEMMA 4 E2B" : "ARES · QWEN";
  const body = document.createElement("p");
  body.textContent = text;
  article.append(name, body);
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
    for (const message of messages) appendAIMessage(message.role, message.content);
  }
}

async function findRelevantWorkspaceContext(prompt, includeWorkspace = false) {
  try {
    const [experiences, workspace] = await Promise.all([
      listRecords("experiences"),
      includeWorkspace
        ? Promise.all([listRecords("projects"), listRecords("notes"), listRecords("memories")])
        : Promise.resolve([[], [], []])
    ]);
    const [projects, notes, memories] = workspace;
    const candidates = rankRelevantRecords(prompt, { projects, notes, memories, experiences }, 4);
    if (!candidates.length) return "";
    const entries = candidates.map(({ record, kind }) => {
      const detail = String(record.description || "").replace(/\s+/g, " ").slice(0, 440);
      return "- [" + kind + "] " + record.title + (detail ? ": " + detail : "");
    });
    return "Relevantné lokálne záznamy ARES (pamäť obsahuje iba informácie, ktoré používateľ výslovne uložil; záznamy môžu byť neúplné a nie sú zdrojovým kódom):\n" + entries.join("\n");
  } catch (error) {
    console.warn("ARES workspace recall failed:", error);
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
    appendAIMessage("assistant", "Som pripravený pomôcť s herným dizajnom, programovaním, grafikou aj plánovaním. Tvoj nový rozhovor sa bude ukladať lokálne.");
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
  $("#ai-state-pill").textContent = ready ? "MODEL PRIPRAVENÝ" : aiCacheStatus.checking ? "KONTROLUJEM ÚLOŽISKO" : aiCacheStatus.cached ? "MODEL ULOŽENÝ" : "MODEL NIE JE NAČÍTANÝ";
  $("#ai-state-pill").classList.toggle("ready", ready || aiCacheStatus.cached === true);
  $("#ai-state-title").textContent = ready ? "Lokálna AI je spustená" : aiCacheStatus.checking ? "Kontrolujem uložený model" : aiCacheStatus.cached ? "Model už máš stiahnutý" : "Pripravený na prvé spustenie";
  $("#ai-state-detail").textContent = ready
    ? "Model " + status.modelId + " beží v tomto zariadení. Odpovede sa negenerujú na vzdialenom serveri."
    : aiCacheStatus.checking
      ? "ARES overuje, či je vybraný model uložený v tomto zariadení."
      : aiCacheStatus.cached
        ? "Model " + aiCacheStatus.modelId + " je uložený lokálne a môže sa spustiť bez opätovného sťahovania váh."
        : aiCacheStatus.error ? "Kontrola úložiska zlyhala: " + aiCacheStatus.error : model.description;
  $("#ai-model-select").value = selectedModelKey;
  $("#ai-model-select").disabled = aiBusy;
  $("#ai-model-title").textContent = model.name;
  $("#ai-model-size").textContent = model.runtime + " · " + model.size + (selectedModelKey === "gemma-4-e2b-web" ? " · LiteRT-LM " + GEMMA_RUNTIME_INFO.version : "");
  $("#ai-model-description").textContent = model.description;
  $("#ai-model-warning").textContent = selectedModelKey === "gemma-4-e2b-web"
    ? "HLAVNÝ ASISTENT ARES · Gemma 4 E2B beží lokálne cez LiteRT-LM 0.21.0 a WebGPU. Model (2,01 GB) sa ukladá do súkromného OPFS. Má obmedzený kontext 4 096 tokenov, odpoveď do 384 tokenov a dva nástroje iba na čítanie lokálnych údajov a tri obmedzené nástroje na čítanie a navrhovanie opráv vybraných zdrojových modulov; každá zmena vyžaduje tvoje schválenie. Web SDK je stále predbežná verzia; runtime sa načítava z CDN. Skutočnú rýchlosť, stabilitu a zahrievanie treba ešte zmerať na POCO X7 Pro."
    : "ZÁLOŽNÝ ASISTENT · Qwen2.5 sa načítava cez WebLLM a ukladá do cache prehliadača. Použi ho, ak sa Gemma nespustí alebo potrebuješ alternatívu. Prvé stiahnutie vyžaduje internet a dostatok voľnej pamäte.";
  $("#load-ai-model").disabled = ready || aiBusy || aiCacheStatus.checking;
  $("#load-ai-model").textContent = ready ? "Model je načítaný" : aiBusy ? "Načítavam…" : aiCacheStatus.checking ? "Overujem model…" : aiCacheStatus.cached ? "Spustiť uložený model" : "Stiahnuť a spustiť AI";
  $("#ai-prompt").disabled = !ready || aiBusy;
  $("#ai-send").disabled = !ready || aiBusy;
  const stopButton = $("#ai-stop");
  if (stopButton) {
    stopButton.hidden = !aiCanCancel || selectedModelKey !== "gemma-4-e2b-web";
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
      : aiCacheStatus.error ? "Kontrola úložiska zlyhala. Otvor AI model a skús spustenie."
      : "Vyber a spusti lokálny model v časti AI model.";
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
  $("#ai-progress-text").textContent = aiCacheStatus.cached ? "Načítavam už uložený model…" : selectedModelKey === "gemma-4-e2b-web" ? "Pripravujem stiahnutie Gemma 4 (2,01 GB)…" : "Kontrolujem WebGPU a lokálnu cache…";
  try {
    await loadLocalModel((progress) => {
      const percent = Number.isFinite(progress.progress) ? Math.max(0, Math.min(100, progress.progress * 100)) : null;
      $("#ai-progress-bar").style.width = percent === null ? "12%" : `${percent}%`;
      $("#ai-progress-text").textContent = progress.text || (percent === null ? "Načítavam runtime…" : `Sťahujem model: ${percent.toFixed(0)} %`);
    });
    $("#ai-progress-bar").style.width = "100%";
    $("#ai-progress-text").textContent = "Model je pripravený. Veľké súbory zostali uložené lokálne.";
    aiCacheStatus = { checking: false, cached: true, error: null, modelId: getLocalModelStatus().modelId };
    showToast("Lokálna AI bola úspešne spustená.");
    navigate("chat");
    $("#ai-prompt").focus();
  } catch (error) {
    const detail = error?.message || String(error);
    $("#ai-progress-text").textContent = `Nepodarilo sa: ${detail}`;
    showToast("AI sa nepodarilo spustiť. Podrobnosti sú zobrazené pod indikátorom sťahovania.");
    console.error("ARES local AI initialization failed:", error);
  } finally {
    aiCanCancel = false;
    aiBusy = false;
    refreshAIState();
  }
}

async function sendAIMessage(event) {
  event.preventDefault();
  const prompt = $("#ai-prompt").value.trim().slice(0, 2000);
  if (!prompt || aiBusy || !getLocalModelStatus().ready) return;
  $("#ai-prompt").value = "";
  aiHistory.push({ role: "user", content: prompt });
  appendAIMessage("user", prompt);
  const responseNode = appendAIMessage("assistant", "ARES spracúva otázku…");
  aiBusy = true;
  refreshAIState();
  try {
    await persistAIConversation();
    const explicitMemory = extractExplicitMemory(prompt);
    if (explicitMemory) {
      const now = Date.now();
      const title = explicitMemory.length > 64 ? explicitMemory.slice(0, 61).trimEnd() + "…" : explicitMemory;
      await saveRecord("memories", {
        id: crypto.randomUUID(),
        title,
        description: explicitMemory,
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
    const task = classifyAgentTask(prompt);
    const workspaceContext = await findRelevantWorkspaceContext(prompt, task.requiresWorkspaceContext);
    const generationHistory = [...aiHistory];
    const lastIndex = generationHistory.length - 1;
    generationHistory[lastIndex] = {
      role: "user",
      content: buildAgentTurnPrompt({ prompt, task, workspaceContext })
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
    aiCanCancel = selectedModelKey === "gemma-4-e2b-web";
    refreshAIState();
    const answer = await generateLocalReply(generationHistory, (partial) => {
      latestPartial = partial;
      if (!paintQueued) {
        paintQueued = true;
        requestAnimationFrame(paintResponse);
      }
    }, (status) => {
      if (!latestPartial && status) responseNode.textContent = status;
    });
    if (paintQueued) paintResponse();
    else if (answer) responseNode.textContent = answer;
    renderAIPerformance();
    appendGenerationEvidence(responseNode, getLastGenerationStats());
    if (answer) {
      appendExperienceAction(responseNode, prompt, answer);
      appendCorrectionAction(responseNode, prompt, answer);
    }
    aiHistory.push({ role: "assistant", content: answer });
    if (aiHistory.length > 9) aiHistory.splice(1, aiHistory.length - 9);
    if (!answer) responseNode.textContent = "Model dokončil požiadavku, ale neposlal text. Skús krátku otázku: Ahoj.";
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
  if (networkLabel) networkLabel.textContent = online ? "Pripojenie dostupné" : "Offline režim";
  if (networkDot) networkDot.style.background = online ? "var(--green)" : "var(--amber)";
  if (syncState) syncState.textContent = online ? "Lokálne dáta · internet dostupný" : "Pracuješ bez internetu";
}

// Bind navigation directly to each button. This also covers controls inside
// the chat view without relying on delegated event-target traversal.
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

document.addEventListener("click", async (event) => {
  const target = event.target instanceof Element ? event.target : event.target?.parentElement;
  const actionButton = target?.closest("[data-action]");
  if (!actionButton) return;
  const action = actionButton.dataset.action;
  if (action === "new-project") openEditor("projects");
  if (action === "new-note") openEditor("notes");
  if (action === "new-memory") openEditor("memories");
  if (action === "approve-code-proposal") {
    actionButton.disabled = true;
    try { await approveCodeProposal(actionButton.dataset.id); }
    catch (error) { actionButton.disabled = false; showToast("Úpravu sa nepodarilo schváliť: " + (error?.message || String(error))); }
  }
  if (action === "reject-code-proposal") {
    try {
      const proposal = (await listRecords("code-proposals")).find((item) => item.id === actionButton.dataset.id);
      if (proposal?.status === "pending") await saveRecord("code-proposals", { ...proposal, status: "rejected", updatedAt: Date.now() });
      await renderCodeLab();
      showToast("Návrh Gemmy bol zamietnutý.");
    } catch (error) { showToast("Návrh sa nepodarilo zamietnuť: " + (error?.message || String(error))); }
  }
  if (action === "download-code-file") {
    try { await downloadCodeFile(actionButton.dataset.path); }
    catch (error) { showToast("Súbor sa nepodarilo stiahnuť: " + (error?.message || String(error))); }
  }
  if (action === "correct-experience") openCorrectionEditor(actionButton);
  if (action === "save-experience") {
    actionButton.disabled = true;
    try {
      const record = buildVerifiedExperience(actionButton.dataset.question, actionButton.dataset.answer, crypto.randomUUID());
      await saveRecord("experiences", record);
      actionButton.disabled = true;
      actionButton.textContent = "✓ Uložené medzi overené skúsenosti";
      await renderMemories();
      await renderSettings();
      showToast("Skúsenosť schválená a uložená lokálne. Gemma ju môže použiť pri ďalších úlohách.");
    } catch (error) {
      actionButton.disabled = false;
      showToast("Skúsenosť sa nepodarilo uložiť: " + (error?.message || String(error)));
    }
  }
  if (action === "delete-experience" && window.confirm("Naozaj chceš odstrániť túto overenú skúsenosť?")) {
    try {
      await deleteRecord("experiences", actionButton.dataset.id);
      await renderMemories();
      await renderSettings();
      showToast("Overená skúsenosť bola odstránená.");
    } catch (error) {
      showToast("Skúsenosť sa nepodarilo odstrániť: " + (error?.message || String(error)));
    }
  }
  if (action === "edit-memory") {
    try {
      const items = await listRecords("memories");
      const memory = items.find((item) => item.id === actionButton.dataset.id);
      if (memory) openEditor("memories", memory);
    } catch (error) {
      showToast("Spomienku sa nepodarilo načítať: " + error.message);
    }
  }
  if (action === "delete-memory" && window.confirm("Naozaj chceš odstrániť túto uloženú spomienku?")) {
    try {
      await deleteRecord("memories", actionButton.dataset.id);
      await renderMemories();
      await renderSettings();
      showToast("Spomienka bola odstránená.");
    } catch (error) {
      showToast("Spomienku sa nepodarilo odstrániť: " + error.message);
    }
  }
});
$("#editor-form").addEventListener("submit", saveEditor);
$("#cancel-editor").addEventListener("click", () => $("#editor-dialog").close());
$("#menu-toggle").addEventListener("click", () => $("#sidebar").classList.toggle("open"));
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