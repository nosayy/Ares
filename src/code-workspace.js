export const EDITABLE_ARES_FILES = Object.freeze([
  { path: "src/agent-core.js", purpose: "Smerovanie úloh a pracovné postupy Gemmy." },
  { path: "src/gemma-tools.js", purpose: "Lokálne nástroje asistenta." },
  { path: "src/learning.js", purpose: "Overené skúsenosti a používateľské opravy." },
  { path: "src/memory.js", purpose: "Lokálne vyhľadávanie a pamäť." },
  { path: "src/resource-monitor.js", purpose: "Monitor dostupných zdrojov zariadenia." }
]);

const MAX_PATCH_LENGTH = 6000;
const MAX_SUMMARY_LENGTH = 240;

export function isEditableAresPath(path) {
  return EDITABLE_ARES_FILES.some((file) => file.path === path);
}

export function buildCodeProposal({ path, summary, oldText, newText, id = crypto.randomUUID(), now = Date.now() }) {
  if (!isEditableAresPath(path)) throw new Error("Tento súbor nie je povolený na úpravu.");
  const cleanSummary = String(summary || "").trim().slice(0, MAX_SUMMARY_LENGTH);
  const before = String(oldText || "");
  const after = String(newText || "");
  if (cleanSummary.length < 8) throw new Error("Návrh potrebuje stručný opis zmeny.");
  if (!before.trim() || !after.trim() || before.length > MAX_PATCH_LENGTH || after.length > MAX_PATCH_LENGTH) {
    throw new Error("Úprava musí obsahovať krátky pôvodný a nový úsek kódu.");
  }
  if (before === after) throw new Error("Nový kód je rovnaký ako pôvodný.");
  return {
    id,
    title: path,
    path,
    summary: cleanSummary,
    oldText: before,
    newText: after,
    status: "pending",
    source: "gemma-proposed",
    createdAt: now,
    updatedAt: now
  };
}

export function applyCodePatch(source, proposal) {
  if (!isEditableAresPath(proposal?.path)) throw new Error("Cieľový súbor nie je povolený.");
  if (typeof source !== "string" || typeof proposal.oldText !== "string" || typeof proposal.newText !== "string") {
    throw new Error("Návrh úpravy nemá platný obsah.");
  }
  const first = source.indexOf(proposal.oldText);
  if (first < 0) throw new Error("Pôvodný úsek sa už v súbore nenachádza. Návrh je zastaraný.");
  if (source.indexOf(proposal.oldText, first + proposal.oldText.length) >= 0) {
    throw new Error("Pôvodný úsek sa vyskytuje viackrát. Úprava je nejednoznačná.");
  }
  return source.slice(0, first) + proposal.newText + source.slice(first + proposal.oldText.length);
}

export function isValidCodeProposal(proposal) {
  return Boolean(
    proposal &&
    typeof proposal.id === "string" &&
    isEditableAresPath(proposal.path) &&
    typeof proposal.summary === "string" &&
    proposal.summary.length >= 8 &&
    proposal.summary.length <= MAX_SUMMARY_LENGTH &&
    typeof proposal.oldText === "string" &&
    proposal.oldText.trim().length > 0 &&
    proposal.oldText.length <= MAX_PATCH_LENGTH &&
    typeof proposal.newText === "string" &&
    proposal.newText.trim().length > 0 &&
    proposal.newText.length <= MAX_PATCH_LENGTH &&
    ["pending", "applied", "rejected"].includes(proposal.status)
  );
}
