let engine = null;
let enginePromise = null;
let runtimePromise = null;
let aiWorker = null;
let gemmaWorker = null;
let activeModelId = null;
let engineKind = null; // "litert-worker" | "litert-main" | "webllm"
let gemmaConversation = null;
let gemmaTurnCount = 0;
let gemmaActiveConvKey = "";
let gemmaTools = [];
let lastGenerationStats = null;
let lastToolEvidence = [];
let generationCancelled = false;
let activeWorkerRequest = null;
let workerRequestSeq = 1;
const workerPendingRequests = new Map();

let gemmaCapabilities = {
  worker: false,
  vision: false,
  speculative: false,
  int8Kv: false,
  maxNumTokens: 4096
};

const MODEL_F16 = "Qwen2.5-1.5B-Instruct-q4f16_1-MLC";
const MODEL_F32 = "Qwen2.5-1.5B-Instruct-q4f32_1-MLC";
const QWEN_KEY = "qwen-1.5b";
const GEMMA_E2B_KEY = "gemma-4-e2b-web";
const GEMMA_E4B_KEY = "gemma-4-e4b-web";
const WEBLLM_URL = "https://esm.run/@mlc-ai/web-llm@0.2.89";
const LITERT_URL = "https://cdn.jsdelivr.net/npm/@litert-lm/core@0.21.0/+esm";
const GEMMA_RUNTIME_VERSION = "0.21.0";
const MAX_GEMMA_TURNS = 8;
const MODEL_STORAGE_DIR = "ares-models";
const MODEL_SELECTION_MIGRATION_KEY = "ares-gemma-main-migrated-v1";

const GEMMA_SPECS = Object.freeze({
  [GEMMA_E2B_KEY]: {
    key: GEMMA_E2B_KEY,
    label: "Gemma 4 E2B Web",
    runtimeLabel: "Gemma 4 E2B · WebGPU Worker",
    fileName: "gemma-4-e2b-web.litertlm",
    size: 2008432640,
    sizeLabel: "2,01 GB",
    url: "https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm/resolve/73d35ec/gemma-4-E2B-it-web.litertlm"
  },
  [GEMMA_E4B_KEY]: {
    key: GEMMA_E4B_KEY,
    label: "Gemma 4 E4B Pro Web",
    runtimeLabel: "Gemma 4 E4B · 2026 Pro Worker",
    fileName: "gemma-4-e4b-web.litertlm",
    size: 2969059328,
    sizeLabel: "2,97 GB",
    url: "https://huggingface.co/litert-community/gemma-4-E4B-it-litert-lm/resolve/main/gemma-4-E4B-it-web.litertlm"
  }
});

export const GEMMA_RUNTIME_INFO = Object.freeze({
  version: GEMMA_RUNTIME_VERSION,
  artifactBytes: GEMMA_SPECS[GEMMA_E2B_KEY].size,
  sha256: "3a08e8d94e23b814ae5414469c370c503813949acb8ceaa17e4ebf8a35af35b5",
  sourceRevision: "73d35ec"
});

export function isGemmaModelKey(key = selectedModelKey) {
  return key === GEMMA_E2B_KEY || key === GEMMA_E4B_KEY;
}

let selectedModelKey = GEMMA_E2B_KEY;
try {
  const migrated = typeof localStorage !== "undefined" && localStorage.getItem(MODEL_SELECTION_MIGRATION_KEY) === "1";
  if (!migrated && typeof localStorage !== "undefined") {
    localStorage.setItem("ares-selected-ai-model", GEMMA_E2B_KEY);
    localStorage.setItem(MODEL_SELECTION_MIGRATION_KEY, "1");
  } else if (typeof localStorage !== "undefined") {
    const stored = localStorage.getItem("ares-selected-ai-model");
    if (stored === QWEN_KEY || isGemmaModelKey(stored)) selectedModelKey = stored;
  }
} catch {}

export const LOCAL_MODELS = [
  {
    key: GEMMA_E2B_KEY,
    name: "Gemma 4 E2B · Rýchly mobil (2026)",
    runtime: "LiteRT-LM WebGPU Worker",
    size: "2,01 GB",
    description: "Rýchly multimodálny mozog (text + obrázky + nástroje) optimalizovaný pre plynulý beh na mobile vo Web Workeri bez zásekov."
  },
  {
    key: GEMMA_E4B_KEY,
    name: "Gemma 4 E4B · 2026 Pro (kód a hry)",
    runtime: "LiteRT-LM WebGPU Worker",
    size: "2,97 GB",
    description: "Silnejší 2026 mozog pre zložité herné mechaniky, čistý kód a hlboké uvažovanie. Odporúčané pre mobily s 8+ GB RAM (napr. POCO X7 Pro)."
  },
  {
    key: QWEN_KEY,
    name: "Qwen2.5 · 1.5B · záložný model",
    runtime: "WebLLM",
    size: "približne 1,6–1,9 GB",
    description: "Záložný lokálny model, ak Gemma na zariadení nie je dostupná alebo sa nespustí."
  }
];

export const AI_PERFORMANCE_PROFILES = {
  eco: {
    key: "eco",
    label: "Turbo · okamžité písanie (0 myšlienok, 256 tok.)",
    gemmaTokens: 256,
    qwenTokens: 144,
    temperature: 0.25,
    enableThinking: false,
    thinkingBudget: 0
  },
  balanced: {
    key: "balanced",
    label: "Vyvážený · 2026 (krátke uvažovanie, 512 tok.)",
    gemmaTokens: 512,
    qwenTokens: 220,
    temperature: 0.3,
    enableThinking: true,
    thinkingBudget: 80
  },
  deep: {
    key: "deep",
    label: "Hlboký reasoning · hry a kód (240 myšlienok, 960 tok.)",
    gemmaTokens: 960,
    qwenTokens: 320,
    temperature: 0.35,
    enableThinking: true,
    thinkingBudget: 240
  }
};

let selectedProfileKey = "balanced";
try {
  if (typeof localStorage !== "undefined") {
    const storedProfile = localStorage.getItem("ares-ai-profile");
    if (storedProfile && AI_PERFORMANCE_PROFILES[storedProfile]) selectedProfileKey = storedProfile;
  }
} catch {}

export function getSelectedModelKey() { return selectedModelKey; }
export function getPerformanceProfileKey() { return selectedProfileKey; }
export function getGemmaCapabilities() { return { ...gemmaCapabilities }; }

export async function setPerformanceProfileKey(key) {
  if (!AI_PERFORMANCE_PROFILES[key]) throw new Error("Neplatný výkonnostný profil.");
  if (key === selectedProfileKey) return;
  selectedProfileKey = key;
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem("ares-ai-profile", key);
  } catch {}
  await resetLocalConversation();
}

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
  } else if (toolName === "read_ares_source_file" || toolName === "github_read_file") {
    evidence.path = String(result?.path || "").slice(0, 120);
  } else if (toolName === "list_ares_source_files") {
    evidence.resultCount = Array.isArray(result?.files) ? result.files.length : 0;
  } else if (toolName === "github_list_repo_files") {
    evidence.path = String(result?.repo || "").slice(0, 120);
    evidence.resultCount = Array.isArray(result?.files) ? result.files.length : Number(result?.totalMatching || 0);
  } else if (toolName === "search_web_knowledge") {
    evidence.path = String(result?.query || "").slice(0, 120);
    evidence.resultCount = Array.isArray(result?.results) ? result.results.length : 0;
  } else if (toolName === "propose_ares_code_patch" || toolName === "github_propose_file_edit" || toolName === "github_create_file_proposal") {
    evidence.path = String(result?.path || "").slice(0, 120);
    evidence.proposalId = String(result?.proposalId || "").slice(0, 80);
    evidence.status = String(result?.status || "unknown").slice(0, 48);
  } else if (toolName === "propose_gemma_behavior_rule") {
    evidence.path = String(result?.title || "").slice(0, 120);
    evidence.status = String(result?.status || "pending-user-approval").slice(0, 48);
  } else if (toolName === "list_gemma_behavior_rules") {
    evidence.resultCount = (Array.isArray(result?.active) ? result.active.length : 0) + (Array.isArray(result?.pending) ? result.pending.length : 0);
  } else if (toolName === "preview_in_game_sandbox" || toolName === "create_or_update_project" || toolName === "save_game_note") {
    evidence.path = String(result?.title || "").slice(0, 120);
    evidence.status = String(result?.status || "saved").slice(0, 48);
  } else if (toolName === "learn_from_web_url") {
    evidence.path = String(result?.url || "").slice(0, 160);
    evidence.status = String(result?.status || "learned").slice(0, 48);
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
    ? {
      ...lastGenerationStats,
      toolCalls: (lastGenerationStats.toolCalls || []).map((item) => ({
        ...item,
        counts: item.counts ? { ...item.counts } : undefined,
        records: Array.isArray(item.records) ? item.records.map((record) => ({ ...record })) : undefined
      }))
    }
    : null;
}

export function cancelLocalGeneration() {
  if (engineKind === "litert-worker" && gemmaWorker) {
    generationCancelled = true;
    gemmaWorker.postMessage({ type: "cancel" });
    return true;
  }
  if (engineKind === "litert-main") {
    generationCancelled = true;
    gemmaConversation?.cancel?.();
    return true;
  }
  return false;
}

export async function setSelectedModel(key) {
  if (key !== QWEN_KEY && !isGemmaModelKey(key)) throw new Error("Vybraný AI model nie je podporovaný.");
  if (key === selectedModelKey) return;
  await unloadLocalModel();
  selectedModelKey = key;
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem("ares-selected-ai-model", key);
  } catch {}
}

export function getLocalModelStatus() {
  const spec = GEMMA_SPECS[selectedModelKey];
  return {
    ready: Boolean(engine || engineKind === "litert-worker"),
    loading: Boolean(enginePromise),
    modelId: activeModelId || (spec ? spec.label : MODEL_F16),
    modelKey: selectedModelKey,
    capabilities: { ...gemmaCapabilities }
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

async function getStoredGemmaFile(spec) {
  try {
    const directory = await getGemmaDirectory(false);
    const handle = await directory.getFileHandle(spec.fileName);
    const file = await handle.getFile();
    if (file.size !== spec.size) {
      await directory.removeEntry(spec.fileName).catch(() => {});
      return null;
    }
    return file;
  } catch (error) {
    if (error?.name === "NotFoundError") return null;
    if (error?.message?.includes("OPFS")) throw error;
    return null;
  }
}

async function downloadGemmaFile(spec, onProgress) {
  const existing = await getStoredGemmaFile(spec);
  if (existing) {
    onProgress({ progress: 1, text: `${spec.label} je už uložený v lokálnom úložisku.` });
    return existing;
  }
  if (!navigator.onLine) throw new Error(`${spec.label} ešte nie je uložený. Prvé stiahnutie vyžaduje internet.`);
  try { await navigator.storage?.persist?.(); } catch {}
  let estimate = null;
  try { estimate = await navigator.storage?.estimate?.(); } catch {}
  const freeBytes = Number(estimate?.quota) - Number(estimate?.usage || 0);
  const requiredBytes = Math.ceil(spec.size * 1.1);
  if (Number.isFinite(freeBytes) && freeBytes > 0 && freeBytes < requiredBytes) {
    throw new Error(`Na ${spec.label} treba približne ${(requiredBytes / 1073741824).toFixed(2)} GB voľného miesta. Dostupné: ${(freeBytes / 1073741824).toFixed(2)} GB.`);
  }

  const directory = await getGemmaDirectory(true);
  const handle = await directory.getFileHandle(spec.fileName, { create: true });
  const response = await fetch(spec.url, { cache: "no-store" });
  if (!response.ok || !response.body) throw new Error(`Stiahnutie ${spec.label} zlyhalo (HTTP ${response.status}).`);
  const total = Number(response.headers.get("content-length")) || spec.size;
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
        text: `Sťahujem ${spec.label}: ${(received / 1073741824).toFixed(2)} / ${(total / 1073741824).toFixed(2)} GB`
      });
    }
    await writable.close();
  } catch (error) {
    await reader.cancel().catch(() => {});
    await writable.abort().catch(() => {});
    await directory.removeEntry(spec.fileName).catch(() => {});
    throw error;
  }
  const file = await handle.getFile();
  if (file.size !== spec.size) {
    await directory.removeEntry(spec.fileName).catch(() => {});
    throw new Error(`Stiahnutý súbor má nesprávnu veľkosť (${file.size} B). Skús stiahnutie znova.`);
  }
  onProgress({ progress: 1, text: `${spec.label} uložený lokálne. Pripravujem WebGPU Worker…` });
  return file;
}

export async function checkLocalModelCache() {
  if (engine || engineKind === "litert-worker") {
    return { available: true, cached: true, modelId: activeModelId, ready: true };
  }
  try {
    if (isGemmaModelKey(selectedModelKey)) {
      if (!navigator.gpu) throw new Error("Gemma 4 Web potrebuje WebGPU. Skontroluj aktuálny Chrome.");
      const spec = GEMMA_SPECS[selectedModelKey];
      const file = await getStoredGemmaFile(spec);
      return { available: true, cached: Boolean(file), modelId: spec.label, ready: false };
    }
    const selected = await selectCompatibleQwenModel();
    activeModelId = selected.modelId;
    const { hasModelInCache } = await getWebLLMRuntime();
    return { available: true, cached: await hasModelInCache(activeModelId), modelId: activeModelId, ready: false };
  } catch (error) {
    throw readableError(error, "kontrola lokálnej cache zlyhala");
  }
}

function getPreferredContextTokens() {
  const mem = typeof navigator !== "undefined" ? Number(navigator.deviceMemory || 0) : 0;
  return mem >= 6 ? 6144 : 4096;
}

function destroyGemmaWorker(reason = "Worker bol ukončený.") {
  for (const [, req] of workerPendingRequests.entries()) {
    req.reject(new Error(reason));
  }
  workerPendingRequests.clear();
  activeWorkerRequest = null;
  if (gemmaWorker) {
    gemmaWorker.terminate();
    gemmaWorker = null;
  }
}

function attachGemmaWorkerHandlers(worker) {
  worker.onmessage = async (event) => {
    const msg = event.data;
    if (!msg || typeof msg !== "object") return;

    if (msg.type === "token" && activeWorkerRequest?.id === msg.requestId) {
      if (activeWorkerRequest.firstTokenAt === null) {
        activeWorkerRequest.firstTokenAt = performance.now();
      }
      activeWorkerRequest.onToken?.(msg.text || "");
      return;
    }

    if (msg.type === "thought" && activeWorkerRequest?.id === msg.requestId) {
      activeWorkerRequest.onThought?.(msg.thought || "");
      return;
    }

    if (msg.type === "tool-progress" && activeWorkerRequest?.id === msg.requestId) {
      const ev = msg.event;
      if (ev?.status === "started") activeWorkerRequest.onStatus?.("Gemma používa nástroj: " + ev.name);
      else if (ev?.status === "completed") activeWorkerRequest.onStatus?.("Nástroj dokončil krok.");
      else if (ev?.status === "error") activeWorkerRequest.onStatus?.("Nástroj zlyhal: " + ev.error);
      return;
    }

    if (msg.type === "tool-call") {
      const tool = gemmaTools.find((t) => t.name === msg.name);
      const startedAt = performance.now();
      if (!tool) {
        const errorMsg = `Neznámy nástroj: ${msg.name}`;
        lastToolEvidence.push({
          name: msg.name,
          success: false,
          durationMs: 0,
          errorType: "NotFoundError",
          errorMessage: errorMsg
        });
        worker.postMessage({ type: "tool-result", callId: msg.callId, ok: false, error: errorMsg });
        return;
      }
      try {
        const result = await tool.execute(msg.args || {});
        lastToolEvidence.push(summarizeGemmaToolEvidence(tool.name, result, performance.now() - startedAt));
        worker.postMessage({ type: "tool-result", callId: msg.callId, ok: true, result });
      } catch (error) {
        const errText = String(error?.message || error || "Chyba nástroja").slice(0, 140);
        lastToolEvidence.push({
          name: tool.name,
          success: false,
          durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
          errorType: error?.name || "Error",
          errorMessage: errText
        });
        worker.postMessage({ type: "tool-result", callId: msg.callId, ok: false, error: errText });
      }
      return;
    }

    if (msg.type === "response") {
      const pending = workerPendingRequests.get(msg.id);
      if (!pending) return;
      workerPendingRequests.delete(msg.id);
      if (activeWorkerRequest?.id === msg.id) activeWorkerRequest = null;
      if (msg.ok) {
        pending.resolve(msg.result);
      } else {
        const err = new Error(msg.error || "Chyba Gemma workera");
        if (msg.errorName === "AbortError") err.name = "AbortError";
        pending.reject(err);
      }
    }
  };

  worker.onerror = (event) => {
    destroyGemmaWorker(event?.message || "Gemma Web Worker spadol.");
  };
}

function callGemmaWorker(payload, streamHooks = null, transferables = []) {
  if (!gemmaWorker) return Promise.reject(new Error("Gemma worker nie je spustený."));
  const id = `gw-${workerRequestSeq++}`;
  return new Promise((resolve, reject) => {
    workerPendingRequests.set(id, { resolve, reject });
    if (streamHooks) {
      activeWorkerRequest = { id, firstTokenAt: null, ...streamHooks };
    }
    gemmaWorker.postMessage({ ...payload, id }, transferables);
  });
}

async function createOptimizedMainThreadEngine(file, { maxNumTokens = 4096, enableVision = true } = {}) {
  const runtime = await import(LITERT_URL);
  const { Engine, Backend, KvCacheType, ActivationDataType, SpeculativeDecodingMode } = runtime;
  const attempts = [];
  if (enableVision && Backend && KvCacheType && ActivationDataType && SpeculativeDecodingMode) {
    attempts.push({
      caps: { worker: false, vision: true, speculative: true, int8Kv: true, maxNumTokens },
      config: {
        model: file,
        backend: Backend.GPU,
        maxNumTokens,
        activationDataType: ActivationDataType.FLOAT16,
        kvCacheType: KvCacheType.INT8,
        visionBackend: Backend.GPU,
        maxVisionTokensPerImage: 280,
        maxNumImages: 2,
        speculativeDecodingConfig: { mode: SpeculativeDecodingMode.ADAPTIVE }
      }
    });
  }
  if (enableVision && Backend && ActivationDataType) {
    attempts.push({
      caps: { worker: false, vision: true, speculative: false, int8Kv: false, maxNumTokens },
      config: {
        model: file,
        backend: Backend.GPU,
        maxNumTokens,
        activationDataType: ActivationDataType.FLOAT16,
        visionBackend: Backend.GPU,
        maxVisionTokensPerImage: 280,
        maxNumImages: 2
      }
    });
  }
  attempts.push({
    caps: { worker: false, vision: false, speculative: false, int8Kv: false, maxNumTokens: Math.min(4096, maxNumTokens) },
    config: { model: file, maxNumTokens: Math.min(4096, maxNumTokens) }
  });

  let lastError = null;
  for (const attempt of attempts) {
    try {
      const created = await Engine.create(attempt.config);
      return { created, capabilities: attempt.caps };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error("Gemma Engine sa nepodarilo inicializovať.");
}

export async function loadLocalModel(onProgress = () => {}) {
  if (engine || engineKind === "litert-worker") return engine || true;
  if (enginePromise) return enginePromise;
  enginePromise = (async () => {
    try {
      if (isGemmaModelKey(selectedModelKey)) {
        if (!navigator.gpu) throw new Error("Gemma 4 Web potrebuje WebGPU. Otvor ARES v aktuálnom Chrome.");
        const spec = GEMMA_SPECS[selectedModelKey];
        const maxNumTokens = getPreferredContextTokens();
        activeModelId = spec.runtimeLabel;
        onProgress({ progress: 0, text: `Kontrolujem lokálne úložisko ${spec.label}…` });
        const file = await downloadGemmaFile(spec, onProgress);

        if (typeof Worker === "function") {
          onProgress({ progress: 1, text: "Štartujem izolovaný Web Worker (nulové záseky UI)…" });
          try {
            const worker = new Worker(new URL("./gemma-worker.js", import.meta.url), {
              type: "module",
              name: "ares-gemma-worker"
            });
            attachGemmaWorkerHandlers(worker);
            gemmaWorker = worker;
            const initRes = await callGemmaWorker({
              type: "init",
              fileName: spec.fileName,
              expectedSize: spec.size,
              maxNumTokens,
              enableVision: true
            });
            gemmaCapabilities = { ...initRes.capabilities, worker: true };
            engineKind = "litert-worker";
            gemmaConversation = null;
            gemmaTurnCount = 0;
            return true;
          } catch (workerError) {
            console.warn("ARES Gemma Worker fallback to main thread:", workerError);
            destroyGemmaWorker("Worker init failed");
          }
        }

        onProgress({ progress: 1, text: "Pripravujem LiteRT-LM WebGPU na hlavnom vlákne…" });
        const { created, capabilities } = await createOptimizedMainThreadEngine(file, { maxNumTokens, enableVision: true });
        engine = created;
        gemmaCapabilities = capabilities;
        engineKind = "litert-main";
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
      gemmaCapabilities = { worker: true, vision: false, speculative: false, int8Kv: false, maxNumTokens: 4096 };
      engineKind = "webllm";
      return engine;
    } catch (error) {
      destroyGemmaWorker("Load failed");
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
  gemmaTurnCount = 0;
  gemmaActiveConvKey = "";
  if (engineKind === "litert-worker" && gemmaWorker) {
    await callGemmaWorker({ type: "reset" }).catch(() => {});
    return;
  }
  const current = gemmaConversation;
  gemmaConversation = null;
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
  gemmaCapabilities = { worker: false, vision: false, speculative: false, int8Kv: false, maxNumTokens: 4096 };

  if (kind === "litert-worker" && gemmaWorker) {
    await callGemmaWorker({ type: "unload" }).catch(() => {});
    destroyGemmaWorker("Unloaded");
  } else if (kind === "litert-main" && current?.close) {
    await current.close();
  } else if (kind === "webllm") {
    try { await current?.unload?.(); }
    finally {
      aiWorker?.terminate();
      aiWorker = null;
    }
  }
}

function resolveTurnThinkingConfig(profile, thinkingMode = "auto") {
  if (thinkingMode === "fast") {
    return { enableThinking: false, thinkingTokenBudget: 0 };
  }
  if (thinkingMode === "think") {
    return { enableThinking: true, thinkingTokenBudget: Math.max(160, profile.thinkingBudget || 160) };
  }
  return {
    enableThinking: Boolean(profile.enableThinking),
    thinkingTokenBudget: Number(profile.thinkingBudget || 0)
  };
}

function filterToolsForTurn(allowedToolNames) {
  if (allowedToolNames === null || allowedToolNames === undefined) return gemmaTools;
  if (!Array.isArray(allowedToolNames) || !allowedToolNames.length) return [];
  const allowSet = new Set(allowedToolNames);
  return gemmaTools.filter((tool) => allowSet.has(tool.name));
}

function buildUserMessagePayload(lastUserContent, imageAttachment) {
  if (!imageAttachment?.data || !gemmaCapabilities.vision) {
    return { userMessage: lastUserContent, transferables: [] };
  }
  const bytes = imageAttachment.data instanceof Uint8Array
    ? imageAttachment.data
    : new Uint8Array(imageAttachment.data);
  return {
    userMessage: {
      role: "user",
      content: [
        { type: "image", data: bytes },
        { type: "text", text: String(lastUserContent || "") }
      ]
    },
    transferables: [bytes.buffer]
  };
}

async function generateGemmaWorkerReply(messages, onToken, onStatus, options) {
  const lastUser = [...messages].reverse().find((message) => message.role === "user");
  if (!lastUser) return "";

  const profile = AI_PERFORMANCE_PROFILES[selectedProfileKey] || AI_PERFORMANCE_PROFILES.balanced;
  const thinkingConfig = resolveTurnThinkingConfig(profile, options?.thinkingMode);
  const selectedTools = filterToolsForTurn(options?.allowedToolNames);
  const toolDefs = selectedTools.map(({ name, description, parameters }) => ({ name, description, parameters }));
  const systemPrompt = messages.find((message) => message.role === "system")?.content || "";
  const initialMessages = buildGemmaInitialMessages(messages);
  const { userMessage, transferables } = buildUserMessagePayload(lastUser.content, options?.imageAttachment);

  const res = await callGemmaWorker({
    type: "generate",
    systemPrompt,
    initialMessages,
    userMessage,
    toolDefs,
    samplerConfig: { temperature: profile.temperature, p: 0.9, k: 40 },
    sessionConfig: { maxOutputTokens: profile.gemmaTokens },
    thinkingConfig,
    maxTurns: MAX_GEMMA_TURNS
  }, {
    onToken,
    onThought: options?.onThought,
    onStatus
  }, transferables);

  lastGenerationStats = {
    model: GEMMA_SPECS[selectedModelKey]?.label || "Gemma 4",
    workerMode: true,
    visionUsed: Boolean(options?.imageAttachment?.data && gemmaCapabilities.vision),
    thinkingEnabled: Boolean(thinkingConfig.enableThinking),
    thought: res.thought || "",
    firstTokenMs: res.firstTokenMs,
    totalMs: res.totalMs,
    finishReason: res.finishReason,
    executorStats: res.executorStats,
    toolCalls: lastToolEvidence.map((item) => ({ ...item, counts: item.counts ? { ...item.counts } : undefined }))
  };
  return res.answer || "";
}

async function generateGemmaMainReply(messages, onToken, onStatus, options) {
  const lastUser = [...messages].reverse().find((message) => message.role === "user");
  if (!lastUser) return "";

  const profile = AI_PERFORMANCE_PROFILES[selectedProfileKey] || AI_PERFORMANCE_PROFILES.balanced;
  const thinkingConfig = resolveTurnThinkingConfig(profile, options?.thinkingMode);
  const selectedTools = filterToolsForTurn(options?.allowedToolNames);
  const convKey = JSON.stringify({
    tools: selectedTools.map((t) => t.name),
    maxOutputTokens: profile.gemmaTokens,
    temperature: profile.temperature
  });

  if (gemmaConversation && gemmaActiveConvKey !== convKey) {
    await resetLocalConversation();
  }

  if (!gemmaConversation) {
    const initialMessages = buildGemmaInitialMessages(messages);
    const { AutoToolChat } = await import(LITERT_URL);
    gemmaConversation = new AutoToolChat({
      engine,
      config: {
        systemMessage: messages.find((message) => message.role === "system")?.content || "",
        initialMessages,
        samplerConfig: { temperature: profile.temperature, p: 0.9, k: 40 },
        sessionConfig: {
          maxOutputTokens: profile.gemmaTokens,
          ...(gemmaCapabilities.vision ? { visionModalityEnabled: true } : {})
        },
        enableConstrainedDecoding: selectedTools.length > 0,
        filterChannelContentFromKvCache: true,
        prefillPrefaceOnInit: false,
        thinkingConfig
      },
      tools: selectedTools.map((tool) => ({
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
              errorType: error?.name || "Error",
              errorMessage: String(error?.message || error || "Chyba nástroja").slice(0, 140)
            });
            throw error;
          }
        }
      })),
      recurringToolCallLimit: 6,
      onToolProgress: (event) => {
        if (event.status === "started") onStatus("Gemma používa nástroj: " + event.name);
        else if (event.status === "completed") onStatus("Nástroj dokončil krok.");
        else if (event.status === "error") onStatus("Nástroj zlyhal: " + event.error);
      }
    });
    gemmaActiveConvKey = convKey;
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
  let thought = "";
  let finishReason = null;
  let executorStats = null;
  const { userMessage } = buildUserMessagePayload(lastUser.content, options?.imageAttachment);

  try {
    const stream = gemmaConversation.sendMessageStream(userMessage, { thinkingConfig });
    for await (const chunk of stream) {
      if (generationCancelled) break;
      if (chunk?.channels?.thought) {
        thought += String(chunk.channels.thought);
        options?.onThought?.(thought);
      }
      for (const item of chunk.content || []) {
        if (item?.type === "thought" && item.text) {
          thought += item.text;
          options?.onThought?.(thought);
        } else if (item?.type === "text" && item.text) {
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
    model: GEMMA_SPECS[selectedModelKey]?.label || "Gemma 4",
    workerMode: false,
    visionUsed: Boolean(options?.imageAttachment?.data && gemmaCapabilities.vision),
    thinkingEnabled: Boolean(thinkingConfig.enableThinking),
    thought: thought.trim(),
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

export async function generateLocalReply(messages, onToken = () => {}, onStatus = () => {}, options = {}) {
  if (!engine && engineKind !== "litert-worker") throw new Error("Najskôr načítaj lokálny AI model.");
  const systemMessages = messages.filter((message) => message.role === "system").slice(0, 1);
  const recentMessages = messages.filter((message) => message.role !== "system").slice(-4);
  const boundedMessages = [...systemMessages, ...recentMessages];

  generationCancelled = false;
  lastGenerationStats = null;
  lastToolEvidence = [];

  try {
    if (engineKind === "litert-worker") {
      return await generateGemmaWorkerReply(boundedMessages, onToken, onStatus, options);
    }
    if (engineKind === "litert-main") {
      return await generateGemmaMainReply(boundedMessages, onToken, onStatus, options);
    }
    const profile = AI_PERFORMANCE_PROFILES[selectedProfileKey] || AI_PERFORMANCE_PROFILES.balanced;
    const chunks = await engine.chat.completions.create({
      messages: boundedMessages,
      temperature: 0.25,
      top_p: 0.85,
      repetition_penalty: 1.08,
      max_tokens: profile.qwenTokens,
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

export async function runLocalAIBenchmark() {
  if (!engine && engineKind !== "litert-worker") throw new Error("Najskôr spusti lokálny AI model.");
  const startedAt = performance.now();
  let firstTokenAt = null;
  const prompt = "V jednej krátkej vete po slovensky vysvetli, na čo slúži delta time v 2D hre.";
  const output = await generateLocalReply(
    [
      { role: "system", content: "Odpovedaj po slovensky stručne a vecne." },
      { role: "user", content: prompt }
    ],
    () => {
      if (firstTokenAt === null) firstTokenAt = performance.now();
    },
    () => {},
    { allowedToolNames: [], thinkingMode: "fast" }
  );
  const totalMs = Math.max(1, Math.round(performance.now() - startedAt));
  const ttftMs = firstTokenAt === null ? totalMs : Math.round(firstTokenAt - startedAt);
  const chars = output.length;
  const estTokens = Math.max(1, Math.round(chars / 4));
  const genSeconds = Math.max(0.05, (totalMs - ttftMs) / 1000);
  return {
    modelId: activeModelId || selectedModelKey,
    profile: selectedProfileKey,
    ttftMs,
    totalMs,
    chars,
    estTokensPerSec: Number((estTokens / genSeconds).toFixed(1)),
    sample: output.slice(0, 220)
  };
}
