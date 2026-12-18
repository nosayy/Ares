# ARES architecture

## Product shape
ARES is a free, Android-first, offline-first PWA built with HTML, CSS and native JavaScript modules. The first release is a local workspace and chat interface; autonomous game development tools are a later milestone.

## Runtime layers
1. **Presentation** — `index.html` and `styles.css`; Slovak, mobile-first chat, projects, notes, memory, model and settings views.
2. **Application orchestration** — `src/app.js`; navigation, local workspace workflows, explicit memory commands and model interaction.
3. **Memory domain** — `src/memory.js`; deterministic Slovak command parsing, diacritic normalization and lightweight lexical relevance ranking, independently testable in Node.
4. **Local persistence** — `src/storage.js`; IndexedDB schema version 3.
5. **Inference adapters** — `src/local-ai.js`; Gemma 4 E2B is the default main assistant via LiteRT-LM 0.21.0/WebGPU; Qwen2.5 1.5B Q4 remains the WebLLM worker-based fallback.
6. **Gemma workspace tools** — `src/gemma-tools.js`; read-only, bounded search of local projects/notes/memories and local workspace counts, exposed through LiteRT-LM `AutoToolChat` with at most three tool rounds.
7. **Device diagnostics** — `src/device-capabilities.js` and `src/resource-monitor.js`; report browser-exposed capabilities and estimates without fabricating system-wide CPU/GPU usage.
8. **Offline application shell** — `service-worker.js`; versioned cache for same-origin application assets.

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
Gemma 4 E2B is the intended main assistant; Qwen remains the selectable fallback. Compare cold start, time to first token, generation latency, Slovak quality, tool-call reliability, memory pressure, stability, battery and heat on the actual POCO X7 Pro before declaring the new path device-verified. Do not promise NPU access from RAM specifications alone.


## Main local assistant: Gemma 4 E2B
- Default model selection migrates existing installations to Gemma once; a later explicit user selection of Qwen is preserved.
- Model weights are the Hugging Face web artifact pinned to revision `73d35ec`, size `2,008,432,640` bytes, SHA-256 `3a08e8d94e23b814ae5414469c370c503813949acb8ceaa17e4ebf8a35af35b5`. The app currently verifies exact size and uses an immutable revision URL; it records but does not yet stream-verify the SHA-256 digest.
- LiteRT-LM JS runtime is pinned to `0.21.0`; API uses `Engine.create({ model: File, maxNumTokens: 4096 })`, `AutoToolChat`, `sendMessageStream`, and `close()`.
- Generation budget: max 384 output tokens, sampling temperature 0.3, top-p 0.9, top-k 40. Conversation context is rebuilt after six user turns using at most the last four user/assistant messages.
- Read-only tools: `search_local_workspace` and `get_local_workspace_overview`. Tool execution is capped at three rounds; no file writes, code execution, publishing or network access are exposed to Gemma.
- Local project context is retrieved by lexical search; this is not yet semantic/vector retrieval.
- The web SDK is still an early preview and supports text-in/text-out on WebGPU. The runtime is CDN-loaded, so offline startup is not guaranteed. Actual POCO X7 Pro performance, memory pressure, thermal behavior and tool-call reliability must be measured on-device.
- First-token and total generation latency are measured in the app. A user-triggered stop action cancels Gemma generation and resets the tool-chat session for safe recovery. Browser APIs cannot reliably report device temperature or total system CPU/GPU utilization.
