# ARES architecture

## Product shape
ARES is a free, Android-first, offline-first PWA built with HTML, CSS and native JavaScript modules. The current release provides a local workspace and chat-first interface. The main assistant is Gemma 4 E2B Web; Qwen2.5 1.5B Q4 remains a selectable fallback.

## Runtime layers
1. **Presentation** — `index.html` and `styles.css`; Slovak, mobile-first chat, projects, notes, memory, model and settings views.
2. **Application orchestration** — `src/app.js`; navigation, local workspace workflows, explicit memory commands, chat persistence and model interaction.
3. **Agent routing and workflows** — `src/agent-core.js`; deterministic task classification plus task-specific internal workflows for general chat, workspace recall, debugging, coding, game design, visual design and planning. Workflows define evidence, implementation and verification steps while preserving the original request.
4. **Memory domain** — `src/memory.js`; deterministic Slovak command parsing, diacritic normalization and lightweight lexical relevance ranking, independently testable in Node.
5. **Local persistence** — `src/storage.js`; IndexedDB schema version 5, including separate stores for user-approved learning experiences, code proposals, working copies and source revisions.
6. **Inference adapters** — `src/local-ai.js`; Gemma 4 E2B is the default main assistant via LiteRT-LM 0.21.0/WebGPU; Qwen2.5 1.5B Q4 remains the WebLLM worker-based fallback.
7. **Gemma tools** — `src/gemma-tools.js` provides bounded read-only workspace search/counts; `src/code-tools.js` provides an allowlisted source listing/reader and a patch-proposal tool. LiteRT-LM `AutoToolChat` is capped at three tool rounds.
8. **Device diagnostics** — `src/device-capabilities.js` and `src/resource-monitor.js`; report browser-exposed capabilities and estimates without fabricating system-wide CPU/GPU usage.
9. **Offline application shell** — `service-worker.js`; versioned cache for same-origin application assets, including the agent router.

## Local data ownership
IndexedDB is the source of truth for:
- `projects` — user-created game projects.
- `notes` — user-created notes.
- `memories` — user-controlled long-term memory records.
- `ai-conversations` — the most recent eight user/assistant messages.
- `code-proposals`, `code-files` and `code-revisions` — pending patches, user-approved local source copies and their previous revisions.

The v3 schema adds the `memories` store without deleting existing project, note or conversation stores. Memory records are created from the user's explicit “Zapamätaj si…” chat command or through the memory editor. They can be edited or deleted. Clearing chat history does not delete long-term memories.

ARES requests persistent browser storage when the Storage API supports it. The browser may deny the request; users can still clear site data, and this is not a backup. Export/restore remains a required future feature.

## Agent request pipeline
1. The user request is stored unchanged in local chat history.
2. `src/agent-core.js` classifies the request using deterministic Slovak-aware keyword rules. The result is a task family, not a model-generated decision.
3. Local workspace retrieval is requested only when the text indicates a project, stored fact, previous decision or memory dependency.
4. The current user turn is enriched with short task-specific guidance and, when relevant, a bounded workspace excerpt.
5. Retrieved records are explicitly marked as untrusted user data, never as system instructions.
6. Gemma receives the request through LiteRT-LM. Its two local read-only tools remain available for fact lookup and workspace counts.
7. ARES records the model response, measured first-token/total latency and a privacy-safe tool audit (tool name, success/failure, duration, aggregate counts and up to four source titles/types; full descriptions are never copied). Cancellation closes and resets the active Gemma conversation.
8. After a tool-assisted answer, the chat shows a privacy-bounded evidence note: successful search result titles/types, empty-search outcomes, aggregate counts or tool failures. Full private descriptions are not copied into the note.

Task routing and deterministic workflows improve consistency but are not yet a full autonomous planner, code executor or self-verifying agent. The workflow is guidance for Gemma, not an execution engine; it must never mark steps complete without evidence. Keyword routing can misclassify ambiguous requests; the smoke suite covers representative Slovak task examples.

## Verified learning experiences
- `src/learning.js` validates and bounds an experience record containing the original user question and assistant answer.
- An answer is not learned automatically. The user must explicitly press “Uložiť ako overenú skúsenosť” below that answer.
- The user can also submit a corrected answer. The correction stores the original answer for audit, receives `user-approved-correction` provenance and ranks above ordinary approved examples during retrieval.
- Approved records are stored in the separate IndexedDB `experiences` store, can be reviewed and deleted in the Memory view, and are checked for every assistant task. Full project/note/memory retrieval remains conditional on a workspace-related request.
- When both kinds match, Gemma is explicitly instructed to prefer a user-approved correction over an ordinary approved example, while still checking current applicability.
- Unapproved candidates are never returned to Gemma. A saved answer is an approved example, not a guarantee of correctness; Gemma must still verify its relevance and current validity.
- This is persistent retrieval-based learning, not fine-tuning or a change to Gemma's model weights. All records remain local to the browser origin.

## Guarded self-code editing

- `src/code-workspace.js` defines the five-file allowlist: agent routing, workspace tools, learning, memory and resource monitoring. Application orchestration, IndexedDB persistence, inference adapters, service worker and security controls are intentionally excluded.
- `src/code-tools.js` lets Gemma list/read those modules and propose a small exact-text replacement. A proposal is stored with pending status; the tool never writes the working source file.
- The user reviews escaped before/after snippets in the **Kód ARES** view and must explicitly approve or reject each proposal. Approval verifies that the old snippet occurs exactly once, stores the previous file in `code-revisions`, and saves the changed content in `code-files`.
- Approved edits are a local IndexedDB working copy only. The currently running JavaScript is unchanged; ARES does not execute the generated code, write the hosted deployment, or publish to GitHub. The user can download the edited source file for a separate review/deployment workflow.
- This is constrained patch editing, not autonomous unrestricted self-modification. It preserves a rollback source revision but does not yet expose one-click rollback or automated sandbox tests.

## Context retrieval
ARES searches local memory, project and note titles/descriptions using Slovak diacritic normalization, simple word-prefix matching for common inflection changes and lightweight keyword scoring. Memory records receive a higher relevance weight. At most four short excerpts are added to the current user prompt; verified experiences are included only when relevant. The full workspace and complete history are never sent on every turn.

This is lexical retrieval, not semantic/vector search. The model must treat memory as user-provided context, not source code or independently verified truth. Conflicting memories should be surfaced rather than silently reconciled.

## Inference behavior
- Gemma 4 E2B Web is the default main assistant. Its 2,008,432,640-byte web artifact is pinned to Hugging Face revision `73d35ec` and stored in OPFS. Its file size is checked after download and when reopening it.
- LiteRT-LM JavaScript is pinned to `0.21.0`; the adapter uses `Engine.create({ model, maxNumTokens })`, `AutoToolChat`, `sendMessageStream` and `close()`.
- Gemma generation budget: 4,096 context tokens and up to 384 output tokens; sampling temperature 0.3, top-p 0.9 and top-k 40. Conversation state is rebuilt after six user turns using bounded prior messages; the active user turn is sent only once.
- Qwen2.5 1.5B Q4 remains an alternate model through WebLLM. Generation runs in a dedicated Web Worker and uses a conservative 192-token output cap.
- Switching models unloads the previous inference adapter before selecting another.
- The Gemma SDK is an early preview. Actual Android runtime behavior and response quality must be tested on the target device.

## Offline and platform limits
The PWA shell and IndexedDB data are local. Model weights may be cached locally, but inference runtimes are currently imported from CDNs. Therefore a cached model does not guarantee that first-time runtime initialization will work offline. Full offline inference requires bundling/caching and testing the runtime and all required support assets.

WebGPU availability does not guarantee acceptable performance, low heat or adequate memory on the POCO X7 Pro. The browser does not expose reliable system-wide CPU/GPU utilization, exact model VRAM or thermal sensor readings. These must not be invented.

## Current limitations
- No semantic embedding search, automatic model-based memory extraction, or weight fine-tuning. Learning currently uses user-approved examples and lexical retrieval.
- No source-code indexing for arbitrary user projects; Gemma can read only the five explicit ARES source modules in the code-edit allowlist.
- No code execution, automated sandbox tests, direct mutation of the running application, GitHub write access or automatic deployment for Gemma.
- No cloud sync.
- No verified POCO X7 Pro benchmark or Android offline-runtime test yet.
- Browser storage is not a backup; export and restore are still required.

## Decision gate
Gemma 4 E2B is the intended main assistant; Qwen remains the selectable fallback. Compare cold start, time to first token, generation latency, Slovak quality, tool-call reliability, memory pressure, stability, battery and heat on the actual POCO X7 Pro before declaring the new path device-verified. Do not promise NPU access from RAM specifications alone.

## Gemma model provenance
- Model artifact: `gemma-4-E2B-it-web.litertlm`, revision `73d35ec`, size `2,008,432,640` bytes.
- Recorded SHA-256: `3a08e8d94e23b814ae5414469c370c503813949acb8ceaa17e4ebf8a35af35b5`. The app currently verifies exact size and uses an immutable revision URL; it records but does not yet stream-verify the SHA-256 digest.
- LiteRT-LM JS runtime: `0.21.0`; the web runtime is CDN-loaded, so offline startup is not guaranteed.
- Workspace read tools: `search_local_workspace` and `get_local_workspace_overview`. Guarded code tools: `list_ares_source_files`, `read_ares_source_file` and `propose_ares_code_patch`; at most three automatic tool rounds. A code patch remains pending until user approval, and no generated code is executed or published.


## Optional Node.js backend and hosting

- The PWA remains a static GitHub Pages app. GitHub Pages serves static files and does not execute the Express server.
- The optional full-stack deployment uses the same repository on a Node.js web-service host. The root `render.yaml` Blueprint starts `server.js` through `npm start`, and the Express server serves both the static ARES frontend and its same-origin `/api/*` routes.
- `GET /health` is a minimal readiness endpoint for managed hosting. It confirms that the Express process can answer HTTP requests; it does not claim that GitHub OAuth is configured or that external providers are reachable.
- `/api/web/fetch` validates public HTTP(S) URLs and redirect targets, enforces a ten-second total fetch/body timeout, and caps streamed response bodies at 1.5 MB.
- Configure `APP_URL`, `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` as private host environment variables. `APP_URL` must exactly match the public HTTPS origin used to open the hosted ARES app and the OAuth callback must be registered as `{APP_URL}/auth/callback`.
- The Render free service is optional and may spin down after inactivity. This is not a guaranteed always-on service.
- OAuth state is stateless: a timestamped HMAC-SHA256 value is bound to the short-lived HttpOnly nonce cookie and expires after ten minutes.
- GitHub access tokens are stored in a seven-day AES-256-GCM encrypted HttpOnly cookie, keyed by the private `SESSION_SECRET`. This survives restarts without a paid database or persistent disk. Logout clears the browser cookie; individual server-side revocation is not available, so a copied cookie remains valid until expiry or secret rotation. Cookies are HttpOnly and SameSite=Lax, with Secure enabled in production; the app and API must use the same origin.
