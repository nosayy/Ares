import { buildCodeProposal } from "./code-workspace.js";

export function isTrustedOAuthOrigin(origin) {
  return origin === window.location.origin;
}

export async function fetchGitHubAuthStatus() {
  const response = await fetch("/api/auth/status", { credentials: "include" });
  if (!response.ok) throw new Error("Nepodarilo sa overiť stav pripojenia GitHub.");
  return response.json();
}

export async function startGitHubOAuthPopup({ onSuccess, onError, onStateChange = () => {} }) {
  onStateChange(true);
  try {
    const response = await fetch("/api/auth/url", { credentials: "include" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.url) {
      throw new Error(data.error || "GitHub OAuth nie je nakonfigurovaný.");
    }

    const popup = window.open(data.url, "ares_github_oauth", "width=600,height=720");
    if (!popup) {
      onStateChange(false);
      throw new Error("Prehliadač zablokoval vyskakovacie okno. Povoľ vyskakovacie okná pre ARES.");
    }

    return await new Promise((resolve, reject) => {
      let finished = false;
      const cleanup = () => {
        window.removeEventListener("message", handleMessage);
        window.clearInterval(pollTimer);
        onStateChange(false);
      };

      const handleMessage = (event) => {
        if (!isTrustedOAuthOrigin(event.origin)) return;
        if (event.source !== popup) return;
        if (event.data?.type === "OAUTH_AUTH_SUCCESS") {
          finished = true;
          cleanup();
          onSuccess?.();
          resolve(true);
        } else if (event.data?.type === "OAUTH_AUTH_ERROR") {
          finished = true;
          cleanup();
          const msg = event.data.error || "Prihlásenie cez GitHub zlyhalo.";
          onError?.(msg);
          reject(new Error(msg));
        }
      };

      const pollTimer = window.setInterval(async () => {
        if (!popup.closed || finished) return;
        cleanup();
        try {
          const status = await fetchGitHubAuthStatus();
          if (status.connected) {
            onSuccess?.();
            resolve(true);
            return;
          }
        } catch {
          // Ignore transient status error on manual close
        }
        resolve(false);
      }, 500);

      window.addEventListener("message", handleMessage);
    });
  } catch (error) {
    onStateChange(false);
    throw error;
  }
}

export async function connectGitHubTokenSession(token) {
  const response = await fetch("/api/github/token-session", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Pripojenie tokenom zlyhalo.");
  return data;
}

export async function disconnectGitHub() {
  const response = await fetch("/api/auth/logout", {
    method: "POST",
    credentials: "include"
  });
  if (!response.ok) throw new Error("Odpojenie zlyhalo.");
  return response.json();
}

export async function listGitHubRepos() {
  const response = await fetch("/api/github/repos", { credentials: "include" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Načítanie repozitárov zlyhalo.");
  return data.repos || [];
}

export async function createGitHubRepo({ name, description = "", isPrivate = false }) {
  const response = await fetch("/api/github/repos", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, description, private: isPrivate })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Vytvorenie repozitára zlyhalo.");
  return data.repo;
}

export async function listGitHubBranches(owner, repo) {
  const params = new URLSearchParams({ owner, repo });
  const response = await fetch(`/api/github/branches?${params}`, { credentials: "include" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Načítanie vetiev zlyhalo.");
  return data.branches || [];
}

export async function listGitHubTree(owner, repo, branch = "main") {
  const params = new URLSearchParams({ owner, repo, branch });
  const response = await fetch(`/api/github/tree?${params}`, { credentials: "include" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Načítanie súborov repozitára zlyhalo.");
  return data;
}

export async function readGitHubFile(owner, repo, path, ref = "main") {
  const params = new URLSearchParams({ owner, repo, path, ref });
  const response = await fetch(`/api/github/file?${params}`, { credentials: "include" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Načítanie súboru zlyhalo.");
  return data;
}

export async function commitGitHubFile({ owner, repo, path, content, message, sha, branch, newBranch = "" }) {
  const response = await fetch("/api/github/commit", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ owner, repo, path, content, message, sha, branch, newBranch })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Odoslanie commitu na GitHub zlyhalo.");
  return data;
}

export async function fetchGitHubActivity(owner, repo, branch = "main") {
  const params = new URLSearchParams({ owner, repo, branch });
  const response = await fetch(`/api/github/activity?${params}`, { credentials: "include" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Načítanie histórie a CI behov zlyhalo.");
  return data;
}

export async function createGitHubPullRequest({ owner, repo, title, body = "", head, base }) {
  const response = await fetch("/api/github/pull-request", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ owner, repo, title, body, head, base })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Vytvorenie Pull Requestu zlyhalo.");
  return data;
}

function normalizeRepoToolPath(rawPath) {
  return String(rawPath || "").trim().replace(/^\.?\//, "").replace(/^\/+/, "");
}

export function createGemmaGithubTools({ getActiveRepo, saveRecord, onActivity = () => {} }) {
  return [
    {
      name: "github_list_repo_files",
      description: "Vypíš súbory v aktuálne pripojenom GitHub repozitári používateľa.",
      parameters: {
        type: "object",
        properties: {
          filter: { type: "string", description: "Voliteľný filter cesty alebo prípony, napr. 'src/' alebo '.js'." }
        }
      },
      execute: async ({ filter = "" } = {}) => {
        const repo = getActiveRepo?.();
        if (!repo?.owner || !repo?.name) {
          throw new Error("Nie je vybraný žiadny GitHub repozitár. Pripoj účet a vyber repozitár v časti GitHub.");
        }
        onActivity({ stage: "github-list", target: `${repo.owner}/${repo.name}`, detail: `Načítavam zoznam súborov v ${repo.owner}/${repo.name}…` });
        const tree = await listGitHubTree(repo.owner, repo.name, repo.branch || "main");
        const cleanFilter = String(filter || "").trim().toLowerCase();
        const files = (tree.files || [])
          .filter((item) => !cleanFilter || item.path.toLowerCase().includes(cleanFilter))
          .slice(0, 60)
          .map((item) => item.path);
        return { repo: `${repo.owner}/${repo.name}`, branch: repo.branch || "main", totalMatching: files.length, files };
      }
    },
    {
      name: "github_read_file",
      description: "Prečítaj súbor z pripojeného GitHub repozitára po častiach (max 4200 znakov; ak truncated=true, zavolaj znova s nextOffset).",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relatívna cesta k súboru v repozitári, napr. 'index.html'." },
          offset: { type: "integer", description: "Voliteľný znakový posun od začiatku súboru (predvolene 0)." }
        },
        required: ["path"]
      },
      execute: async ({ path, offset = 0 } = {}) => {
        const repo = getActiveRepo?.();
        if (!repo?.owner || !repo?.name) {
          throw new Error("Nie je vybraný žiadny GitHub repozitár. Pripoj účet a vyber repozitár v časti GitHub.");
        }
        const cleanPath = normalizeRepoToolPath(path);
        if (!cleanPath) throw new Error("Zadaj relatívnu cestu k súboru v repozitári.");
        onActivity({ stage: "github-read", target: cleanPath, detail: `Čítam z GitHubu: ${repo.owner}/${repo.name}/${cleanPath}…` });
        const file = await readGitHubFile(repo.owner, repo.name, cleanPath, repo.branch || "main");
        const content = String(file.content || "");
        const start = Math.max(0, Math.min(content.length, Number(offset) || 0));
        const maxChunk = 4200;
        const slice = content.slice(start, start + maxChunk);
        const truncated = start + slice.length < content.length;
        return {
          path: file.path,
          sha: file.sha,
          totalChars: content.length,
          offset: start,
          truncated,
          ...(truncated ? { nextOffset: start + slice.length, note: "Súbor pokračuje — na pokračovanie zavolaj github_read_file s offset=" + (start + slice.length) } : {}),
          content: slice
        };
      }
    },
    {
      name: "github_propose_file_edit",
      description: "Navrhni presnú úpravu existujúceho súboru v GitHub repozitári na schválenie používateľom.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Cesta súboru v repozitári." },
          summary: { type: "string", description: "Stručný popis zmeny a správa commitu." },
          oldText: { type: "string", description: "Presný pôvodný úsek kódu." },
          newText: { type: "string", description: "Nový úsek kódu." }
        },
        required: ["path", "summary", "oldText", "newText"]
      },
      execute: async ({ path, summary, oldText, newText } = {}) => {
        const repo = getActiveRepo?.();
        if (!repo?.owner || !repo?.name) {
          throw new Error("Nie je vybraný žiadny GitHub repozitár.");
        }
        const cleanPath = normalizeRepoToolPath(path);
        onActivity({
          stage: "proposing",
          target: `${repo.owner}/${repo.name}/${cleanPath}`,
          detail: `Pripravujem GitHub úpravu v ${cleanPath}…`,
          oldText: String(oldText || "").slice(0, 6000),
          newText: String(newText || "").slice(0, 6000),
          summary: String(summary || "").slice(0, 240)
        });
        const file = await readGitHubFile(repo.owner, repo.name, cleanPath, repo.branch || "main");
        if (!String(file.content || "").includes(String(oldText || ""))) {
          throw new Error("Pôvodný úsek sa v súbore na GitHube nenašiel. Znova si súbor prečítaj.");
        }
        const proposal = buildCodeProposal({
          path: cleanPath,
          summary,
          oldText: String(oldText).slice(0, 6000),
          newText: String(newText).slice(0, 6000),
          source: "github-proposed",
          meta: { owner: repo.owner, repo: repo.name, branch: repo.branch || "main", baseSha: file.sha }
        });
        await saveRecord("code-proposals", proposal);
        onActivity({
          stage: "proposed",
          target: cleanPath,
          detail: `GitHub návrh pre ${cleanPath} čaká na schválenie a commit.`,
          proposalId: proposal.id,
          oldText: proposal.oldText,
          newText: proposal.newText,
          summary: proposal.summary
        });
        return {
          proposalId: proposal.id,
          path: cleanPath,
          repo: `${repo.owner}/${repo.name}`,
          status: "pending-user-approval",
          message: "Návrh pre GitHub je pripravený na schválenie."
        };
      }
    },
    {
      name: "github_create_file_proposal",
      description: "Vytvor návrh nového súboru (napr. index.html, style.css, game.js) v pripojenom GitHub repozitári na schválenie a commit.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Cesta nového súboru, napr. 'index.html' alebo 'games/dodge/game.js'." },
          summary: { type: "string", description: "Stručný popis súboru a správa commitu." },
          content: { type: "string", description: "Celý obsah nového súboru (do 16 000 znakov)." }
        },
        required: ["path", "summary", "content"]
      },
      execute: async ({ path, summary, content } = {}) => {
        const repo = getActiveRepo?.();
        if (!repo?.owner || !repo?.name) {
          throw new Error("Nie je vybraný žiadny GitHub repozitár.");
        }
        const cleanPath = normalizeRepoToolPath(path);
        const cleanContent = String(content || "").slice(0, 16000);
        onActivity({
          stage: "proposing",
          target: `${repo.owner}/${repo.name}/${cleanPath}`,
          detail: `Pripravujem nový súbor ${cleanPath}…`,
          oldText: "",
          newText: cleanContent,
          summary: String(summary || "").slice(0, 240)
        });
        const proposal = buildCodeProposal({
          path: cleanPath,
          summary,
          oldText: "",
          newText: cleanContent,
          source: "github-create",
          meta: { owner: repo.owner, repo: repo.name, branch: repo.branch || "main" }
        });
        await saveRecord("code-proposals", proposal);
        onActivity({
          stage: "proposed",
          target: cleanPath,
          detail: `Nový súbor ${cleanPath} čaká na schválenie a commit na GitHub.`,
          proposalId: proposal.id,
          oldText: "",
          newText: proposal.newText,
          summary: proposal.summary
        });
        return {
          proposalId: proposal.id,
          path: cleanPath,
          repo: `${repo.owner}/${repo.name}`,
          status: "pending-user-approval",
          message: "Nový súbor je pripravený na otestovanie v sandboxe a commit na GitHub."
        };
      }
    }
  ];
}
