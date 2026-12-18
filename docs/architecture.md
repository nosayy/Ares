# ARES architecture

## Product shape
ARES is a free, Android-first, offline-first PWA built with HTML, CSS and native JavaScript modules. The first release is a local workspace and chat interface; autonomous game development tools are a later milestone.

## Runtime layers
1. **Presentation** — `index.html` and `styles.css`; Slovak, mobile-first chat, projects, notes, memory, model and settings views.
2. **Application orchestration** — `src/app.js`; navigation, local workspace workflows, explicit memory commands and model interaction.
3. **Memory domain** — `src/memory.js`; deterministic Slovak command parsing, diacritic normalization and lightweight lexical relevance ranking, independently testable in Node.
4. **Local persistence** — `src/storage.js`; IndexedDB schema version 3.
5. **Inference adapters** — `src/local-ai.js`; Qwen2.5 1.5B Q4 through WebLLM in `src/ai-worker.js`, plus an opt-in experimental Gemma 4 E2B WebGPU adapter through LiteRT-LM.
6. **Device diagnostics** — `src/device-capabilities.js` and `src/resource-monitor.js`; report browser-exposed capabilities and estimates without fabricating system-wide CPU/GPU usage.
7. **Offline application shell** — `service-worker.js`; versioned cache for same-origin application assets.

## Local data ownership
IndexedDB is the source of truth for:
- `projects` — user-created game projects.
- `notes` — user-created notes.
- `memories` — user-controlled long-term memory records.
- `ai-conversations` — the most recent eight user/assistant messages.

The v3 schema adds the `memories` store without deleting existing project, note or conversation stores. Memory records are created from the user's explicit “Zapamätaj si…” chat command or through the memory editor. They can be edited or deleted. Clearing chat history does not delete long-term memories.

ARES requests persistent browser storage when the Storage API supports it. The browser may deny the request; users can still clear site data, and this is not a backup. Export/restore remains a required future feature.

## Context retrieval
Before normal generation, ARES searches local memory, project and note titles/descriptions using Slovak diacritic normalization, simple word-prefix matching for common inflection changes and lightweight keyword scoring. Memory records receive a higher relevance weight. At most four short excerpts are added to the current user prompt; the full workspace and complete history are never sent on every turn. Parser and ranking behavior have direct Node unit assertions in the smoke suite.

This is lexical retrieval, not semantic/vector search. The model must treat memory as user-provided context, not source code or independently verified truth. Conflicting memories should be surfaced rather than silently reconciled.

## Inference behavior
- Qwen2.5 1.5B Q4 via WebLLM is the default. Generation runs in a dedicated Web Worker and uses a conservative 192-token output cap.
- Gemma 4 E2B Web is opt-in and experimental. The 2,008,432,640-byte web artifact is pinned to a specific Hugging Face revision and stored in OPFS. Its file size is checked after download and when reopening it.
- LiteRT-LM JavaScript v0.18.0 is intentionally pinned because its tagged README documents the `Engine.create({ model, mainExecutorSettings })`, conversation preface and streaming APIs used by this adapter. Newer releases must be compatibility-tested before upgrading.
- Both model adapters receive the system prompt and at most the latest four user/assistant messages, even though up to eight messages are stored for restoration. Gemma conversation state is explicitly disposed and recreated after four generated turns so its internal context does not grow without bound. Clearing chat also disposes its conversation state.
- Switching models unloads the previous inference adapter before selecting another.

## Offline and platform limits
The PWA shell and IndexedDB data are local. Model weights may be cached locally, but the inference runtimes are currently imported from CDNs. Therefore a cached model does not guarantee that first-time runtime initialization will work offline. Full offline inference requires bundling/caching and testing the runtime and all required support assets.

WebGPU availability does not guarantee acceptable performance, low heat or adequate memory on the POCO X7 Pro. The browser does not expose reliable system-wide CPU/GPU utilization, exact model VRAM or thermal sensor readings. These must not be invented.

## Current limitations
- No semantic embedding search or automatic model-based memory extraction.
- No source-code indexing or direct access to project files.
- No agent planner/executor, file editing, test execution, game editor, build pipeline or GitHub integration.
- No cloud sync.
- No verified POCO X7 Pro benchmark or Android offline-runtime test yet.
- Browser storage is not a backup; export and restore are still required.

## Decision gate
Keep Qwen as the default until actual-device tests compare cold start, time to first token, tokens/second, response quality in Slovak, memory pressure, stability, battery and heat. Do not select a model or promise NPU access from RAM specifications alone.
