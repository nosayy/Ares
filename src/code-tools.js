import { EDITABLE_ARES_FILES, buildCodeProposal, isEditableAresPath } from "./code-workspace.js";

const bounded = (value, limit) => String(value || "").slice(0, limit);

export function createGemmaCodeTools({ listRecords, saveRecord, fetchSource }) {
  if (typeof listRecords !== "function" || typeof saveRecord !== "function" || typeof fetchSource !== "function") {
    throw new TypeError("ARES code tools require local storage and source readers.");
  }

  return [
    {
      name: "list_ares_source_files",
      description: "Vypíš povolené zdrojové súbory vlastného kódu ARES, ktoré môžeš analyzovať a navrhovať v nich malé opravy. Tento nástroj iba číta.",
      parameters: { type: "object", properties: {} },
      execute: async () => {
        const workingFiles = await listRecords("code-files");
        return {
          files: EDITABLE_ARES_FILES.map((file) => ({
            path: file.path,
            purpose: file.purpose,
            hasLocalChanges: workingFiles.some((item) => item.path === file.path)
          })),
          limitation: "Ide o obmedzený zoznam modulov. Aplikácia, úložisko, runtime a bezpečnostné hranice nie sú priamo editovateľné."
        };
      }
    },
    {
      name: "read_ares_source_file",
      description: "Prečítaj presný aktuálny obsah jedného povoleného zdrojového súboru ARES. Najprv si súbor prečítaj pred návrhom akejkoľvek zmeny. Obsah môže byť lokálna schválená pracovná verzia.",
      parameters: {
        type: "object",
        properties: { path: { type: "string", description: "Presná cesta zo zoznamu povolených súborov." } },
        required: ["path"]
      },
      execute: async ({ path }) => {
        if (!isEditableAresPath(path)) throw new Error("Čítanie tejto cesty nie je povolené.");
        const working = (await listRecords("code-files")).find((item) => item.path === path);
        const content = working?.content ?? await fetchSource(path);
        if (typeof content !== "string" || !content) throw new Error("Zdrojový súbor je prázdny alebo nedostupný.");
        if (content.length > 14000) throw new Error("Súbor je príliš veľký na bezpečné vloženie do kontextu. Vyžiadaj si menšiu relevantnú časť.");
        return { path, version: working ? "local-approved-working-copy" : "deployed-source", content };
      }
    },
    {
      name: "propose_ares_code_patch",
      description: "Vytvor návrh malej presnej zmeny v povolenom zdrojovom súbore ARES. Najprv použi read_ares_source_file. oldText musí presne a jedinečne zodpovedať existujúcemu úseku. Nástroj iba uloží čakajúci návrh; nikdy sám neupraví súbor ani nespustí kód. Použi minimálnu zmenu a zachovaj okolitú architektúru.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Presná cesta zo zoznamu povolených súborov." },
          summary: { type: "string", description: "Stručný dôvod a účel opravy." },
          oldText: { type: "string", description: "Presný pôvodný úsek zo súboru, najviac 6000 znakov." },
          newText: { type: "string", description: "Nahrádzajúci úsek kódu, najviac 6000 znakov." }
        },
        required: ["path", "summary", "oldText", "newText"]
      },
      execute: async ({ path, summary, oldText, newText }) => {
        if (!isEditableAresPath(path)) throw new Error("Tento súbor nie je povolený na úpravu.");
        const working = (await listRecords("code-files")).find((item) => item.path === path);
        const current = working?.content ?? await fetchSource(path);
        if (typeof current !== "string" || !current.includes(String(oldText || ""))) {
          throw new Error("Pôvodný úsek sa v aktuálnej verzii nenašiel. Znova si prečítaj súbor.");
        }
        const proposal = buildCodeProposal({ path, summary, oldText: bounded(oldText, 6000), newText: bounded(newText, 6000) });
        await saveRecord("code-proposals", proposal);
        return {
          proposalId: proposal.id,
          path,
          summary: proposal.summary,
          status: "pending-user-approval",
          message: "Návrh je uložený. Používateľ ho musí skontrolovať a schváliť v časti Kód ARES. Zatiaľ sa nezmenil žiadny zdrojový súbor."
        };
      }
    }
  ];
}
