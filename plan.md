# ARES Project Plan

## Project goal
Build ARES as a free, Android-first local AI game-development studio with an installable offline-first PWA and a local AI runtime selected by real device benchmarks.

## Target device
- POCO X7 Pro · 12 GB RAM · Android
- User workflow must not require a PC or local development-tool installation.

## Non-negotiable requirements
- Required cost: 0 €; no mandatory paid API, server or subscription.
- HTML, CSS and JavaScript frontend.
- Local project data; no cloud sync without explicit opt-in.
- Benchmark AI runtime/model on the actual device before selection.
- Long-running agent work needs checkpoints, retries, cancellation and evidence.
- Never claim unverified tests as passing.
- Direct commits to GitHub main are preferred.

## Current milestone
**M4 — User-controlled long-term memory (CI passed; Android verification pending)**

## Completed
- [x] Create repository, README and source-of-truth plan.
- [x] Document initial architecture and security boundaries.
- [x] Build responsive Slovak mobile-first studio shell and navigation.
- [x] Add installable PWA manifest and original SVG app mark.
- [x] Add versioned service-worker app-shell caching.
- [x] Add IndexedDB persistence for projects and notes.
- [x] Add browser capability diagnostics for WebGPU, WebGL2, WASM, workers and storage.
- [x] Remove external font dependency from the offline app shell.
- [x] Add dependency-free Node 24 smoke checker and GitHub Actions validation workflow.

## Completed since the first PWA release
- [x] Add an explicit local AI screen with opt-in model download and progress feedback.
- [x] Integrate WebLLM through its browser runtime and Qwen2.5 1.5B Q4 test model.
- [x] Select Q4F16 or Q4F32 model variant according to the GPU's `shader-f16` support.
- [x] Improve model initialization errors so the failing stage and browser/runtime message are visible.
- [x] Add local chat with streaming responses and Slovak game-development system guidance.
- [x] Keep AI disabled until WebGPU and the model runtime initialize successfully.
- [x] Check WebLLM persistent cache for the device-compatible model variant before startup; show a dedicated launch action when model weights are already stored.
- [x] Allow cached-model startup while offline, subject to browser availability of the WebLLM runtime and small support files.

## Next priorities
1. **Verify on POCO X7 Pro:** test v1-to-v3 IndexedDB migration, memory save/edit/delete, explicit “Zapamätaj si…” commands, chat restore/clear and model responses with retrieved memory.
3. **Offline verification:** the PWA shell and data are local, but model runtimes are imported from CDNs; test airplane-mode startup and then bundle/cache all runtime dependencies if needed.
4. **Semantic retrieval:** benchmark a small local embedding model only after lexical memory retrieval is proven useful and its extra RAM/battery cost is measured.
5. **Agent foundation:** define tool permissions, project workspace boundaries, resumable task state and evidence journal.
6. **Studio workflows and GitHub integration:** game design, architecture, code editing, QA, visual review and safe repository actions.

## Critical blockers and limitations
- The PWA shell is deployed on GitHub Pages; actual Android installation and offline behavior still require device verification.
- The local AI runtime, persistent model-cache detection and new long-term memory have not yet been verified on the target phone. The cache check confirms model weights, but runtime dependencies are still loaded from CDNs and offline inference is not guaranteed. No agent executor, game editor, GitHub integration, cloud sync or APK build pipeline exists yet.
- 12 GB RAM does not guarantee a model will fit or run acceptably.
- Browser storage can be cleared; backup/export is required before relying on ARES for important work.
- Never place tokens, credentials or model binaries in the public repository.

- [x] Make the chat show a visible thinking state immediately after sending; accept streamed text chunks in string or text-part form and fall back to WebLLM `getMessage()` if the stream ends without text. Reduce the initial response limit to 384 tokens for a lighter first-device test.

- [x] Move WebLLM inference into its documented dedicated Web Worker so token generation does not block the ARES interface; strengthen the Slovak system prompt and cap retained chat history to the latest eight turns. Model-size upgrade remains a separate device benchmark because a larger model needs more GPU memory and can be slower.

- [x] Reduce local generation load (192-token cap, conservative sampling, shorter two-turn context), batch streamed chat painting to animation frames, avoid forced autoscroll when the reader is above, debounce project/note search, and apply mobile-friendly content rendering hints. Dedicated Web Worker remains the inference isolation layer. Device-level latency and thermal stability still require a real POCO test.

- [x] Redesign ARES as a chat-first workspace: open directly into Chat, move Projects/Notes/AI model/Settings into navigation, keep model management separate, automatically start an already-cached model on launch, and provide a clear model setup path when it is not cached. Add a mobile-height chat layout with a bottom composer and safe-area spacing.

## Verification status
- Repository files and commits: confirmed through GitHub.
- Automated Node 24 syntax check: passed in GitHub Actions.
- Latest Node 24 syntax and behavioral smoke-check workflow: passed on commit `8bab9038f2a8ea70f49f5b64e52d583dea28eb15` (run 50301697276); the run used Node-24-compatible GitHub Actions v7 with no Node 20 deprecation warnings.
- Android install/offline behavior, model-cache detection and local storage: not yet verified on POCO X7 Pro.
- Local model performance: not tested on POCO X7 Pro; Qwen2.5 1.5B Q4 is the first test candidate.

## Architecture notes
See [docs/architecture.md](docs/architecture.md) and [docs/security.md](docs/security.md).

## Latest fixes and device monitoring
- [x] Fix chat navigation buttons with direct click handlers so the "Nastaviť AI" control reliably opens the AI model screen.
- [x] Guard the removed dashboard's optional recent-projects container so its absence cannot abort app startup and prevent AI cache initialization.
- [x] Guard the removed dashboard's optional sync-state element so the network status update cannot abort app startup.
- [x] Add a compact top-right resource monitor with browser-reported ARES JavaScript heap, approximate device RAM bucket, logical CPU thread count, WebGPU adapter information and AI activity state.
- [x] Clearly mark actual CPU/GPU utilization and full model RAM/VRAM usage as unavailable rather than displaying fabricated percentages; show the model GPU-memory figure only as an estimate.
- [x] Cache the new resource-monitor module in the offline app shell and add regression checks.
- [x] Remove duplicated resource-monitor CSS; distinguish main-window JS heap from optional page-wide memory estimates and clearly label approximate device RAM.
- [x] Refresh the offline app shell cache and strengthen monitor regression checks.
- [ ] Verify the monitor visually and confirm readings on POCO X7 Pro; browser APIs do not expose system-wide CPU/GPU utilization or exact model VRAM allocation.


## Experimental mobile model path
- [x] Keep the existing Qwen2.5 1.5B Q4 / WebLLM path intact as the default and fallback.
- [x] Add an explicit opt-in model selector for Gemma 4 E2B Web through Google's LiteRT-LM JavaScript runtime; do not download it automatically.
- [x] Store the 2.01 GB Gemma web model in origin-private OPFS storage, check available quota, show download progress, and reject incomplete files.
- [x] Pin the model artifact revision and the LiteRT-LM JS runtime version; keep the model binary out of GitHub.
- [ ] Verify LiteRT-LM WebGPU startup, response quality, Slovak language, speed, memory pressure, heat and stability on POCO X7 Pro.
- [ ] Verify the OPFS model survives browser/app restart and can start offline on the target device.
- Note: the LiteRT-LM JavaScript SDK is an early preview and currently supports the Gemma 4 web model family, not the smaller Gemma 3 1B Android artifact. Gemma 4 E2B Web is experimental in ARES; Qwen remains the safe default until device testing proves otherwise.


## Persistent assistant context — previous CI passed; Android verification pending
- [x] Upgrade IndexedDB from v1 to v2 without deleting existing project or note stores.
- [x] Persist the latest eight user/assistant chat messages locally and restore them after app restart.
- [x] Add an explicit user control to clear the saved conversation.
- [x] Retrieve up to four relevant local projects/notes by title and description keywords and pass only those excerpts to the model.
- [x] Restore prior turns into the LiteRT-LM conversation preface when Gemma is initialized after a reload.
- [x] Pass Node 24 JavaScript syntax validation and offline-shell smoke tests in GitHub Actions (run 50299946124, commit `eefd3eb4c87c77b505557813102e06efbd275e2b`).
- [ ] Verify migration from an existing v1 database, conversation restore/clear, and context retrieval on Android Chrome.
- Note: this is bounded conversation persistence plus lexical workspace retrieval. It is not yet autonomous fact extraction, semantic-vector memory, source-code indexing, or an agent with file-editing tools.


## User-controlled long-term memory — CI passed; Android verification pending
- [x] Upgrade IndexedDB from v2 to v3 and add a separate `memories` store without deleting existing projects, notes or conversation history.
- [x] Add a dedicated Memory view where the user can create, edit and delete individual memories.
- [x] Support explicit chat commands beginning with `Zapamätaj si…` or `Ulož do pamäte…`; save the user's exact text locally without asking the small model to extract facts.
- [x] Retrieve up to four relevant memory/project/note excerpts with Slovak diacritic normalization, inflection-tolerant word-prefix matching and lightweight lexical scoring.
- [x] Extract the memory parser and ranking into `src/memory.js` and add behavioral Node tests for Slovak commands, diacritics, relevance ranking and safe non-capture of ordinary chat.
- [x] Add `src/memory.js` to the offline app shell and JavaScript syntax validation.
- [x] Request persistent browser storage when supported and display whether the browser granted it.
- [x] Reset Gemma's internal conversation when chat history is cleared and recreate its conversation after four turns to bound retained context.
- [x] Remove the extra assistant greeting on model startup so restored chat history is not visually polluted.
- [x] Pass Node 24 syntax validation and behavioral smoke tests on commit `8bab9038f2a8ea70f49f5b64e52d583dea28eb15` (run 50301697276).
- [ ] Verify all memory CRUD, v1→v3 migration and explicit memory commands in Android Chrome.
- [ ] Add semantic embeddings only after measuring whether keyword retrieval is insufficient and benchmarking the extra local memory/compute cost.
- [x] Upgrade GitHub Actions to `actions/checkout@v7` and `actions/setup-node@v7`; verified Node.js 24 and no Node 20 deprecation warnings in the successful workflow logs.
- Note: ARES stores only user-explicit or manually entered memories. It does not silently extract personal facts from ordinary chats. Retrieval is lexical, not vector/semantic search.
