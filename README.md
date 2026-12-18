# ARES — Local AI Game Development Studio

ARES is a free, Android-first game-development workspace designed to keep user data and inference on-device.

## Current build
- Slovak, mobile-first PWA with Chat, Projects, Notes, Memory, AI model and Settings views.
- Local project, note, explicit memory and recent conversation storage using IndexedDB.
- User-controlled long-term memory: write **„Zapamätaj si, že…“** in chat or add a memory manually; edit and delete records in the Memory view.
- Lightweight local retrieval adds up to four relevant memory/project/note excerpts to a prompt.
- Offline application-shell caching with a service worker.
- Gemma 4 E2B through LiteRT-LM 0.21.0/WebGPU is the main assistant and default model; its 2.01 GB web artifact is pinned to a verified Hugging Face revision and stored in OPFS.
- Gemma has two bounded read-only workspace tools plus three guarded source-code tools: list/read five allowlisted ARES modules and propose exact text patches. Every patch requires user approval and is saved only to a local working copy with a prior revision; the changed source file can be downloaded. No generated code is executed and the live app/GitHub Pages are not modified.
- Qwen2.5 1.5B Q4 through WebLLM in a dedicated worker remains the selectable fallback model.
- Gemma uses a 4,096-token engine context, a 384-token response budget, six-turn conversation resets, a user stop control and first-token/total response latency metrics.
- Node 24 syntax and smoke validation through GitHub Actions.

## Open the app
GitHub Pages is deployed at:

https://nosayy.github.io/Ares/

Open it over HTTPS. On Android Chrome, use the browser menu and choose **Add to Home screen** / **Install app** when offered.

The first visit must happen online so the app shell and model runtime dependencies can be fetched. The application shell and user data are local, but model runtimes are currently imported from CDNs; a cached model alone does not guarantee offline model startup. Android installation, offline reload and actual-device model performance still require verification on the target phone.

## Goals
- Run on the user's Android phone without requiring a PC.
- Keep the workspace usable offline.
- Use local language models; no paid API or subscription is required.
- Add safe agent tools for planning, code editing, testing and durable task progress.
- Build with HTML, CSS and JavaScript first, with a possible native Android runtime later.

## Important constraints
- Local model performance depends on device memory, thermal limits, browser/runtime support and model size.
- Never claim a model, tool, or test works until verified on the target device.
- Browser storage may be cleared; persistent-storage permission is not a backup.
- Keep credentials out of the frontend and repository.
- Long-running work must be checkpointed and resumable.
- Prefer direct commits to the main branch with clear commit messages.

## Architecture and security
- [Architecture](docs/architecture.md)
- [Security boundaries](docs/security.md)
- [Current project plan](plan.md)

## Target device
POCO X7 Pro, 12 GB RAM, Android.


## Optional full-stack backend

GitHub Pages hosts the static PWA only. To enable the Express API (GitHub OAuth, GitHub repository operations and server-side web fetching), deploy the repository as a Node.js web service using the included [Render Blueprint](render.yaml). Follow [the deployment guide](docs/deployment.md). The hosted Node service serves both the frontend and API on one origin; the GitHub Pages URL does not gain backend capabilities automatically.
