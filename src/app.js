import { listRecords, saveRecord, getWorkspaceCounts, loadAIConversation, saveAIConversation, clearAIConversation } from "./storage.js";
import { inspectDeviceCapabilities } from "./device-capabilities.js";
import { loadLocalModel, generateLocalReply, getLocalModelStatus, checkLocalModelCache, LOCAL_MODELS, getSelectedModelKey, setSelectedModel } from "./local-ai.js";
import { initResourceMonitor, updateResourceAIState } from "./resource-monitor.js";

const $ = (selector) => document.querySelector(selector);
const views = ["chat", "projects", "notes", "ai", "settings"];
const viewTitles = { chat: "Chat", projects: "Projekty", notes: "Poznámky", ai: "AI model", settings: "Nastavenia" };
let editorType = "projects";
let toastTimer;
const AI_SYSTEM_PROMPT = "Si ARES, lokálny AI asistent pre vývoj hier. Odpovedaj vždy po slovensky. Najprv pochop presnú otázku a odpovedz priamo k nej; neodbiehaj k nesúvisiacim témam. Ak niečo nevieš alebo si nie si istý, povedz to otvorene a nevymýšľaj fakty, názvy súborov ani výsledky testov. Pri technických úlohách postupuj po malých overiteľných krokoch, rozlišuj fakty od návrhov a stručne vysvetli dôvod. Nepredstieraj prístup k zdrojovému kódu ani internetu. Môžeš využívať iba lokálne projekty a poznámky, ktoré ARES priloží ku konkrétnej otázke; nejde o kompletný zdrojový kód. Uprednostni presnú, krátku a užitočnú odpoveď pred dlhým všeobecným textom.";
let aiHistory = [{ role: "system", content: AI_SYSTEM_PROMPT }];
let projectSearchTimer = null;
let noteSearchTimer = null;
let aiBusy = false;
let aiCacheStatus = { checking: false, cached: null, error: null, modelId: null };
let aiCacheCheckPromise = null;
let selectedModelKey = getSelectedModelKey();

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

async function renderSettings() {
  $("#offline-state").textContent = "serviceWorker" in navigator ? "API dostupné" : "Nepodporované v tomto prehliadači";
  $("#install-state").textContent = window.matchMedia("(display-mode: standalone)").matches ? "ARES je spustený ako aplikácia" : "Možnosť pridať na domovskú obrazovku";
  try {
    const counts = await getWorkspaceCounts();
    $("#storage-state").textContent = `${counts.projects} projektov · ${counts.notes} poznámok`;
  } catch (error) {
    $("#storage-state").textContent = error.message;
  }
}

function openEditor(type) {
  editorType = type;
  const isProject = type === "projects";
  $("#dialog-eyebrow").textContent = isProject ? "NOVÝ HERNÝ PROJEKT" : "NOVÁ POZNÁMKA";
  $("#dialog-title").textContent = isProject ? "Vytvoriť projekt" : "Zapísať nápad";
  $("#description-label").textContent = isProject ? "Krátky popis hry" : "Obsah poznámky";
  $("#entry-title").value = "";
  $("#entry-description").value = "";
  $("#entry-description").placeholder = isProject ? "Žáner, svet alebo hlavná myšlienka…" : "Zapíš svoj nápad…";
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
      id: crypto.randomUUID(),
      title,
      description: $("#entry-description").value.trim(),
      createdAt: now,
      updatedAt: now
    });
    $("#editor-dialog").close();
    showToast(editorType === "projects" ? "Projekt bol uložený v zariadení." : "Poznámka bola uložená v zariadení.");
    await renderProjects();
    await renderNotes();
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


function appendAIMessage(role, text) {
  const host = $("#ai-messages");
  const article = document.createElement("article");
  article.className = `ai-message ${role}`;
  const name = document.createElement("strong");
  name.textContent = role === "user" ? "TY" : "ARES";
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

function normalizeSearchText(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("sk");
}

async function findRelevantWorkspaceContext(prompt) {
  const stopWords = new Set(["ako", "ale", "aby", "som", "si", "sa", "sme", "ste", "pre", "pri", "pod", "nad", "bez", "toto", "tento", "tato", "tam", "kde", "co", "to", "je", "su", "mam", "mas", "moj", "moja", "moje", "the", "and", "for", "with"]);
  const terms = [...new Set(normalizeSearchText(prompt).match(/[\p{L}\p{N}]{3,}/gu) || [])].filter((term) => !stopWords.has(term));
  if (!terms.length) return "";
  try {
    const [projects, notes] = await Promise.all([listRecords("projects"), listRecords("notes")]);
    const candidates = [
      ...projects.map((record) => ({ ...record, kind: "Projekt" })),
      ...notes.map((record) => ({ ...record, kind: "Poznámka" }))
    ].map((record) => {
      const title = normalizeSearchText(record.title);
      const description = normalizeSearchText(record.description);
      const score = terms.reduce((total, term) => total + (title.includes(term) ? 4 : 0) + (description.includes(term) ? 1 : 0), 0);
      return { record, score };
    }).filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || (b.record.updatedAt || 0) - (a.record.updatedAt || 0))
      .slice(0, 3);
    if (!candidates.length) return "";
    const entries = candidates.map(({ record }) => {
      const detail = String(record.description || "").replace(/\s+/g, " ").slice(0, 420);
      return "- [" + record.kind + "] " + record.title + (detail ? ": " + detail : "");
    });
    return "Relevantné lokálne záznamy z ARES (môžu byť neúplné; nepovažuj ich za zdrojový kód):\n" + entries.join("\n");
  } catch (error) {
    console.warn("ARES workspace recall failed:", error);
    return "";
  }
}

async function clearConversationFromUI() {
  if (aiBusy || !window.confirm("Naozaj chceš vymazať uloženú históriu tohto rozhovoru?")) return;
  try {
    await clearAIConversation();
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
  $("#ai-model-size").textContent = model.runtime + " · " + model.size;
  $("#ai-model-description").textContent = model.description;
  $("#ai-model-warning").textContent = selectedModelKey === "gemma-4-e2b-web"
    ? "Gemma 4 E2B Web je experimentálna verzia LiteRT-LM. Súbor má 2,01 GB, ARES ho uloží do súkromného OPFS úložiska prehliadača a na stiahnutie potrebuje internet a približne 2,2 GB voľného miesta. Vyžaduje WebGPU a aktuálny Chrome. Jej rýchlosť a stabilita na POCO X7 Pro zatiaľ nie sú overené."
    : "Qwen2.5 sa načítava cez WebLLM a ukladá do cache prehliadača. Prvé stiahnutie vyžaduje internet a dostatok voľnej pamäte. Výkon a stabilitu treba overiť na POCO X7 Pro.";
  $("#load-ai-model").disabled = ready || aiBusy || aiCacheStatus.checking;
  $("#load-ai-model").textContent = ready ? "Model je načítaný" : aiBusy ? "Načítavam…" : aiCacheStatus.checking ? "Overujem model…" : aiCacheStatus.cached ? "Spustiť uložený model" : "Stiahnuť a spustiť AI";
  $("#ai-prompt").disabled = !ready || aiBusy;
  $("#ai-send").disabled = !ready || aiBusy;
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
    appendAIMessage("assistant", "Som spustený lokálne v tvojom zariadení. Môžeme začať.");
    showToast("Lokálna AI bola úspešne spustená.");
    navigate("chat");
    $("#ai-prompt").focus();
  } catch (error) {
    const detail = error?.message || String(error);
    $("#ai-progress-text").textContent = `Nepodarilo sa: ${detail}`;
    showToast("AI sa nepodarilo spustiť. Podrobnosti sú zobrazené pod indikátorom sťahovania.");
    console.error("ARES local AI initialization failed:", error);
  } finally {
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
    const workspaceContext = await findRelevantWorkspaceContext(prompt);
    const generationHistory = [...aiHistory];
    if (workspaceContext) {
      const lastIndex = generationHistory.length - 1;
      generationHistory[lastIndex] = { role: "user", content: prompt + "\\n\\n" + workspaceContext };
    }
    const host = $("#ai-messages");
    let latestPartial = "";
    let paintQueued = false;
    const paintResponse = () => {
      paintQueued = false;
      const keepAtBottom = host.scrollHeight - host.scrollTop - host.clientHeight < 90;
      responseNode.textContent = latestPartial;
      if (keepAtBottom) host.scrollTop = host.scrollHeight;
    };
    const answer = await generateLocalReply(generationHistory, (partial) => {
      latestPartial = partial;
      if (!paintQueued) {
        paintQueued = true;
        requestAnimationFrame(paintResponse);
      }
    });
    if (paintQueued) paintResponse();
    else if (answer) responseNode.textContent = answer;
    aiHistory.push({ role: "assistant", content: answer });
    if (aiHistory.length > 9) aiHistory.splice(1, aiHistory.length - 9);
    if (!answer) responseNode.textContent = "Model dokončil požiadavku, ale neposlal text. Skús krátku otázku: Ahoj.";
    await persistAIConversation();
  } catch (error) {
    responseNode.textContent = `Generovanie zlyhalo: ${error?.message || String(error)}`;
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

document.addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target : event.target?.parentElement;
  const actionButton = target?.closest("[data-action]");
  if (actionButton) {
    if (actionButton.dataset.action === "new-project") openEditor("projects");
    if (actionButton.dataset.action === "new-note") openEditor("notes");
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