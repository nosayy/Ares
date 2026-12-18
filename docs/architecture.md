# ARES architecture (initial)

## Product shape
ARES is a mobile-first web application built with HTML, CSS and native JavaScript modules. The first deliverable is an installable PWA. Its offline workspace must remain useful without a model or network connection.

## Runtime layers
1. **Presentation** — `index.html` and `styles.css`; responsive studio navigation and views.
2. **Application orchestration** — `src/app.js`; navigation, form workflows, rendering and service-worker registration.
3. **Local persistence** — `src/storage.js`; IndexedDB stores for projects and notes.
4. **Device capability checks** — `src/device-capabilities.js`; feature detection only, not a model benchmark.
5. **Offline application shell** — `service-worker.js`; versioned cache for same-origin app assets.
6. **Future local inference adapter** — not implemented yet. Must be selected after actual-device benchmark and kept behind a replaceable interface.

## Data ownership
- IndexedDB is the source of truth for local projects and notes.
- IndexedDB v2 adds one local `ai-conversations` record for the recent chat; it is bounded to the latest eight user/assistant messages and can be explicitly cleared.
- Before each prompt, ARES performs lightweight Slovak-aware keyword retrieval over project and note titles/descriptions and injects at most three matching records. This is local lexical retrieval, not semantic embeddings or source-code access.
- The service-worker Cache API stores application resources only; it is not the user-data database.
- Network state is informational and does not gate local workspace operations.
- No cloud sync is implemented. A future sync layer must be explicit, conflict-aware and opt-in.
- Conversation history and workspace recall remain on-device in IndexedDB; model prompts receive only a small relevant excerpt, not the entire workspace.

## Local AI decision gate
Do not select a model or inference runtime from RAM specifications alone. Benchmark browser WebGPU/WASM and a native Android option on the target POCO X7 Pro. Record model format/quantization, download size, cold start, tokens per second, peak memory if measurable, thermal behavior, battery impact, crash/recovery and context limits. Keep model files outside Git.

## Current limitations
- Initial local project/notes workspace only.
- No model, agent execution engine, GitHub integration, game editor, export/build pipeline or cloud sync yet.
- Google Fonts are optional decoration; the app shell and data workflow must remain functional if external fonts are unavailable.
- The first implementation needs live verification on the target Android device and an offline reload test before it can be called verified.

## Local model adapters
- `src/local-ai.js` is the replaceable local inference boundary. The default adapter is WebLLM + Qwen2.5 1.5B Q4, isolated in `src/ai-worker.js`.
- An opt-in experimental adapter uses LiteRT-LM JS + Gemma 4 E2B WebGPU. The model file is stored only in the browser's origin-private OPFS directory (`ares-models`), never in the repository. Downloading requires an explicit user click, a network connection and sufficient storage.
- The LiteRT-LM browser SDK is an early preview. Its web model/runtime compatibility and POCO performance must be verified before changing the default.
- Model selection is local to the browser. The previous Qwen cache is preserved when the user selects Gemma; model switching unloads the active runtime first.
