import { rankRelevantRecords } from "./memory.js";

function boundedText(value, maxLength = 500) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function safeLimit(value, fallback = 4) {
  const parsed = Number(value);
  return Number.isInteger(parsed) ? Math.max(1, Math.min(5, parsed)) : fallback;
}

export function createGemmaTools({ listRecords, getWorkspaceCounts }) {
  if (typeof listRecords !== "function" || typeof getWorkspaceCounts !== "function") {
    throw new TypeError("Gemma workspace tools require local storage functions.");
  }

  return [
    {
      name: "search_local_workspace",
      description: "Vyhľadaj relevantné používateľom uložené projekty, poznámky, spomienky a používateľom potvrdené skúsenosti v lokálnom ARES. Opravené skúsenosti sú používateľom potvrdené opravy a majú prednosť pred bežnými schválenými príkladmi. Stále skontroluj, či platia pre aktuálnu úlohu. Nástroj iba číta lokálne dáta a nič nemení.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Konkrétne slovenské alebo anglické kľúčové slová na vyhľadanie."
          },
          limit: {
            type: "integer",
            description: "Počet výsledkov od 1 do 5. Predvolené sú 4."
          }
        },
        required: ["query"]
      },
      execute: async ({ query, limit }) => {
        const cleanQuery = boundedText(query, 180);
        if (cleanQuery.length < 2) return { results: [], message: "Zadaj konkrétnejší výraz." };
        const [projects, notes, memories, experiences] = await Promise.all([
          listRecords("projects"),
          listRecords("notes"),
          listRecords("memories"),
          listRecords("experiences")
        ]);
        const results = rankRelevantRecords(cleanQuery, { projects, notes, memories, experiences }, safeLimit(limit))
          .map(({ record, kind, score }) => ({
            type: kind,
            id: boundedText(record.id, 100),
            title: boundedText(record.title, 120),
            description: ["Overená skúsenosť", "Opravená skúsenosť"].includes(kind)
              ? boundedText("Otázka: " + record.question + (record.originalAnswer ? " Pôvodná chybná odpoveď: " + record.originalAnswer : "") + " Potvrdená odpoveď: " + record.answer, 700)
              : boundedText(record.description, 700),
            updatedAt: Number(record.updatedAt || record.createdAt || 0),
            relevance: score
          }));
        return {
          results,
          message: results.length
            ? "Výsledky pochádzajú z lokálneho úložiska ARES. Použi iba informácie, ktoré sú v nich uvedené."
            : "V lokálnom úložisku sa nenašiel relevantný záznam."
        };
      }
    },
    {
      name: "get_local_workspace_overview",
      description: "Zisti počet lokálnych projektov, poznámok, spomienok a používateľom schválených skúseností v ARES. Použi pri otázkach, čo je v ARES uložené alebo koľko záznamov používateľ má. Nástroj iba číta lokálne dáta.",
      parameters: {
        type: "object",
        properties: {}
      },
      execute: async () => {
        const counts = await getWorkspaceCounts();
        return {
          projects: Number(counts.projects || 0),
          notes: Number(counts.notes || 0),
          memories: Number(counts.memories || 0),
          experiences: Number(counts.experiences || 0),
          storage: "local IndexedDB on this device"
        };
      }
    }
  ];
}
