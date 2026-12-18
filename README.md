# ARES — Local AI Game Development Studio

ARES is a free, Android-first, offline-capable AI game-development workspace.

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

## Current status
Initial repository setup. Device target: POCO X7 Pro, 12 GB RAM.
