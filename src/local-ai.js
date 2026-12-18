const MODEL_ID = "Qwen2.5-1.5B-Instruct-q4f16_1-MLC";
let engine = null;
let enginePromise = null;

export function getLocalModelStatus() {
  return { ready: Boolean(engine), loading: Boolean(enginePromise), modelId: MODEL_ID };
}

export async function loadLocalModel(onProgress = () => {}) {
  if (engine) return engine;
  if (enginePromise) return enginePromise;
  if (!navigator.gpu?.requestAdapter) {
    throw new Error("Tento prehliadač neposkytuje WebGPU. Skús aktuálny Chrome a spusti diagnostiku.");
  }
  enginePromise = (async () => {
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) throw new Error("Prehliadač nenašiel kompatibilný GPU adaptér.");
    onProgress({ progress: 0, text: "Načítavam lokálny AI runtime…" });
    const { CreateMLCEngine } = await import("https://esm.run/@mlc-ai/web-llm@0.2.89");
    const created = await CreateMLCEngine(MODEL_ID, {
      initProgressCallback: (report) => onProgress({
        progress: typeof report.progress === "number" ? report.progress : 0,
        text: report.text || "Pripravujem model…"
      })
    });
    engine = created;
    return engine;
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
