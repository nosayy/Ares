let engine = null;
let enginePromise = null;
let runtimePromise = null;
let aiWorker = null;
let activeModelId = null;

const MODEL_F16 = "Qwen2.5-1.5B-Instruct-q4f16_1-MLC";
const MODEL_F32 = "Qwen2.5-1.5B-Instruct-q4f32_1-MLC";
const RUNTIME_URL = "https://esm.run/@mlc-ai/web-llm@0.2.89";

export function getLocalModelStatus() {
  return {
    ready: Boolean(engine),
    loading: Boolean(enginePromise),
    modelId: activeModelId || MODEL_F16
  };
}

function readableError(error, stage) {
  const message = error?.message || String(error);
  const name = error?.name || "Error";
  return new Error(`ARES AI – ${stage}. ${name}: ${message}`);
}

async function getRuntime() {
  if (!runtimePromise) {
    runtimePromise = import(RUNTIME_URL).catch((error) => {
      runtimePromise = null;
      throw error;
    });
  }
  return runtimePromise;
}

async function selectCompatibleModel() {
  if (!navigator.gpu?.requestAdapter) {
    throw new Error("WebGPU nie je dostupné. Otvor ARES v aktuálnom Chrome, nie v internom prehliadači inej aplikácie.");
  }
  let adapter;
  try {
    adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  } catch (error) {
    throw readableError(error, "získanie GPU adaptéra zlyhalo");
  }
  if (!adapter) {
    throw new Error("Prehliadač nenašiel použiteľný GPU adaptér. Skontroluj aktualizáciu Chrome a podporu WebGPU.");
  }
  const supportsF16 = adapter.features?.has("shader-f16") === true;
  return {
    modelId: supportsF16 ? MODEL_F16 : MODEL_F32,
    message: supportsF16
      ? "GPU podporuje shader-f16. Vyberám úspornejší model Q4…"
      : "GPU nepodporuje shader-f16. Vyberám kompatibilnejší model Q4…"
  };
}

// Checks WebLLM's persistent cache for the large model weights.
// Small runtime/config/tokenizer files may still need to be fetched separately.
export async function checkLocalModelCache() {
  if (engine) {
    return { available: true, cached: true, modelId: activeModelId, ready: true };
  }
  try {
    const selected = await selectCompatibleModel();
    activeModelId = selected.modelId;
    const { hasModelInCache } = await getRuntime();
    const cached = await hasModelInCache(activeModelId);
    return { available: true, cached, modelId: activeModelId, ready: false };
  } catch (error) {
    throw readableError(error, "kontrola lokálnej cache zlyhala");
  }
}

export async function loadLocalModel(onProgress = () => {}) {
  if (engine) return engine;
  if (enginePromise) return enginePromise;

  enginePromise = (async () => {
    const selected = await selectCompatibleModel();
    activeModelId = selected.modelId;
    onProgress({ progress: 0, text: selected.message });

    try {
      onProgress({ progress: 0, text: "Načítavam AI runtime a kontrolujem lokálne uložené súbory…" });
      const { CreateWebWorkerMLCEngine } = await getRuntime();
      onProgress({ progress: 0, text: "Načítavam model z lokálnej cache, ak je dostupný…" });

      aiWorker = new Worker(new URL("./ai-worker.js", import.meta.url), { type: "module", name: "ares-local-ai" });
      const created = await CreateWebWorkerMLCEngine(aiWorker, activeModelId, {
        logLevel: "WARN",
        initProgressCallback: (report) => onProgress({
          progress: typeof report.progress === "number" ? report.progress : 0,
          text: report.text || "Načítavam alebo sťahujem model…"
        })
      });
      engine = created;
      return engine;
    } catch (error) {
      aiWorker?.terminate();
      aiWorker = null;
      throw readableError(error, `načítanie modelu ${activeModelId} zlyhalo`);
    }
  })();

  try {
    return await enginePromise;
  } finally {
    enginePromise = null;
  }
}

export async function generateLocalReply(messages, onToken = () => {}) {
  if (!engine) throw new Error("Najskôr načítaj lokálny AI model.");
  try {
    const chunks = await engine.chat.completions.create({
      messages,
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

    // Some browser/GPU combinations may finish the stream without exposing
    // the assembled text in delta chunks. Ask WebLLM for its final message.
    if (!answer.trim() && typeof engine.getMessage === "function") {
      answer = await engine.getMessage();
      if (answer) onToken(answer);
    }
    return String(answer || "").trim();
  } catch (error) {
    throw readableError(error, "generovanie odpovede zlyhalo");
  }
}
