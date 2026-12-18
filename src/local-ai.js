let engine = null;
let enginePromise = null;
let runtimePromise = null;
let aiWorker = null;
let activeModelId = null;
let engineKind = null;
let gemmaConversation = null;
let gemmaTurnCount = 0;
let gemmaTools = [];
let lastGenerationStats = null;
let lastToolEvidence = [];
let generationCancelled = false;

const MODEL_F16 = "Qwen2.5-1.5B-Instruct-q4f16_1-MLC";
const MODEL_F32 = "Qwen2.5-1.5B-Instruct-q4f32_1-MLC";
const QWEN_KEY = "qwen-1.5b";
const GEMMA_KEY = "gemma-4-e2b-web";
const GEMMA_FILE = "gemma-4-e2b-web.litertlm";
const GEMMA_SIZE = 2008432640;
const GEMMA_URL = "https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm/resolve/73d35ec/gemma-4-E2B-it-web.litertlm";
const WEBLLM_URL = "https://esm.run/@mlc-ai/web-llm@0.2.89";
const LITERT_URL = "https://cdn.jsdelivr.net/npm/@litert-lm/core@0.21.0/+esm";
const GEMMA_RUNTIME_VERSION = "0.21.0";
const GEMMA_SHA256 = "3a08e8d94e23b814ae5414469c370c503813949acb8ceaa17e4ebf8a35af35b5";
const MAX_GEMMA_TURNS = 6;
const MODEL_STORAGE_DIR = "ares-models";
const MODEL_SELECTION_MIGRATION_KEY = "ares-gemma-main-migrated-v1";

export const GEMMA_RUNTIME_INFO = Object.freeze({
  version: GEMMA_RUNTIME_VERSION,
  artifactBytes: GEMMA_SIZE,
  sha256: GEMMA_SHA256,
  sourceRevision: "73d35ec"
});

let selectedModelKey = GEMMA_KEY;
try {
  const migrated = localStorage.getItem(MODEL_SELECTION_MIGRATION_KEY) === "1";
  if (!migrated) {
    localStorage.setItem("ares-selected-ai-model", GEMMA_KEY);
    localStorage.setItem(MODEL_SELECTION_MIGRATION_KEY, "1");
  } else {
    const stored = localStorage.getItem("ares-selected-ai-model");
    if (stored === QWEN_KEY || stored === GEMMA_KEY) selectedModelKey = stored;
  }
} catch {}

export const LOCAL_MODELS = [
  { key: GEMMA_KEY, name: "Gemma 4 E2B · hlavný asistent", runtime: "LiteRT-LM WebGPU", size: "2,01 GB", description: "Predvolený hlavný asistent ARES. Podporuje lokálne nástroje na čítanie projektov, poznámok a pamäte. Web SDK je stále v predbežnej verzii." },
  { key: QWEN_KEY, name: "Qwen2.5 · 1.5B · záložný model", runtime: "WebLLM", size: "približne 1,6–1,9 GB", description: "Záložný lokálny model, ak Gemma na zariadení nie je dostupná alebo sa nespustí." }
];

export function getSelectedModelKey() { return selectedModelKey; }

export function setGemmaTools(tools) {
  gemmaTools = Array.isArray(tools) ? tools : [];
}

export function summarizeGemmaToolEvidence(toolName, result, durationMs = 0) {
  const evidence = {
    name: String(toolName || "unknown"),
    success: true,
    durationMs: Math.max(0, Math.round(Number(durationMs) || 0))
  };
  if (toolName === "search_local_workspace") {
    const results = Array.isArray(result?.results) ? result.results : [];
    evidence.resultCount = results.length;
    evidence.records = results.slice(0, 4).map((record) => ({
      type: String(record?.type || "Lokálny záznam").slice(0, 48),
      title: String(record?.title || "Bez názvu").slice(0, 120)
    }));
  } else if (toolName === "propose_ares_code_patch") {
    evidence.path = String(result?.path || "").slice(0, 120);
    evidence.proposalId = String(result?.proposalId || "").slice(0, 80);
    evidence.status = String(result?.status || "unknown").slice(0, 48);
  } else if (toolName === "get_local_workspace_overview") {
    evidence.counts = {
      projects: Number(result?.projects || 0),
      notes: Number(result?.notes || 0),
      memories: Number(result?.memories || 0),
      experiences: Number(result?.experiences || 0)
    };
  }
  return evidence;
}

export function getLastGenerationStats() {
  return lastGenerationStats
    ? { ...lastGenerationStats, toolCalls: (lastGenerationStats.toolCalls || []).map((item) => ({
      ...item,
      counts: item.counts ? { ...item.counts } : undefined,
      records: Array.isArray(item.records) ? item.records.map((record) => ({ ...record })) : undefined
    })) }
    : null;
}

export function cancelLocalGeneration() {
  if (engineKind !== "litert") return false;
  generationCancelled = true;
  gemmaConversation?.cancel();
  return true;
}

export async function setSelectedModel(key) {
  if (key !== QWEN_KEY && key !== GEMMA_KEY) throw new Error("Vybraný AI model nie je podporovaný.");
  if (key === selectedModelKey) return;
  await unloadLocalModel();
  selectedModelKey = key;
  try { localStorage.setItem("ares-selected-ai-model", key); } catch {}
}

export function getLocalModelStatus() {
  return {
    ready: Boolean(engine),
    loading: Boolean(enginePromise),
    modelId: activeModelId || (selectedModelKey === GEMMA_KEY ? "Gemma 4 E2B Web" : MODEL_F16),
    modelKey: selectedModelKey
  };
}

function readableError(error, stage) {
  return new Error("ARES AI – " + stage + ". " + (error?.name || "Error") + ": " + (error?.message || String(error)));
}

async function getWebLLMRuntime() {
  if (!runtimePromise) {
    runtimePromise = import(WEBLLM_URL).catch((error) => {
      runtimePromise = null;
      throw error;
    });
  }
  return runtimePromise;
}

async function selectCompatibleQwenModel() {
  if (!navigator.gpu?.requestAdapter) throw new Error("WebGPU nie je dostupné. Otvor ARES v aktuálnom Chrome.");
  let adapter;
  try { adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" }); }
  catch (error) { throw readableError(error, "získanie GPU adaptéra zlyhalo"); }
  if (!adapter) throw new Error("Prehliadač nenašiel použiteľný GPU adaptér.");
  const supportsF16 = adapter.features?.has("shader-f16") === true;
  return {
    modelId: supportsF16 ? MODEL_F16 : MODEL_F32,
    message: supportsF16 ? "GPU podporuje shader-f16. Vyberám úspornejší model Q4…" : "GPU nepodporuje shader-f16. Vyberám kompatibilnejší model Q4…"
  };
}

async function getGemmaDirectory(create = false) {
  if (!navigator.storage?.getDirectory) throw new Error("Tento prehliadač nepodporuje OPFS. Gemma 4 sa nedá bezpečne uložiť.");
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(MODEL_STORAGE_DIR, { create });
}

async function getStoredGemmaFile() {
  try {
    const directory = await getGemmaDirectory(false);
    const handle = await directory.getFileHandle(GEMMA_FILE);
    const file = await handle.getFile();
    if (file.size !== GEMMA_SIZE) {
      await directory.removeEntry(GEMMA_FILE).catch(() => {});
      return null;
    }
    return file;
  } catch (error) {
    if (error?.name === "NotFoundError") return null;
    if (error?.message?.includes("OPFS")) throw error;
    return null;
  }
}

async function downloadGemmaFile(onProgress) {
  const existing = await getStoredGemmaFile();
  if (existing) {
    onProgress({ progress: 1, text: "Gemma 4 je už uložená v lokálnom úložisku." });
    return existing;
  }
  if (!navigator.onLine) throw new Error("Gemma 4 ešte nie je uložená. Prvé stiahnutie vyžaduje internet.");
  try { await navigator.storage?.persist?.(); } catch {}
  let estimate = null;
  try { estimate = await navigator.storage?.estimate?.(); } catch {}
  const freeBytes = Number(estimate?.quota) - Number(estimate?.usage || 0);
  const requiredBytes = Math.ceil(GEMMA_SIZE * 1.12);
  if (Number.isFinite(freeBytes) && freeBytes > 0 && freeBytes < requiredBytes) {
    throw new Error("Na Gemma 4 treba približne 2,2 GB voľného úložiska. Dostupné: " + (freeBytes / 1073741824).toFixed(2) + " GB.");
  }

  const directory = await getGemmaDirectory(true);
  const handle = await directory.getFileHandle(GEMMA_FILE, { create: true });
  const response = await fetch(GEMMA_URL, { cache: "no-store" });
  if (!response.ok || !response.body) throw new Error("Stiahnutie Gemma 4 zlyhalo (HTTP " + response.status + ").");
  const total = Number(response.headers.get("content-length")) || GEMMA_SIZE;
  const reader = response.body.getReader();
  const writable = await handle.createWritable({ keepExistingData: false });
  let received = 0;
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      await writable.write(result.value);
      received += result.value.byteLength;
      onProgress({
        progress: Math.min(0.99, received / total),
        text: "Sťahujem Gemma 4: " + (received / 1073741824).toFixed(2) + " / " + (total / 1073741824).toFixed(2) + " GB"
      });
    }
    await writable.close();
  } catch (error) {
    await reader.cancel().catch(() => {});
    await writable.abort().catch(() => {});
    await directory.removeEntry(GEMMA_FILE).catch(() => {});
    throw error;
  }
  const file = await handle.getFile();
  if (file.size !== GEMMA_SIZE) {
    await directory.removeEntry(GEMMA_FILE).catch(() => {});
    throw new Error("Stiahnutý súbor má nesprávnu veľkosť (" + file.size + " B). Skús stiahnutie znova.");
  }
  onProgress({ progress: 1, text: "Gemma 4 je uložená lokálne. Pripravujem WebGPU runtime…" });
  return file;
}

export async function checkLocalModelCache() {
  if (engine) return { available: true, cached: true, modelId: activeModelId, ready: true };
  try {
    if (selectedModelKey === GEMMA_KEY) {
      if (!navigator.gpu) throw new Error("Gemma 4 Web potrebuje WebGPU. Skontroluj aktuálny Chrome.");
      const file = await getStoredGemmaFile();
      return { available: true, cached: Boolean(file), modelId: "Gemma 4 E2B Web", ready: false };
    }
    const selected = await selectCompatibleQwenModel();
    activeModelId = selected.modelId;
    const { hasModelInCache } = await getWebLLMRuntime();
    return { available: true, cached: await hasModelInCache(activeModelId), modelId: activeModelId, ready: false };
  } catch (error) {
    throw readableError(error, "kontrola lokálnej cache zlyhala");
  }
}

export async function loadLocalModel(onProgress = () => {}) {
  if (engine) return engine;
  if (enginePromise) return enginePromise;
  enginePromise = (async () => {
    try {
      if (selectedModelKey === GEMMA_KEY) {
        if (!navigator.gpu) throw new Error("Gemma 4 Web potrebuje WebGPU. Otvor ARES v aktuálnom Chrome.");
        activeModelId = "Gemma 4 E2B Web · LiteRT-LM";
        onProgress({ progress: 0, text: "Kontrolujem lokálne úložisko Gemma 4…" });
        const file = await downloadGemmaFile(onProgress);
        onProgress({ progress: 1, text: "Načítavam LiteRT-LM a pripravujem model pre WebGPU…" });
        const { Engine } = await import(LITERT_URL);
        engine = await Engine.create({ model: file, maxNumTokens: 4096 });
        engineKind = "litert";
        gemmaConversation = null;
        gemmaTurnCount = 0;
        return engine;
      }

      const selected = await selectCompatibleQwenModel();
      activeModelId = selected.modelId;
      onProgress({ progress: 0, text: selected.message });
      onProgress({ progress: 0, text: "Načítavam AI runtime a kontrolujem lokálne uložené súbory…" });
      const { CreateWebWorkerMLCEngine } = await getWebLLMRuntime();
      onProgress({ progress: 0, text: "Načítavam model z lokálnej cache, ak je dostupný…" });
      aiWorker = new Worker(new URL("./ai-worker.js", import.meta.url), { type: "module", name: "ares-local-ai" });
      engine = await CreateWebWorkerMLCEngine(aiWorker, activeModelId, {
        logLevel: "WARN",
        initProgressCallback: (report) => onProgress({
          progress: typeof report.progress === "number" ? report.progress : 0,
          text: report.text || "Načítavam alebo sťahujem model…"
        })
      });
      engineKind = "webllm";
      return engine;
    } catch (error) {
      aiWorker?.terminate();
      aiWorker = null;
      engine = null;
      engineKind = null;
      gemmaConversation = null;
      throw readableError(error, "načítanie modelu " + (activeModelId || selectedModelKey) + " zlyhalo");
    }
  })();
  try { return await enginePromise; }
  finally { enginePromise = null; }
}

export function buildGemmaInitialMessages(messages) {
  const conversationMessages = messages.filter((message) => ["user", "assistant"].includes(message.role));
  let lastUserIndex = -1;
  for (let index = conversationMessages.length - 1; index >= 0; index -= 1) {
    if (conversationMessages[index].role === "user") {
      lastUserIndex = index;
      break;
    }
  }
  const previousMessages = lastUserIndex >= 0
    ? conversationMessages.slice(0, lastUserIndex)
    : conversationMessages;
  return previousMessages
    .slice(-4)
    .map((message) => ({ role: message.role, content: message.content }));
}

export async function resetLocalConversation() {
  const current = gemmaConversation;
  gemmaConversation = null;
  gemmaTurnCount = 0;
  try {
    await current?.close?.();
  } catch (error) {
    console.warn("ARES Gemma conversation cleanup failed:", error);
  }
}

export async function unloadLocalModel() {
  const current = engine;
  const kind = engineKind;
  await resetLocalConversation();
  engine = null;
  engineKind = null;
  activeModelId = null;
  if (kind === "litert" && current?.close) {
    await current.close();
  } else if (kind === "webllm") {
    try { await current?.unload?.(); }
    finally {
      aiWorker?.terminate();
      aiWorker = null;
    }
  }
}

async function generateGemmaReply(messages, onToken, onStatus = () => {}) {
  const lastUser = [...messages].reverse().find((message) => message.role === "user");
  if (!lastUser) return "";
  generationCancelled = false;
  lastGenerationStats = null;
  lastToolEvidence = [];
  if (!gemmaConversation) {
    const initialMessages = buildGemmaInitialMessages(messages);
    const { AutoToolChat } = await import(LITERT_URL);
    gemmaConversation = new AutoToolChat({
      engine,
      config: {
        systemMessage: messages.find((message) => message.role === "system")?.content || "",
        initialMessages,
        samplerConfig: { temperature: 0.3, p: 0.9, k: 40 },
        sessionConfig: { maxOutputTokens: 384 },
        enableConstrainedDecoding: true,
        filterChannelContentFromKvCache: true,
        prefillPrefaceOnInit: true
      },
      tools: gemmaTools.map((tool) => ({
        ...tool,
        execute: async (args) => {
          const toolStartedAt = performance.now();
          try {
            const result = await tool.execute(args);
            lastToolEvidence.push(summarizeGemmaToolEvidence(tool.name, result, performance.now() - toolStartedAt));
            return result;
          } catch (error) {
            lastToolEvidence.push({
              name: tool.name,
              success: false,
              durationMs: Math.max(0, Math.round(performance.now() - toolStartedAt)),
              errorType: error?.name || "Error"
            });
            throw error;
          }
        }
      })),
      recurringToolCallLimit: 3,
      onToolProgress: (event) => {
        if (event.status === "started") onStatus("ARES číta lokálne údaje: " + event.name);
        else if (event.status === "completed") onStatus("Lokálne údaje načítané.");
        else if (event.status === "error") onStatus("Lokálny nástroj zlyhal: " + event.error);
      }
    });
    gemmaTurnCount = 0;
  }

  if (generationCancelled) {
    await resetLocalConversation();
    generationCancelled = false;
    throw new DOMException("Generovanie bolo zastavené.", "AbortError");
  }

  const startedAt = performance.now();
  let firstTokenAt = null;
  let answer = "";
  let finishReason = null;
  let executorStats = null;
  try {
    const stream = gemmaConversation.sendMessageStream(lastUser.content);
    for await (const chunk of stream) {
      if (generationCancelled) break;
      for (const item of chunk.content || []) {
        if (item?.type === "text" && item.text) {
          if (firstTokenAt === null) firstTokenAt = performance.now();
          answer += item.text;
          onToken(answer);
        }
      }
      if (chunk.finish_reason) {
        finishReason = chunk.finish_reason;
        executorStats = chunk.executor_stats || null;
      }
    }
    if (generationCancelled) {
      await resetLocalConversation();
      generationCancelled = false;
      throw new DOMException("Generovanie bolo zastavené.", "AbortError");
    }
  } catch (error) {
    if (generationCancelled || error?.name === "AbortError") {
      await resetLocalConversation();
      generationCancelled = false;
      throw new DOMException("Generovanie bolo zastavené.", "AbortError");
    }
    await resetLocalConversation();
    throw error;
  }

  const finishedAt = performance.now();
  lastGenerationStats = {
    model: "Gemma 4 E2B",
    firstTokenMs: firstTokenAt === null ? null : Math.round(firstTokenAt - startedAt),
    totalMs: Math.round(finishedAt - startedAt),
    finishReason,
    executorStats,
    toolCalls: lastToolEvidence.map((item) => ({ ...item, counts: item.counts ? { ...item.counts } : undefined }))
  };
  gemmaTurnCount += 1;
  if (gemmaTurnCount >= MAX_GEMMA_TURNS) {
    await resetLocalConversation();
  }
  return answer.trim();
}

export async function generateLocalReply(messages, onToken = () => {}, onStatus = () => {}) {
  if (!engine) throw new Error("Najskôr načítaj lokálny AI model.");
  const systemMessages = messages.filter((message) => message.role === "system").slice(0, 1);
  const recentMessages = messages.filter((message) => message.role !== "system").slice(-4);
  const boundedMessages = [...systemMessages, ...recentMessages];
  if (engineKind !== "litert") {
    lastGenerationStats = null;
    lastToolEvidence = [];
  }
  try {
    if (engineKind === "litert") return await generateGemmaReply(boundedMessages, onToken, onStatus);
    const chunks = await engine.chat.completions.create({
      messages: boundedMessages,
      temperature: 0.25,
      top_p: 0.85,
      repetition_penalty: 1.08,
      max_tokens: 192,
      stream: true
    });
    let answer = "";
    for await (const chunk of chunks) {
      const content = chunk.choices?.[0]?.delta?.content;
      const token = typeof content === "string"
        ? content
        : Array.isArray(content)
          ? content.map((part) => typeof part === "string" ? part : part?.text || "").join("")
          : "";
      if (token) {
        answer += token;
        onToken(answer);
      }
    }
    if (!answer.trim() && typeof engine.getMessage === "function") {
      answer = await engine.getMessage();
      if (answer) onToken(answer);
    }
    return String(answer || "").trim();
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    throw readableError(error, "generovanie odpovede zlyhalo");
  }
}
