# ARES — Local AI Game Development Studio

ARES is a free, Android-first game-development workspace designed to work offline and eventually run local AI models.

## Current build
The first PWA foundation is now in the repository:
- Slovak, mobile-first studio interface.
- Local project and note creation using IndexedDB.
- Offline application-shell caching with a service worker.
- Browser/device capability diagnostics for future local-AI benchmarking.
- No external font or mandatory API dependency in the offline app shell.
- Optional experimental Gemma 4 E2B Web model through LiteRT-LM; Qwen2.5 1.5B Q4 remains the default fallback.
- Node 24 validation workflow with no third-party runtime packages.

## Open the app
After GitHub Pages is enabled for this repository (Settings → Pages → deploy from the `main` branch / root), open the published Pages URL over HTTPS. On Android Chrome, use the browser menu and choose **Add to Home screen** / **Install app** when offered.

The first visit must happen online so the app shell can be cached. Open it again once, then test offline mode. The Pages deployment and Android installation have not yet been verified. The experimental Gemma 4 Web model and its performance have not yet been verified on the target phone.

## Goals
- Run on the user's Android phone without requiring a PC.
- Keep the app shell and project workspace usable offline.
- Use a local language model; no paid API or subscription is required.
- Provide agent tools for project planning, code editing, testing, and durable task progress.
- Build the user interface with HTML, CSS, and JavaScript.

## Important constraints
- Local model performance depends on device memory, thermal limits, browser/runtime support, and model size.
- Never claim a model, tool, or test works until verified on the target device.
- Keep credentials out of the frontend and repository.
- Long-running work must be checkpointed and resumable.
- Prefer direct commits to the main branch, with clear commit messages.

## Architecture and security
- [Initial architecture](docs/architecture.md)
- [Security boundaries](docs/security.md)
- [Current project plan](plan.md)

## Target device
POCO X7 Pro, 12 GB RAM, Android.