import { rankRelevantRecords } from "./memory.js";
import { buildGemmaRule, isValidGemmaRule } from "./learning.js";

function boundedText(value, maxLength = 500) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function safeLimit(value, fallback = 4) {
  const parsed = Number(value);
  return Number.isInteger(parsed) ? Math.max(1, Math.min(5, parsed)) : fallback;
}

export function createGemmaTools({ listRecords, saveRecord, getWorkspaceCounts, onActivity = () => {}, onPreviewSandbox = null }) {
  if (typeof listRecords !== "function" || typeof getWorkspaceCounts !== "function") {
    throw new TypeError("Gemma workspace tools require local storage functions.");
  }

  const tools = [
    {
      name: "search_local_workspace",
      description: "Vyhľadaj lokálne projekty, poznámky, spomienky, web znalosti a overené skúsenosti/opravy v ARES.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Kľúčové slová na vyhľadanie."
          },
          limit: {
            type: "integer",
            description: "Počet výsledkov (1–5)."
          }
        },
        required: ["query"]
      },
      execute: async ({ query, limit } = {}) => {
        const cleanQuery = boundedText(query, 180);
        if (cleanQuery.length < 2) return { results: [], message: "Zadaj konkrétnejší výraz." };
        const [projects, notes, memories, experiences, knowledge] = await Promise.all([
          listRecords("projects"),
          listRecords("notes"),
          listRecords("memories"),
          listRecords("experiences"),
          listRecords("knowledge").catch(() => [])
        ]);
        const results = rankRelevantRecords(cleanQuery, { projects, notes, memories, experiences, knowledge }, safeLimit(limit))
          .map(({ record, kind, score }) => ({
            type: kind,
            id: boundedText(record.id, 100),
            title: boundedText(record.title, 120),
            description: ["Overená skúsenosť", "Opravená skúsenosť"].includes(kind)
              ? boundedText("Otázka: " + record.question + (record.originalAnswer ? " Pôvodná chybná odpoveď: " + record.originalAnswer : "") + " Potvrdená odpoveď: " + record.answer, 700)
              : kind === "Znalosť z internetu"
                ? boundedText((record.url ? "Zdroj: " + record.url + " · " : "") + (record.summary || record.description), 700)
                : boundedText(record.description, 700),
            updatedAt: Number(record.updatedAt || record.createdAt || 0),
            relevance: score
          }));
        return {
          results,
          message: results.length
            ? "Výsledky pochádzajú z lokálneho úložiska ARES."
            : "V lokálnom úložisku sa nenašiel relevantný záznam."
        };
      }
    },
    {
      name: "get_local_workspace_overview",
      description: "Zisti počet projektov, poznámok, spomienok, skúseností, znalostí a pravidiel v ARES.",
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
          knowledge: Number(counts.knowledge || 0),
          gemmaRules: Number(counts.gemmaRules || 0),
          storage: "local IndexedDB on this device"
        };
      }
    },
    {
      name: "list_gemma_behavior_rules",
      description: "Vypíš vlastné naučené pravidlá správania Gemmy (príručka chýb a herných postupov bez zmeny kódu ARES).",
      parameters: {
        type: "object",
        properties: {}
      },
      execute: async () => {
        const rules = await listRecords("gemma-rules").catch(() => []);
        const valid = rules.filter(isValidGemmaRule);
        return {
          active: valid.filter((r) => r.status === "active").map((r) => ({ id: r.id, title: r.title, rule: r.rule || r.description, trigger: r.trigger })),
          pending: valid.filter((r) => r.status === "pending").map((r) => ({ id: r.id, title: r.title, rule: r.rule || r.description }))
        };
      }
    }
  ];

  if (typeof saveRecord === "function") {
    tools.push(
      {
        name: "propose_gemma_behavior_rule",
        description: "Zapíš nové vlastné pravidlo správania alebo ponaučenie z chyby priamo do príručky Gemmy (nemení kód ARES; čaká na schválenie používateľom).",
        parameters: {
          type: "object",
          properties: {
            title: { type: "string", description: "Krátky názov pravidla (napr. Canvas DPR scaling)." },
            rule: { type: "string", description: "Presný postup alebo pravidlo, ktorým sa máš nabudúce riadiť." },
            trigger: { type: "string", description: "Voliteľne: pri akej úlohe pravidlo použiť." }
          },
          required: ["title", "rule"]
        },
        execute: async ({ title, rule, trigger = "" } = {}) => {
          onActivity({ stage: "gemma-rule", target: boundedText(title, 60), detail: `Zapisujem pravidlo Gemmy: ${boundedText(title, 60)}…` });
          const record = buildGemmaRule({ title, rule, trigger, source: "gemma-self-learned", status: "pending" });
          await saveRecord("gemma-rules", record);
          return {
            ruleId: record.id,
            title: record.title,
            status: "pending-user-approval",
            message: "Pravidlo bolo pridané do príručky Gemmy v časti Pamäť a učenie na schválenie."
          };
        }
      },
      {
        name: "create_or_update_project",
        description: "Vytvor alebo aktualizuj lokálny herný projekt (názov a herný dizajn dokument).",
        parameters: {
          type: "object",
          properties: {
            title: { type: "string", description: "Názov herného projektu." },
            description: { type: "string", description: "Herný koncept, žáner, hlavná slučka a ovládanie." }
          },
          required: ["title", "description"]
        },
        execute: async ({ title, description } = {}) => {
          const cleanTitle = boundedText(title, 90);
          const cleanDesc = String(description || "").trim().slice(0, 3000);
          if (cleanTitle.length < 2 || cleanDesc.length < 8) {
            throw new Error("Projekt potrebuje názov (min. 2 znaky) a popis (min. 8 znakov).");
          }
          onActivity({ stage: "workspace", target: cleanTitle, detail: `Ukladám herný projekt ${cleanTitle}…` });
          const existing = (await listRecords("projects")).find((p) => p.title?.toLowerCase() === cleanTitle.toLowerCase());
          const now = Date.now();
          const record = {
            id: existing?.id || crypto.randomUUID(),
            title: cleanTitle,
            description: cleanDesc,
            createdAt: existing?.createdAt || now,
            updatedAt: now
          };
          await saveRecord("projects", record);
          return { projectId: record.id, title: record.title, updated: Boolean(existing), message: "Projekt uložený v ARES." };
        }
      },
      {
        name: "save_game_note",
        description: "Ulož technickú poznámku alebo hernú mechaniku do lokálnych Poznámok.",
        parameters: {
          type: "object",
          properties: {
            title: { type: "string", description: "Názov poznámky." },
            content: { type: "string", description: "Obsah poznámky." }
          },
          required: ["title", "content"]
        },
        execute: async ({ title, content } = {}) => {
          const cleanTitle = boundedText(title, 90);
          const cleanBody = String(content || "").trim().slice(0, 3000);
          if (cleanTitle.length < 2 || cleanBody.length < 4) {
            throw new Error("Poznámka potrebuje názov a text.");
          }
          onActivity({ stage: "workspace", target: cleanTitle, detail: `Ukladám poznámku ${cleanTitle}…` });
          const now = Date.now();
          const record = {
            id: crypto.randomUUID(),
            title: cleanTitle,
            description: cleanBody,
            createdAt: now,
            updatedAt: now
          };
          await saveRecord("notes", record);
          return { noteId: record.id, title: record.title, message: "Poznámka uložená v ARES." };
        }
      }
    );
  }

  if (typeof onPreviewSandbox === "function") {
    tools.push({
      name: "preview_in_game_sandbox",
      description: "Načítaj hotový HTML5 Canvas kód hry priamo do živého Sandboxu ARES na okamžité hranie.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "Názov hry pre náhľad." },
          htmlCode: { type: "string", description: "Kompletný HTML5/JS kód hry pre sandbox." }
        },
        required: ["title", "htmlCode"]
      },
      execute: async ({ title, htmlCode } = {}) => {
        const cleanTitle = boundedText(title || "Hra od Gemmy", 80);
        const cleanCode = String(htmlCode || "").slice(0, 24000);
        if (cleanCode.trim().length < 20) throw new Error("Kód pre sandbox je príliš krátky.");
        onActivity({ stage: "sandbox", target: cleanTitle, detail: `Pripravujem hru „${cleanTitle}“ v Sandboxe…` });
        await onPreviewSandbox({ title: cleanTitle, htmlCode: cleanCode });
        return { title: cleanTitle, status: "loaded-in-sandbox", message: "Hra bola načítaná do Náhľadu hry (Sandbox)." };
      }
    });
  }

  return tools;
}
