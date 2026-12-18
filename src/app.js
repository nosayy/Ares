import { listRecords, saveRecord, getWorkspaceCounts } from "./storage.js";
import { inspectDeviceCapabilities } from "./device-capabilities.js";

const $ = (selector) => document.querySelector(selector);
const views = ["studio", "projects", "notes", "ai", "settings"];
const viewTitles = { studio: "Prehľad", projects: "Projekty", notes: "Poznámky", ai: "Lokálna AI", settings: "Nastavenia" };
let editorType = "projects";
let toastTimer;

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
  if (view === "projects" || view === "studio") renderProjects();
  if (view === "notes") renderNotes();
  if (view === "settings") renderSettings();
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
  $("#recent-projects").innerHTML = projects.slice(0, 3).map((project) => `<article class="project-item"><h3>${escapeHTML(project.title)}</h3><p>${escapeHTML(project.description || "Bez popisu.")}</p><div class="item-meta">UPRAVENÉ ${formatDate(project.updatedAt)}</div></article>`).join("") || '<div class="empty-state compact">Zatiaľ tu nemáš žiadny projekt. Začni vytvorením prvého.</div>';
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

function updateNetworkState() {
  const online = navigator.onLine;
  $("#network-label").textContent = online ? "Pripojenie dostupné" : "Offline režim";
  $("#network-dot").style.background = online ? "var(--green)" : "var(--amber)";
  $("#sync-state").textContent = online ? "Lokálne dáta · internet dostupný" : "Pracuješ bez internetu";
}

document.addEventListener("click", (event) => {
  const viewButton = event.target.closest("[data-view]");
  if (viewButton) navigate(viewButton.dataset.view);
  const actionButton = event.target.closest("[data-action]");
  if (actionButton) {
    if (actionButton.dataset.action === "new-project") openEditor("projects");
    if (actionButton.dataset.action === "new-note") openEditor("notes");
  }
});
$("#editor-form").addEventListener("submit", saveEditor);
$("#cancel-editor").addEventListener("click", () => $("#editor-dialog").close());
$("#menu-toggle").addEventListener("click", () => $("#sidebar").classList.toggle("open"));
$("#run-diagnostics").addEventListener("click", runDiagnostics);
$("#project-search").addEventListener("input", renderProjects);
$("#note-search").addEventListener("input", renderNotes);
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
  updateNetworkState();
  await registerOfflineSupport();
  try {
    await Promise.all([renderProjects(), renderNotes(), renderSettings()]);
  } catch (error) {
    showToast(`Lokálne úložisko nie je dostupné: ${error.message}`);
  }
}
start();