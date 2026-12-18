let engine = null;
let enginePromise = null;
let activeModelId = null;

const MODEL_F16 = "Qwen2.5-1.5B-Instruct-q4f16_1-MLC";
const MODEL_F32 = "Qwen2.5-1.5B-Instruct-q4f32_1-MLC";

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

export async function loadLocalModel(onProgress = () => {}) {
  if (engine) return engine;
  if (enginePromise) return enginePromise;

  if (!navigator.gpu?.requestAdapter) {
    throw new Error("WebGPU nie je dostupné. Otvor ARES v aktuálnom Chrome, nie v internom prehliadači inej aplikácie.");
  }

  enginePromise = (async () => {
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
    activeModelId = supportsF16 ? MODEL_F16 : MODEL_F32;
    onProgress({
      progress: 0,
      text: supportsF16
        ? "GPU podporuje shader-f16. Vyberám úspornejší model Q4…"
        : "GPU nepodporuje shader-f16. Vyberám kompatibilnejší model Q4…"
    });

    try {
      onProgress({ progress: 0, text: "Načítavam AI runtime…" });
      const { CreateMLCEngine } = await import("https://esm.run/@mlc-ai/web-llm@0.2.89");
      onProgress({ progress: 0, text: "Pripájam modelové súbory…" });

      const created = await CreateMLCEngine(activeModelId, {
        logLevel: "WARN",
        initProgressCallback: (report) => onProgress({
          progress: typeof report.progress === "number" ? report.progress : 0,
          text: report.text || "Sťahujem a pripravujem model…"
        })
      });
      engine = created;
      return engine;
    } catch (error) {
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
  const chunks = await engine.chat.completions.create({
    messages,
    temperature: 0.6,
    max_tokens: 700,
    stream: true
  });
  let answer = "";
  for await (const chunk of chunks) {
    const token = chunk.choices?.[0]?.delta?.content || "";
    if (token) {
      answer += token;
      onToken(answer);
    }
  }
  return answer.trim();
}
