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
- Gemma has two read-only workspace tools and three guarded code tools. Code access is limited to five allowlisted ARES modules; application orchestration, persistence, inference, service worker and security controls are excluded. The code tools can list/read files and save a pending exact-text patch proposal, but cannot apply it.
- Every source-code proposal requires explicit user approval in the Kód ARES view. Approval checks that the original snippet occurs exactly once, stores the previous file as a revision, and writes the new version only to a local IndexedDB working copy. Rejected proposals are marked and are not applied.
- The running app is not hot-patched. Generated code is never executed, no remote deployment or GitHub write is performed, and approved files are exported only through an explicit user download.
- Generation can be stopped by the user. A cancelled Gemma session is closed and recreated from the bounded recent chat history before the next request.
- Do not encourage storing passwords, access tokens, financial credentials or other secrets in memory.

## Browser storage
- ARES requests persistent browser storage when the Storage API is available. The browser may deny the request.
- Persistent storage is not a backup and does not protect against explicit site-data deletion, uninstall, device loss or all browser/OS failure modes.
- Export/backup and restore must be implemented and tested before ARES is trusted as the only copy of important work.

## Planned agent sandbox
Before agent tools can edit user game projects or run generated code, define:
- Per-project workspace boundaries and an allowlist of readable/writable paths.
- Explicit approval for destructive operations, publishing, external sharing and credential use.
- Time, memory, file-size and execution limits.
- A task journal with checkpoints, cancellation and recovery.
- An auditable record of file changes and test evidence.

## Current scope
The PWA stores projects, notes, user-controlled memories, approved learning examples and a bounded recent chat locally. It also stores pending code proposals, approved working copies and prior source revisions in IndexedDB. Gemma 4 E2B is the default local model through the early-preview LiteRT-LM Web adapter; Qwen2.5 1.5B remains a fallback through WebLLM. Both runtimes are currently imported from CDNs; do not claim guaranteed offline model startup. Gemma can propose constrained source patches, but cannot execute code, change the live app or deploy.


## Optional backend deployment

- The static GitHub Pages build does not run `server.js`. The optional Express backend must be deployed as a separate Node.js web service or served together with the frontend from that service.
- The supplied Render Blueprint keeps `APP_URL`, `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` out of source control for dashboard configuration, and asks Render to generate `SESSION_SECRET` as a private random value. No secret value is committed.
- Never paste OAuth client secrets into `render.yaml`, JavaScript, Git commits or chat.
- OAuth state is a short-lived HMAC-signed value bound to a random HttpOnly nonce cookie. It is validated without process-local state, so a service restart during the GitHub redirect does not invalidate the callback.
- GitHub OAuth/PAT sessions are stored in an AES-256-GCM encrypted, HttpOnly cookie. The access token is not readable from the cookie; the encryption key is supplied as `SESSION_SECRET` and must contain at least 32 characters. Use a randomly generated secret and keep it only in the hosting dashboard.
- The encrypted session cookie expires after seven days. Logout clears the browser cookie; because there is no server-side session registry, a separately copied/stolen cookie cannot be individually revoked and remains valid until expiry or until `SESSION_SECRET` is rotated. Cookies use HttpOnly and SameSite=Lax; Secure is enabled in production and disabled only for local HTTP development. The app and API must remain on the same origin. Lax also permits the top-level GET redirect back from GitHub OAuth.
- The web-learning fetch endpoint accepts only public HTTP(S) destinations, revalidates a redirect target, keeps a ten-second abort active through body consumption, and streams at most 1.5 MB into memory. This limits slow and oversized responses; DNS rebinding is not claimed to be fully eliminated.
- The `/health` route reports process readiness only, not full dependency health or successful GitHub authentication. The backend refuses new OAuth/PAT session creation in production when `SESSION_SECRET` is missing or too short.
