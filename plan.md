# ARES Project Plan

## Project goal
Build ARES as a free, Android-first local AI game-development studio that can be installed as a PWA and used offline for creative work and supported local-AI tasks.

## Target device
- POCO X7 Pro
- 12 GB RAM
- Android
- User workflow must not require a PC or local development-tool installation.

## Non-negotiable requirements
- Total required cost: 0 €.
- No mandatory paid API, server, or subscription.
- Frontend: HTML, CSS, JavaScript.
- Offline-first workspace with persistent local project data.
- Local AI model and runtime must be benchmarked on the actual device before selection.
- Agent must use explicit tools for file operations, planning, tests, and project inspection.
- Long tasks must save checkpoints and recover after interruption.
- Never report unverified tests as passing.
- GitHub main branch is the preferred direct-commit workflow.

## Milestones

### M0 — Repository and product foundation
- [x] Create the ARES GitHub repository.
- [x] Add project README.
- [x] Add this source-of-truth plan.
- [ ] Define architecture and security boundaries.
- [ ] Establish app shell and mobile-first visual system.

### M1 — Android PWA foundation
- [ ] Create responsive HTML/CSS/JavaScript app.
- [ ] Add web app manifest and service worker.
- [ ] Add offline shell and installability checks.
- [ ] Add IndexedDB workspace for projects, notes, and task records.
- [ ] Verify on POCO X7 Pro.

### M2 — Local AI feasibility
- [ ] Detect WebGPU and relevant browser capabilities on device.
- [ ] Benchmark a small quantized model.
- [ ] Benchmark a stronger candidate model if memory and thermals allow.
- [ ] Compare browser runtime with a native Android runtime option.
- [ ] Record measured speed, memory use, stability, and limitations.

### M3 — Agent core
- [ ] Define tool contracts and permission boundaries.
- [ ] Add project-aware file search and editing.
- [ ] Add task planning, checkpoints, retries, and cancellation.
- [ ] Add test execution and evidence capture where supported.

### M4 — Game development studio
- [ ] Add game design and architecture workflows.
- [ ] Add 2D and 2.5D JavaScript game workflows.
- [ ] Add 3D workflow evaluation.
- [ ] Add asset and visual-review workflows.
- [ ] Add code review and QA workflows.

### M5 — GitHub integration and delivery
- [ ] Add secure GitHub connection without exposing tokens in the frontend.
- [ ] Add repository browsing and direct commits.
- [ ] Add export/build workflows within free service limits.
- [ ] Document what cannot run offline or without cloud compute.

## Current / Next / Critical

**Completed**
- Repository created.
- README and project plan committed.

**Next**
- Write architecture and security decisions.
- Build the offline-first PWA shell.
- Create a device capability and local-model benchmark page.

**Critical**
- Do not assume 12 GB RAM guarantees a specific model will run well.
- Do not add a paid dependency.
- Do not store API keys or GitHub tokens in client-side code.
- Do not claim APK builds, browser automation, or local model support until tested.
