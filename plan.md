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
**M5 — Gemma 4 E2B main local assistant (CI passed; POCO verification pending)**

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

## Backend deployment foundation
- [x] Add a Render Blueprint for the existing Express backend, using Node 24, the `PORT` environment variable, and an HTTP readiness check.
- [x] Add `/health` so managed hosting can verify that the backend process is ready.
- [x] Keep `APP_URL`, `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` as dashboard-supplied environment variables; have Render generate `SESSION_SECRET`; never commit secret values.
- [ ] User must create the Render service and set the environment variables; this cannot be completed from a GitHub commit alone.
- [ ] Verify OAuth callback, secure cookies, GitHub API calls and web learning against the deployed backend.
- [~] Make OAuth state restart-safe with a timestamped HMAC signature bound to an HttpOnly nonce cookie (implementation committed; CI verification pending).
- [~] Replace process-memory GitHub sessions with seven-day AES-256-GCM encrypted HttpOnly cookies; no external database or paid storage required (implementation committed; CI verification pending).
- [~] Require a private `SESSION_SECRET` on production hosting; Render generates a 256-bit value through the Blueprint, with key rotation/logout limitations documented (CI verification pending).
- [x] Set GitHub auth cookies to HttpOnly and SameSite=Lax, enable Secure in production, and retain local HTTP development support.
- [x] Keep the web-learning fetch timeout active while reading response bodies and enforce a streaming 1.5 MB cap, including after a validated redirect.
- [x] Add web-safety tests for response-size limits, blocked local/private destinations and public-IP handling.
- [ ] Deploy the Render service, verify the generated `SESSION_SECRET`, then test OAuth callback, encrypted cookie, restart recovery and logout on Android.

## Next priorities
1. **Deploy and verify the optional Node backend:** create the Render service from `render.yaml`, configure `APP_URL` and GitHub OAuth secrets, and confirm Render generated `SESSION_SECRET`, then verify OAuth, restart recovery and API from Android.
2. **Verify Gemma on POCO X7 Pro:** confirm model startup, tool calls, Slovak answer quality, first-token latency, total latency, memory pressure, heat and stability; compare the same prompts with Qwen.
3. **Harden the Gemma runtime:** verify LiteRT-LM 0.21.0 compatibility on Android Chrome, test cancel/recovery, and bundle or reliably cache the runtime for offline startup.
4. **Improve local knowledge retrieval:** add a dedicated project/source index and later benchmark local embeddings; do not load full projects into every prompt.
5. **Add safe agent actions:** introduce explicit approval for creating/editing project files, checkpoints, cancellation and evidence-backed test execution.
6. **Build game-development workflows:** project planning, architecture, code editing, QA and visual review after the agent safety boundary is proven.

## Critical blockers and limitations
- The PWA shell is deployed on GitHub Pages; actual Android installation and offline behavior still require device verification.
- Gemma is now the default main assistant and Qwen is the fallback, but the new LiteRT-LM 0.21.0 adapter and tool calling have only passed static/Node smoke validation; they are not yet verified on POCO X7 Pro. The runtime is loaded from a CDN, so offline inference is not guaranteed. No project-file editor or code execution is exposed to Gemma yet.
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
- Latest previously confirmed Node 24 syntax and behavioral smoke-check workflow: passed on commit `8bab9038f2a8ea70f49f5b64e52d583dea28eb15` (run 50301697276); the run used Node-24-compatible GitHub Actions v7 with no Node 20 deprecation warnings.
- Backend tests: all ten auth and web-safety tests passed locally on Node.js 22, including HMAC state expiry, AES-256-GCM tamper/key rejection, cross-process restart recovery, HttpOnly/SameSite=Lax/Secure cookies, streamed body-size limits and private-address blocking. Node 24 GitHub Actions verification is still pending; the connected workflow lookup returned no run/status for the latest commits.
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


## Gemma 4 E2B — main assistant implementation
- [x] Keep the existing Qwen2.5 1.5B Q4 / WebLLM path intact as the selectable fallback.
- [x] Promote Gemma 4 E2B Web through LiteRT-LM to the default main assistant; migrate existing installs once while preserving a later explicit Qwen selection.
- [x] Upgrade the pinned LiteRT-LM web runtime from 0.18.0 to 0.21.0 after checking the released API and migration changes.
- [x] Store the 2.01 GB Gemma web model in origin-private OPFS storage, check available quota, show download progress, and reject incomplete files.
- [x] Pin the 2,008,432,640-byte model artifact to revision `73d35ec` and record its SHA-256; keep the model binary out of GitHub.
- [x] Adapt the runtime to the 0.21.0 API: `maxNumTokens`, `AutoToolChat`, `sendMessageStream` and `close()` lifecycle.
- [x] Give Gemma two bounded read-only tools for local project/note/memory search and workspace counts; cap tool rounds at three.
- [x] Configure a 4,096-token context and 384-token response budget; reset conversation context after six turns.
- [x] Record first-token and total response latency in the AI screen.
- [x] Add a user stop control; cancellation closes the interrupted Gemma chat and allows a fresh bounded session on the next prompt.
- [x] Pass Node 24 syntax checks and behavioral smoke tests for the Gemma read-only tools, runtime API, model migration, context limits and cancellation on commit `2ae6d84ccb3c053a5990b1a74b3442a2019b1668` (run 50303208355).
- [ ] Verify LiteRT-LM WebGPU startup, tool calls, response quality, Slovak language, speed, memory pressure, heat and stability on POCO X7 Pro.
- [ ] Verify the OPFS model survives browser/app restart and can start offline on the target device.
- Note: the LiteRT-LM JavaScript SDK is an early preview and supports text-in/text-out on WebGPU. Its runtime is CDN-loaded. The SHA-256 is recorded for provenance but is not yet verified incrementally during the 2 GB download. Gemma is the intended main assistant, but POCO stability and thermal performance remain unverified.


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


## Task-specific agent workflows
- [x] Add deterministic internal workflows for general questions, workspace recall, debugging, coding, game design, visual design and planning.
- [x] Give debugging and coding tasks explicit evidence, compatibility and verification stages.
- [x] Instruct Gemma to keep simple answers concise and never claim a workflow step was completed without evidence.
- [x] Add behavioral smoke tests for the debugging workflow and its test-evidence requirement.
- [ ] Verify whether the small E2B model follows these workflows reliably on POCO X7 Pro; prompt structure alone does not increase model capability.

## Gemma assistant correctness fixes
- [x] Fix duplicated latest user message in the LiteRT-LM conversation prefill: only prior user/assistant turns are restored, while the current user prompt is sent once through `sendMessageStream`.
- [x] Add a behavioral regression test proving the active prompt is excluded from restored context.
- [x] Add a deterministic task router for general chat, workspace recall, debugging, coding, game design, visual design and planning.
- [x] Assemble per-turn instructions without changing the saved user prompt; retrieve local workspace context only when the task refers to stored/project information.
- [x] Mark retrieved local records as untrusted data to prevent instructions inside notes from overriding ARES rules.
- [x] Add behavioral tests for task classification, original-request preservation and untrusted-context boundaries.
- [x] Record privacy-safe evidence for Gemma tool calls: tool name, success/failure, duration, aggregate counts and up to four source titles/types; never copy full record descriptions.
- [x] Add bounded evidence summaries for successful local searches (record titles/types only), empty results, aggregate counts and tool failures.
- [x] Show the actual local records used below Gemma's answer without copying private descriptions into the evidence note.
- [x] Add regression tests proving evidence summaries omit private record descriptions.
- [ ] Add a bounded retry policy for transient IndexedDB read failures and stricter response/evidence consistency checks.

## Gemma local tool safety boundary
- [x] Keep Gemma tools read-only: `search_local_workspace` and `get_local_workspace_overview`.
- [x] Keep the first tool set limited to IndexedDB projects, notes and user-explicit memories; no filesystem, network, code execution or write tools are exposed.
- [x] Use a three-round tool-call limit and surface tool progress in the chat.
- [ ] Add user-approved create/edit actions only after a confirmation UI, workspace permissions and an auditable action journal exist.


## ARES self-learning — first retrieval-based milestone
- [x] Add a separate IndexedDB v4 `experiences` store without deleting existing projects, notes, memories or chat history.
- [x] Require explicit user approval before saving an assistant answer as a reusable learning experience.
- [x] Store bounded original question/answer examples locally with verified status and provenance.
- [x] Expose only user-approved experiences to Gemma's read-only workspace search; rank them above ordinary notes.
- [x] Add a review/delete list in the Memory view and include experience counts in workspace diagnostics.
- [x] Add Node smoke tests for approval gates, bounded record creation and retrieval of verified examples only.
- [ ] Verify IndexedDB v3→v4 migration, approval UI, persistence and retrieval on POCO X7 Pro.
- [ ] Add optional user-written correction feedback and a review queue for repeated failures.
- [ ] Consider semantic retrieval only after measuring lexical-search misses on real projects.
- Note: this milestone improves retrieval from approved examples; it does not modify Gemma model weights or autonomously declare its own answers correct.


## ARES self-learning — user corrections
- [x] Add an explicit correction editor below each assistant answer.
- [x] Store the original answer alongside the user-corrected answer for traceability.
- [x] Mark correction provenance separately; never trust automatic model captures.
- [x] Rank user-approved corrections above ordinary approved examples in local retrieval.
- [x] Retrieve relevant approved experiences for every assistant task, while keeping full project/note/memory recall conditional.
- [x] Tell Gemma to prefer a matching approved correction while checking whether it still applies.
- [x] Show correction provenance and original answer in the Memory view.
- [x] Add regression tests for correction validation, provenance, ranking priority and UI wiring.
- [ ] Verify correction flow and persistence on POCO X7 Pro after Pages deployment.
- [ ] Add a bounded review queue for repeated failures before considering any model-weight training.


## Gemma self-code editing — guarded first milestone
- [x] Add a strict allowlist for five non-critical ARES source modules; keep app orchestration, persistence, inference and security controls protected.
- [x] Give Gemma tools to list and read allowed ARES source modules.
- [x] Add exact-text patch proposals that are stored as pending and cannot modify source files by themselves.
- [x] Add a dedicated Kód ARES screen with escaped before/after previews and explicit approve/reject actions.
- [x] On approval, verify the original snippet is unique, preserve the previous source revision and store the change in a local IndexedDB working copy.
- [x] Allow the user to download the approved modified source file.
- [x] Keep generated code execution, live hot-patching, GitHub writes and automatic deployment disabled.
- [x] Add regression tests for allowlist boundaries, exact patching, ambiguity rejection and the approval gate.
- [x] Pass Node 24 syntax validation and offline smoke tests on commit `0e92fbd32d85e1cb9b79ce4068768d5d6ac8e04e` (GitHub Actions run 50310780715).
- [ ] Verify IndexedDB v4→v5 migration, code proposal review and file download on POCO X7 Pro.
- [ ] Add one-click rollback and isolated test execution only after a dedicated sandbox and resource limits are implemented.
- Note: this is controlled source patching into a local working copy, not unrestricted autonomous self-modification. The running ARES deployment is not changed.
