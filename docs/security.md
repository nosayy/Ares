# ARES security boundaries (initial)

## Non-negotiable rules
- No mandatory paid API, server, subscription or cloud inference.
- Never commit API keys, GitHub tokens, passwords, model binaries or private user project data.
- Browser code is public. Any future credential-bearing integration must use an appropriate authorization flow and must not embed secrets in JavaScript or repository files.
- Keep local projects and notes in browser-managed IndexedDB. Do not send them anywhere without a clear user action and visible explanation.
- Treat imported project files, repository contents and model outputs as untrusted input.
- Do not execute generated code automatically with unrestricted access to the user's data or credentials.

## Planned agent sandbox
Before agent tools can edit or run projects, define:
- Per-project workspace boundaries and an allowlist of readable/writable paths.
- Explicit approval for destructive operations, publishing, external sharing and credential use.
- Time, memory, file-size and execution limits.
- A task journal with checkpoints, cancellation and recovery.
- An auditable record of file changes and test evidence.

## Data-loss warning
Browser storage may be cleared by the user, browser cleanup, OS policy or storage pressure. Export/backup and restore must be implemented and tested before ARES is trusted as the only copy of important work.

## Current scope
The initial PWA stores projects and notes locally. It does not access GitHub, external APIs, device files or a local language model.