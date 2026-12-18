import { buildWebKnowledgeRecord } from "./learning.js";

export async function searchWebTopics(query) {
  const params = new URLSearchParams({ q: String(query || "").trim() });
  const response = await fetch(`/api/web/search?${params}`);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Vyhľadávanie na internete zlyhalo.");
  return data.results || [];
}

export async function fetchReadableWebPage(url) {
  const response = await fetch("/api/web/fetch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Načítanie webovej stránky zlyhalo.");
  return data;
}

export function createGemmaWebTools({ saveRecord, onActivity = () => {} }) {
  return [
    {
      name: "search_web_knowledge",
      description: "Vyhľadaj verejné články, dokumentáciu alebo repozitáre na internete k zadanej téme.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Vyhľadávací dopyt k téme vývoja hier alebo programovania." }
        },
        required: ["query"]
      },
      execute: async ({ query } = {}) => {
        onActivity({ stage: "web-search", target: query, detail: `Hľadám na internete: ${query}…` });
        const results = await searchWebTopics(query);
        return {
          query,
          results: results.slice(0, 5).map((item) => ({
            source: item.source,
            title: item.title,
            snippet: item.snippet,
            url: item.url
          }))
        };
      }
    },
    {
      name: "learn_from_web_url",
      description: "Načítaj verejnú webovú stránku (URL) a ulož poznatky do znalostnej pamäte ARES.",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", description: "Verejná HTTPS adresa stránky." },
          topic: { type: "string", description: "Voliteľná téma alebo kategória." }
        },
        required: ["url"]
      },
      execute: async ({ url, topic = "" } = {}) => {
        onActivity({ stage: "web-learn", target: url, detail: `Učím sa zo stránky ${url}…` });
        const page = await fetchReadableWebPage(url);
        const record = buildWebKnowledgeRecord({
          url: page.url,
          title: page.title,
          summary: page.summary,
          content: page.content,
          topic,
          id: crypto.randomUUID()
        });
        await saveRecord("knowledge", record);
        return {
          status: "learned",
          id: record.id,
          url: record.url,
          title: record.title,
          summary: record.summary,
          excerpt: record.description.slice(0, 1400)
        };
      }
    }
  ];
}
