import { EDITABLE_ARES_FILES, buildCodeProposal, isEditableAresPath } from "./code-workspace.js";

const bounded = (value, limit) => String(value || "").slice(0, limit);

function resolveEditablePath(rawPath) {
  const clean = String(rawPath || "").trim().replace(/^\.?\//, "");
  if (isEditableAresPath(clean)) return clean;
  const byName = EDITABLE_ARES_FILES.find((file) => file.path === `src/${clean}` || file.path.endsWith(`/${clean}`));
  return byName ? byName.path : clean;
}

export function createGemmaCodeTools({ listRecords, saveRecord, fetchSource, onActivity = () => {} }) {
  if (typeof listRecords !== "function" || typeof saveRecord !== "function" || typeof fetchSource !== "function") {
    throw new TypeError("ARES code tools require local storage and source readers.");
  }

  return [
    {
      name: "list_ares_source_files",
      description: "Vypíš povolené zdrojové súbory ARES, ktoré môžeš čítať a upravovať.",
      parameters: { type: "object", properties: {} },
      execute: async () => {
        onActivity({ stage: "listing", target: "Zdrojové moduly ARES", detail: "Prehľadávam povolené moduly ARES…" });
        const workingFiles = await listRecords("code-files");
        return {
          files: EDITABLE_ARES_FILES.map((file) => ({
            path: file.path,
            purpose: file.purpose,
            hasLocalChanges: workingFiles.some((item) => item.path === file.path)
          }))
        };
      }
    },
    {
      name: "read_ares_source_file",
      description: "Prečítaj obsah povoleného súboru ARES po častiach (max 4200 znakov na krok; ak truncated=true, zavolaj znova s nextOffset).",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Cesta súboru, napr. src/agent-core.js." },
          offset: { type: "integer", description: "Voliteľný znakový posun (predvolene 0)." }
        },
        required: ["path"]
      },
      execute: async ({ path, offset = 0 } = {}) => {
        const cleanPath = resolveEditablePath(path);
        if (!isEditableAresPath(cleanPath)) {
          throw new Error(`Cesta "${cleanPath}" nie je v zozname povolených modulov ARES (${EDITABLE_ARES_FILES.map((f) => f.path).join(", ")}).`);
        }
        onActivity({ stage: "reading", target: cleanPath, detail: `Čítam modul ${cleanPath}…` });
        const working = (await listRecords("code-files")).find((item) => item.path === cleanPath);
        const content = working?.content ?? await fetchSource(cleanPath);
        if (typeof content !== "string" || !content) throw new Error("Zdrojový súbor je prázdny alebo nedostupný.");
        const start = Math.max(0, Math.min(content.length, Number(offset) || 0));
        const maxChunk = 4200;
        const slice = content.slice(start, start + maxChunk);
        const truncated = start + slice.length < content.length;
        return {
          path: cleanPath,
          version: working ? "local-approved-working-copy" : "deployed-source",
          totalChars: content.length,
          offset: start,
          truncated,
          ...(truncated ? { nextOffset: start + slice.length, note: "Súbor má viac častí — na pokračovanie zavolaj read_ares_source_file s offset=" + (start + slice.length) } : {}),
          content: slice
        };
      }
    },
    {
      name: "propose_ares_code_patch",
      description: "Navrhni malú presnú úpravu povoleného modulu ARES. oldText musí presne zodpovedať existujúcemu kódu.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Cesta modulu ARES." },
          summary: { type: "string", description: "Stručný dôvod úpravy." },
          oldText: { type: "string", description: "Presný pôvodný úsek zo súboru." },
          newText: { type: "string", description: "Nový úsek kódu." }
        },
        required: ["path", "summary", "oldText", "newText"]
      },
      execute: async ({ path, summary, oldText, newText } = {}) => {
        const cleanPath = resolveEditablePath(path);
        if (!isEditableAresPath(cleanPath)) throw new Error("Tento súbor nie je povolený na úpravu.");
        onActivity({
          stage: "proposing",
          target: cleanPath,
          detail: `Pripravujem úpravu v ${cleanPath}…`,
          oldText: bounded(oldText, 6000),
          newText: bounded(newText, 6000),
          summary: bounded(summary, 240)
        });
        const working = (await listRecords("code-files")).find((item) => item.path === cleanPath);
        const current = working?.content ?? await fetchSource(cleanPath);
        if (typeof current !== "string" || !current.includes(String(oldText || ""))) {
          throw new Error("Pôvodný úsek sa v aktuálnej verzii nenašiel. Znova si prečítaj súbor.");
        }
        const proposal = buildCodeProposal({ path: cleanPath, summary, oldText: bounded(oldText, 6000), newText: bounded(newText, 6000) });
        await saveRecord("code-proposals", proposal);
        onActivity({
          stage: "proposed",
          target: cleanPath,
          detail: `Návrh pre ${cleanPath} čaká na schválenie.`,
          proposalId: proposal.id,
          oldText: proposal.oldText,
          newText: proposal.newText,
          summary: proposal.summary
        });
        return {
          proposalId: proposal.id,
          path: cleanPath,
          summary: proposal.summary,
          status: "pending-user-approval",
          message: "Návrh je uložený. Používateľ ho musí schváliť v časti Kód ARES."
        };
      }
    }
  ];
}
