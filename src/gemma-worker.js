const LITERT_URL = "https://cdn.jsdelivr.net/npm/@litert-lm/core@0.21.0/+esm";
const MODEL_STORAGE_DIR = "ares-models";

let runtimePromise = null;
let engine = null;
let conversation = null;
let turnCount = 0;
let activeConversationKey = "";
let activeCapabilities = {
  worker: true,
  vision: false,
  speculative: false,
  int8Kv: false,
  maxNumTokens: 4096
};
let currentCancelRequested = false;

const pendingToolCalls = new Map();
let nextToolCallSeq = 1;

async function getRuntime() {
  if (!runtimePromise) {
    runtimePromise = import(LITERT_URL).catch((err) => {
      runtimePromise = null;
      throw err;
    });
  }
  return runtimePromise;
}

async function openStoredModelFile(fileName, expectedSize) {
  if (!self.navigator?.storage?.getDirectory) {
    throw new Error("OPFS nie je dostupné v tomto Web Workeri.");
  }
  const root = await self.navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle(MODEL_STORAGE_DIR, { create: false });
  const handle = await dir.getFileHandle(fileName);
  const file = await handle.getFile();
  if (expectedSize && file.size !== expectedSize) {
    throw new Error(`Lokálny súbor modelu má neočakávanú veľkosť (${file.size} B).`);
  }
  return file;
}

async function createOptimizedEngine(runtime, file, { maxNumTokens = 4096, enableVision = true } = {}) {
  const { Engine, Backend, KvCacheType, ActivationDataType, SpeculativeDecodingMode } = runtime;
  const attempts = [];

  if (enableVision && Backend && KvCacheType && ActivationDataType && SpeculativeDecodingMode) {
    attempts.push({
      caps: { worker: true, vision: true, speculative: true, int8Kv: true, maxNumTokens },
      config: {
        model: file,
        backend: Backend.GPU,
        maxNumTokens,
        activationDataType: ActivationDataType.FLOAT16,
        kvCacheType: KvCacheType.INT8,
        visionBackend: Backend.GPU,
        maxVisionTokensPerImage: 280,
        maxNumImages: 2,
        speculativeDecodingConfig: { mode: SpeculativeDecodingMode.ADAPTIVE },
        identifyGpuWithWebGl: false
      }
    });
  }

  if (enableVision && Backend && ActivationDataType) {
    attempts.push({
      caps: { worker: true, vision: true, speculative: false, int8Kv: false, maxNumTokens },
      config: {
        model: file,
        backend: Backend.GPU,
        maxNumTokens,
        activationDataType: ActivationDataType.FLOAT16,
        visionBackend: Backend.GPU,
        maxVisionTokensPerImage: 280,
        maxNumImages: 2,
        identifyGpuWithWebGl: false
      }
    });
  }

  if (Backend && KvCacheType && ActivationDataType) {
    attempts.push({
      caps: { worker: true, vision: false, speculative: false, int8Kv: true, maxNumTokens },
      config: {
        model: file,
        backend: Backend.GPU,
        maxNumTokens,
        activationDataType: ActivationDataType.FLOAT16,
        kvCacheType: KvCacheType.INT8,
        identifyGpuWithWebGl: false
      }
    });
  }

  attempts.push({
    caps: { worker: true, vision: false, speculative: false, int8Kv: false, maxNumTokens: Math.min(4096, maxNumTokens) },
    config: {
      model: file,
      maxNumTokens: Math.min(4096, maxNumTokens),
      identifyGpuWithWebGl: false
    }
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
  throw lastError || new Error("LiteRT-LM Engine sa nepodarilo inicializovať.");
}

async function closeConversation() {
  const current = conversation;
  conversation = null;
  turnCount = 0;
  activeConversationKey = "";
  try {
    await current?.close?.();
  } catch {
    // Ignore close errors
  }
}

async function unloadEngine() {
  await closeConversation();
  const current = engine;
  engine = null;
  try {
    await current?.close?.();
  } catch {
    // Ignore close errors
  }
}

function requestToolExecution(requestId, name, args) {
  const callId = `tc-${nextToolCallSeq++}`;
  return new Promise((resolve, reject) => {
    pendingToolCalls.set(callId, { resolve, reject });
    self.postMessage({
      type: "tool-call",
      requestId,
      callId,
      name,
      args
    });
  });
}

function rejectAllPendingTools(reason) {
  for (const [, pending] of pendingToolCalls.entries()) {
    pending.reject(new Error(reason));
  }
  pendingToolCalls.clear();
}

async function handleInit(msg) {
  const { id, fileName, expectedSize, maxNumTokens = 4096, enableVision = true } = msg;
  if (!self.navigator?.gpu) {
    throw new Error("WebGPU nie je vo Web Workeri dostupné.");
  }
  await unloadEngine();
  const runtime = await getRuntime();
  const file = await openStoredModelFile(fileName, expectedSize);
  const { created, capabilities } = await createOptimizedEngine(runtime, file, { maxNumTokens, enableVision });
  engine = created;
  activeCapabilities = capabilities;
  self.postMessage({ type: "response", id, ok: true, result: { capabilities } });
}

async function handleGenerate(msg) {
  const {
    id,
    systemPrompt = "",
    initialMessages = [],
    userMessage,
    toolDefs = [],
    samplerConfig = {},
    sessionConfig = {},
    thinkingConfig = { enableThinking: false, thinkingTokenBudget: 0 },
    maxTurns = 8
  } = msg;

  if (!engine) throw new Error("Gemma worker engine nie je inicializovaný.");

  currentCancelRequested = false;
  const runtime = await getRuntime();
  const { AutoToolChat } = runtime;

  const normalizedSessionConfig = {
    ...sessionConfig,
    ...(activeCapabilities.vision ? { visionModalityEnabled: true } : {})
  };

  const convKey = JSON.stringify({
    tools: toolDefs.map((t) => t.name),
    maxOutputTokens: normalizedSessionConfig.maxOutputTokens || 384,
    temperature: samplerConfig.temperature ?? 0.3,
    vision: Boolean(normalizedSessionConfig.visionModalityEnabled)
  });

  if (conversation && activeConversationKey !== convKey) {
    await closeConversation();
  }

  if (!conversation) {
    const tools = toolDefs.map((def) => ({
      ...def,
      execute: async (args) => requestToolExecution(id, def.name, args)
    }));

    conversation = new AutoToolChat({
      engine,
      config: {
        systemMessage: systemPrompt,
        initialMessages,
        samplerConfig,
        sessionConfig: normalizedSessionConfig,
        enableConstrainedDecoding: tools.length > 0,
        filterChannelContentFromKvCache: true,
        prefillPrefaceOnInit: false,
        thinkingConfig
      },
      tools,
      recurringToolCallLimit: 6,
      onToolProgress: (event) => {
        self.postMessage({ type: "tool-progress", requestId: id, event });
      }
    });
    activeConversationKey = convKey;
    turnCount = 0;
  }

  const startedAt = performance.now();
  let firstTokenAt = null;
  let answer = "";
  let thought = "";
  let finishReason = null;
  let executorStats = null;

  try {
    const stream = conversation.sendMessageStream(userMessage, { thinkingConfig });
    for await (const chunk of stream) {
      if (currentCancelRequested) break;

      if (chunk?.channels?.thought) {
        const thoughtDelta = String(chunk.channels.thought);
        thought += thoughtDelta;
        self.postMessage({ type: "thought", requestId: id, thought });
      }

      for (const item of chunk?.content || []) {
        if (item?.type === "thought" && item.text) {
          thought += item.text;
          self.postMessage({ type: "thought", requestId: id, thought });
        } else if (item?.type === "text" && item.text) {
          if (firstTokenAt === null) firstTokenAt = performance.now();
          answer += item.text;
          self.postMessage({ type: "token", requestId: id, text: answer });
        }
      }

      if (chunk?.finish_reason) {
        finishReason = chunk.finish_reason;
        executorStats = chunk.executor_stats || null;
      }
    }

    if (currentCancelRequested) {
      await closeConversation();
      rejectAllPendingTools("Generovanie bolo zastavené.");
      const abortErr = new Error("Generovanie bolo zastavené.");
      abortErr.name = "AbortError";
      throw abortErr;
    }

    const finishedAt = performance.now();
    turnCount += 1;
    if (turnCount >= maxTurns) {
      await closeConversation();
    }

    self.postMessage({
      type: "response",
      id,
      ok: true,
      result: {
        answer: answer.trim(),
        thought: thought.trim(),
        firstTokenMs: firstTokenAt === null ? null : Math.round(firstTokenAt - startedAt),
        totalMs: Math.round(finishedAt - startedAt),
        finishReason,
        executorStats
      }
    });
  } catch (error) {
    await closeConversation();
    rejectAllPendingTools(error?.message || "Chyba generovania");
    throw error;
  }
}

self.onmessage = async (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== "object") return;

  if (msg.type === "tool-result") {
    const pending = pendingToolCalls.get(msg.callId);
    if (pending) {
      pendingToolCalls.delete(msg.callId);
      if (msg.ok) pending.resolve(msg.result);
      else pending.reject(new Error(msg.error || "Nástroj zlyhal."));
    }
    return;
  }

  if (msg.type === "cancel") {
    currentCancelRequested = true;
    try {
      conversation?.cancel?.();
    } catch {
      // Ignore cancel error
    }
    rejectAllPendingTools("Generovanie bolo zastavené.");
    return;
  }

  try {
    if (msg.type === "init") {
      await handleInit(msg);
    } else if (msg.type === "generate") {
      await handleGenerate(msg);
    } else if (msg.type === "reset") {
      await closeConversation();
      self.postMessage({ type: "response", id: msg.id, ok: true, result: true });
    } else if (msg.type === "unload") {
      await unloadEngine();
      self.postMessage({ type: "response", id: msg.id, ok: true, result: true });
    }
  } catch (error) {
    self.postMessage({
      type: "response",
      id: msg.id,
      ok: false,
      errorName: error?.name || "Error",
      error: error?.message || String(error)
    });
  }
};
