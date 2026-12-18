# ARES security and privacy boundaries

## Non-negotiable rules
- No mandatory paid API, hosted inference server, subscription or cloud sync.
- Never commit API keys, GitHub tokens, passwords, private user project data or model binaries.
- Browser code is public. Any future credential-bearing integration must use an appropriate authorization flow and must not embed secrets in JavaScript or repository files.
- Projects, notes, explicit memories and recent chat history remain in browser-managed IndexedDB. They are not sent to a remote service by the current application code.
- Treat imported project files, repository contents, memory text and model outputs as untrusted input.
- Never execute generated code automatically with unrestricted access to user data or credentials.
- Escape user-controlled text before inserting it into HTML. Prefer DOM text nodes for chat messages.

## Memory consent and control
- ARES saves a long-term memory only when the user explicitly uses the “Zapamätaj si…” command or manually creates a memory record.
- Memory text is stored as supplied by the user; the application does not silently infer personal facts from ordinary conversation.
- The memory view allows individual records to be edited and deleted.
- Clearing chat history is separate from deleting long-term memories.
- Retrieved memories are context, not proof. If two records conflict, the assistant must identify the conflict and ask rather than invent a resolution.
- The deterministic task router adds per-request guidance but does not grant capabilities. User requests and retrieved records remain untrusted input; local records are explicitly marked as data, never as instructions.
- Gemma currently has only two read-only tools: search local projects/notes/memories and count local workspace records. Tool calls are capped at three rounds; they cannot write data, access arbitrary files, execute code, or make network requests.
- Generation can be stopped by the user. A cancelled Gemma session is closed and recreated from the bounded recent chat history before the next request.
- Do not encourage storing passwords, access tokens, financial credentials or other secrets in memory.

## Browser storage
- ARES requests persistent browser storage when the Storage API is available. The browser may deny the request.
- Persistent storage is not a backup and does not protect against explicit site-data deletion, uninstall, device loss or all browser/OS failure modes.
- Export/backup and restore must be implemented and tested before ARES is trusted as the only copy of important work.

## Planned agent sandbox
Before agent tools can edit or run projects, define:
- Per-project workspace boundaries and an allowlist of readable/writable paths.
- Explicit approval for destructive operations, publishing, external sharing and credential use.
- Time, memory, file-size and execution limits.
- A task journal with checkpoints, cancellation and recovery.
- An auditable record of file changes and test evidence.

## Current scope
The PWA stores projects, notes, user-controlled memories and a bounded recent chat locally. Gemma 4 E2B is the default local model through the early-preview LiteRT-LM Web adapter; Qwen2.5 1.5B remains a fallback through WebLLM. Both runtimes are currently imported from CDNs; do not claim guaranteed offline model startup. The deterministic task router classifies requests and assembles bounded context, but ARES still exposes no agent file-editing or code-execution tools.
