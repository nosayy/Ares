import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import cookieParser from "cookie-parser";
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  createSessionCookie,
  getRedirectUri,
  isAllowedRequestOrigin,
  isSessionSecretConfigured,
  readSessionCookie,
  renderOAuthCallbackHtml
} from "./server/oauthHelpers.js";
import { assertSafePublicUrl, extractReadableWebContent } from "./server/webSafety.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PROVIDER_AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
const PROVIDER_TOKEN_URL = "https://github.com/login/oauth/access_token";
const PROVIDER_SCOPE = "repo read:user";

const BASE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: "none",
  path: "/"
};

const STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: "none",
  path: "/auth/callback"
};

const app = express();
app.set("trust proxy", 1);
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());

// Platform-neutral readiness probe for managed Node.js hosting.
app.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok", service: "ares-api" });
});

function isValidRepoSegment(value) {
  return typeof value === "string" && /^[a-zA-Z0-9._-]{1,100}$/.test(value);
}

function isValidRepoFilePath(filePath) {
  if (typeof filePath !== "string") return false;
  const trimmed = filePath.trim();
  if (!trimmed || trimmed.startsWith("/") || trimmed.includes("..") || trimmed.includes("\0") || trimmed.length > 400) {
    return false;
  }
  return true;
}

async function githubFetch(url, token, options = {}) {
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "ARES-Game-Studio/1.0",
    "X-GitHub-Api-Version": "2022-11-28",
    ...(options.headers || {})
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(url, { ...options, headers });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { message: text };
  }
  return { response, data };
}

function requireOriginForMutation(req, res, next) {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: "Nepovolený pôvod požiadavky (Origin mismatch)." });
    return;
  }
  next();
}

function requireGitHubSession(req, res, next) {
  const sid = req.cookies?.[SESSION_COOKIE_NAME];
  const session = readSessionCookie(sid);
  if (!session?.accessToken) {
    res.status(401).json({ error: "GitHub nie je pripojený. Pripoj svoj účet v časti GitHub." });
    return;
  }
  req.githubSession = session;
  next();
}

app.get("/api/auth/url", (_req, res) => {
  const clientId = process.env["GITHUB_CLIENT_ID"];
  if (!clientId) {
    res.status(400).json({
      configured: false,
      error: "GITHUB_CLIENT_ID nie je nastavené v Secrets. Môžeš zadať GitHub OAuth údaje v nastaveniach alebo sa pripojiť cez bezpečný osobný token relácie."
    });
    return;
  }

  if (!isSessionSecretConfigured()) {
    res.status(503).json({ configured: false, error: "Na hostingu nastav SESSION_SECRET s aspoň 32 znakmi." });
    return;
  }

  const { state, nonce } = createOAuthState();
  res.cookie(STATE_COOKIE_NAME, nonce, {
    ...STATE_COOKIE_BASE,
    maxAge: 10 * 60 * 1000
  });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getRedirectUri("/auth/callback"),
    response_type: "code",
    scope: PROVIDER_SCOPE,
    state
  });
  res.json({ configured: true, url: `${PROVIDER_AUTHORIZE_URL}?${params.toString()}` });
});

app.get(["/auth/callback", "/auth/callback/"], async (req, res) => {
  const error = typeof req.query["error"] === "string" ? req.query["error"] : undefined;
  const code = typeof req.query["code"] === "string" ? req.query["code"] : undefined;
  const state = typeof req.query["state"] === "string" ? req.query["state"] : undefined;
  const stateNonce = req.cookies?.[STATE_COOKIE_NAME];

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);

  if (error || !code || !consumeOAuthState(state, stateNonce)) {
    res.status(400).type("html").send(renderOAuthCallbackHtml(false, error || "Neplatný OAuth stav."));
    return;
  }

  try {
    const tokenResp = await fetch(PROVIDER_TOKEN_URL, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: process.env["GITHUB_CLIENT_ID"] || "",
        client_secret: process.env["GITHUB_CLIENT_SECRET"] || "",
        code,
        redirect_uri: getRedirectUri("/auth/callback")
      })
    });

    const tokenData = await tokenResp.json();
    if (!tokenResp.ok || !tokenData.access_token) {
      throw new Error(tokenData.error_description || tokenData.error || "Výmena OAuth tokenu zlyhala.");
    }

    const { response: userResp, data: userData } = await githubFetch("https://api.github.com/user", tokenData.access_token);
    const user = userResp.ok && userData?.login
      ? { login: userData.login, name: userData.name || userData.login, avatarUrl: userData.avatar_url || "" }
      : null;

    const sessionCookie = createSessionCookie({ accessToken: tokenData.access_token, mode: "oauth", user });
    res.cookie(SESSION_COOKIE_NAME, sessionCookie, {
      ...BASE_COOKIE_OPTIONS,
      maxAge: 7 * 24 * 60 * 60 * 1000
    });
    res.type("html").send(renderOAuthCallbackHtml(true));
  } catch (err) {
    console.error("GitHub OAuth callback error:", err);
    res.status(500).type("html").send(renderOAuthCallbackHtml(false, "Výmena OAuth tokenu zlyhala."));
  }
});

app.get("/api/auth/status", (req, res) => {
  const sid = req.cookies?.[SESSION_COOKIE_NAME];
  const session = readSessionCookie(sid);
  res.json({
    connected: Boolean(session?.accessToken),
    mode: session?.mode || null,
    user: session?.user || null,
    oauthConfigured: Boolean(process.env["GITHUB_CLIENT_ID"] && process.env["GITHUB_CLIENT_SECRET"])
  });
});

app.post("/api/auth/logout", requireOriginForMutation, (req, res) => {
  const sid = req.cookies?.[SESSION_COOKIE_NAME];
  res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
  res.json({ ok: true });
});

app.post("/api/github/token-session", requireOriginForMutation, async (req, res) => {
  if (!isSessionSecretConfigured()) {
    res.status(503).json({ error: "Na hostingu nastav SESSION_SECRET s aspoň 32 znakmi." });
    return;
  }
  const token = typeof req.body?.token === "string" ? req.body.token.trim() : "";
  if (token.length < 10 || token.length > 300) {
    res.status(400).json({ error: "Zadaj platný GitHub Personal Access Token." });
    return;
  }
  try {
    const { response, data } = await githubFetch("https://api.github.com/user", token);
    if (!response.ok || !data?.login) {
      res.status(401).json({ error: data?.message || "GitHub token nie je platný alebo vypršal." });
      return;
    }
    const user = { login: data.login, name: data.name || data.login, avatarUrl: data.avatar_url || "" };
    const sessionCookie = createSessionCookie({ accessToken: token, mode: "pat", user });
    res.cookie(SESSION_COOKIE_NAME, sessionCookie, {
      ...BASE_COOKIE_OPTIONS,
      maxAge: 7 * 24 * 60 * 60 * 1000
    });
    res.json({ connected: true, mode: "pat", user });
  } catch (error) {
    res.status(500).json({ error: error?.message || "Overenie GitHub tokenu zlyhalo." });
  }
});

app.get("/api/github/repos", requireGitHubSession, async (req, res) => {
  try {
    const { response, data } = await githubFetch(
      "https://api.github.com/user/repos?sort=updated&per_page=40&affiliation=owner,collaborator,organization_member",
      req.githubSession.accessToken
    );
    if (!response.ok) {
      res.status(response.status).json({ error: data?.message || "Nepodarilo sa načítať repozitáre." });
      return;
    }
    const repos = (Array.isArray(data) ? data : []).map((repo) => ({
      id: repo.id,
      fullName: repo.full_name,
      owner: repo.owner?.login || "",
      name: repo.name,
      private: Boolean(repo.private),
      defaultBranch: repo.default_branch || "main",
      description: repo.description || "",
      updatedAt: repo.updated_at,
      htmlUrl: repo.html_url
    }));
    res.json({ repos });
  } catch (error) {
    res.status(500).json({ error: error?.message || "Chyba pri načítaní repozitárov." });
  }
});

app.post("/api/github/repos", requireOriginForMutation, requireGitHubSession, async (req, res) => {
  const name = String(req.body?.name || "").trim();
  const description = String(req.body?.description || "").trim().slice(0, 200);
  const isPrivate = Boolean(req.body?.private);
  if (!isValidRepoSegment(name)) {
    res.status(400).json({ error: "Zadaj platný názov repozitára (písmená, čísla, pomlčka alebo bodka)." });
    return;
  }
  try {
    const { response, data } = await githubFetch(
      "https://api.github.com/user/repos",
      req.githubSession.accessToken,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          description: description || "Hra vytvorená v ARES Game Studio",
          private: isPrivate,
          auto_init: true
        })
      }
    );
    if (!response.ok) {
      res.status(response.status).json({ error: data?.errors?.[0]?.message || data?.message || "Vytvorenie repozitára zlyhalo." });
      return;
    }
    res.json({
      ok: true,
      repo: {
        id: data.id,
        fullName: data.full_name,
        owner: data.owner?.login || "",
        name: data.name,
        private: Boolean(data.private),
        defaultBranch: data.default_branch || "main",
        description: data.description || "",
        htmlUrl: data.html_url
      }
    });
  } catch (error) {
    res.status(500).json({ error: error?.message || "Vytvorenie repozitára zlyhalo." });
  }
});

app.get("/api/github/branches", requireGitHubSession, async (req, res) => {
  const owner = String(req.query["owner"] || "");
  const repo = String(req.query["repo"] || "");
  if (!isValidRepoSegment(owner) || !isValidRepoSegment(repo)) {
    res.status(400).json({ error: "Neplatný názov repozitára." });
    return;
  }
  try {
    const { response, data } = await githubFetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches?per_page=30`,
      req.githubSession.accessToken
    );
    if (!response.ok) {
      res.status(response.status).json({ error: data?.message || "Nepodarilo sa načítať vetvy." });
      return;
    }
    res.json({
      branches: (Array.isArray(data) ? data : []).map((branch) => ({
        name: branch.name,
        sha: branch.commit?.sha || ""
      }))
    });
  } catch (error) {
    res.status(500).json({ error: error?.message || "Chyba pri načítaní vetiev." });
  }
});

app.get("/api/github/tree", requireGitHubSession, async (req, res) => {
  const owner = String(req.query["owner"] || "");
  const repo = String(req.query["repo"] || "");
  const branch = String(req.query["branch"] || "main");
  if (!isValidRepoSegment(owner) || !isValidRepoSegment(repo) || !/^[\w./-]{1,120}$/.test(branch)) {
    res.status(400).json({ error: "Neplatné parametre repozitára alebo vetvy." });
    return;
  }
  try {
    const { response, data } = await githubFetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
      req.githubSession.accessToken
    );
    if (!response.ok) {
      res.status(response.status).json({ error: data?.message || "Nepodarilo sa načítať strom súborov." });
      return;
    }
    const entries = (Array.isArray(data?.tree) ? data.tree : [])
      .filter((item) => item.type === "blob")
      .slice(0, 500)
      .map((item) => ({ path: item.path, size: item.size || 0, sha: item.sha }));
    res.json({
      truncated: Boolean(data?.truncated),
      files: entries
    });
  } catch (error) {
    res.status(500).json({ error: error?.message || "Chyba pri načítaní súborov repozitára." });
  }
});

app.get("/api/github/file", requireGitHubSession, async (req, res) => {
  const owner = String(req.query["owner"] || "");
  const repo = String(req.query["repo"] || "");
  const filePath = String(req.query["path"] || "");
  const ref = String(req.query["ref"] || "main");
  if (!isValidRepoSegment(owner) || !isValidRepoSegment(repo) || !isValidRepoFilePath(filePath) || !/^[\w./-]{1,120}$/.test(ref)) {
    res.status(400).json({ error: "Neplatná cesta alebo parametre súboru." });
    return;
  }
  try {
    const encodedPath = filePath.split("/").map(encodeURIComponent).join("/");
    const { response, data } = await githubFetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`,
      req.githubSession.accessToken
    );
    if (!response.ok) {
      res.status(response.status).json({ error: data?.message || "Súbor sa nepodarilo načítať." });
      return;
    }
    if (Array.isArray(data) || data?.type !== "file") {
      res.status(400).json({ error: "Vybraná položka nie je textový súbor." });
      return;
    }
    if (Number(data.size || 0) > 300000) {
      res.status(413).json({ error: "Súbor je príliš veľký na bezpečnú úpravu v prehliadači (limit 300 KB)." });
      return;
    }
    const content = data.encoding === "base64"
      ? Buffer.from(String(data.content || "").replace(/\n/g, ""), "base64").toString("utf8")
      : String(data.content || "");
    res.json({ path: data.path, sha: data.sha, size: data.size, content, htmlUrl: data.html_url });
  } catch (error) {
    res.status(500).json({ error: error?.message || "Chyba pri čítaní súboru." });
  }
});

app.post("/api/github/commit", requireOriginForMutation, requireGitHubSession, async (req, res) => {
  const { owner, repo, path: filePath, content, message, sha, branch = "main", newBranch = "" } = req.body || {};
  if (!isValidRepoSegment(owner) || !isValidRepoSegment(repo) || !isValidRepoFilePath(filePath)) {
    res.status(400).json({ error: "Neplatný repozitár alebo cesta súboru." });
    return;
  }
  if (typeof content !== "string" || content.length > 350000) {
    res.status(400).json({ error: "Obsah súboru je neplatný alebo príliš veľký." });
    return;
  }
  const commitMessage = String(message || "").trim().slice(0, 200);
  if (commitMessage.length < 4) {
    res.status(400).json({ error: "Zadaj stručnú správu commitu (min. 4 znaky)." });
    return;
  }
  const targetBranch = String(newBranch || branch || "main").trim();
  if (!/^[\w./-]{1,120}$/.test(targetBranch) || !/^[\w./-]{1,120}$/.test(String(branch))) {
    res.status(400).json({ error: "Neplatný názov vetvy." });
    return;
  }

  try {
    if (newBranch && newBranch !== branch) {
      const refResp = await githubFetch(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${encodeURIComponent(branch)}`,
        req.githubSession.accessToken
      );
      if (!refResp.response.ok || !refResp.data?.object?.sha) {
        res.status(refResp.response.status).json({ error: refResp.data?.message || "Zdrojová vetva sa nenašla." });
        return;
      }
      const createBranchResp = await githubFetch(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/refs`,
        req.githubSession.accessToken,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ref: `refs/heads/${targetBranch}`,
            sha: refResp.data.object.sha
          })
        }
      );
      if (!createBranchResp.response.ok && createBranchResp.response.status !== 422) {
        res.status(createBranchResp.response.status).json({ error: createBranchResp.data?.message || "Nepodarilo sa vytvoriť novú vetvu." });
        return;
      }
    }

    const encodedPath = filePath.split("/").map(encodeURIComponent).join("/");
    const payload = {
      message: commitMessage,
      content: Buffer.from(content, "utf8").toString("base64"),
      branch: targetBranch,
      ...(sha ? { sha } : {})
    };
    const { response, data } = await githubFetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}`,
      req.githubSession.accessToken,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      }
    );
    if (!response.ok) {
      res.status(response.status).json({ error: data?.message || "Commit na GitHub zlyhal." });
      return;
    }
    res.json({
      ok: true,
      branch: targetBranch,
      path: data.content?.path || filePath,
      sha: data.content?.sha || "",
      commitSha: data.commit?.sha || "",
      commitUrl: data.commit?.html_url || ""
    });
  } catch (error) {
    res.status(500).json({ error: error?.message || "Odoslanie commitu zlyhalo." });
  }
});

app.get("/api/github/activity", requireGitHubSession, async (req, res) => {
  const owner = String(req.query["owner"] || "");
  const repo = String(req.query["repo"] || "");
  const branch = String(req.query["branch"] || "main");
  if (!isValidRepoSegment(owner) || !isValidRepoSegment(repo) || !/^[\w./-]{1,120}$/.test(branch)) {
    res.status(400).json({ error: "Neplatné parametre repozitára alebo vetvy." });
    return;
  }
  try {
    const [commitsRes, runsRes] = await Promise.all([
      githubFetch(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits?sha=${encodeURIComponent(branch)}&per_page=8`,
        req.githubSession.accessToken
      ),
      githubFetch(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/runs?per_page=6`,
        req.githubSession.accessToken
      )
    ]);

    const commits = commitsRes.response.ok && Array.isArray(commitsRes.data)
      ? commitsRes.data.map((item) => ({
        sha: String(item.sha || "").slice(0, 7),
        fullSha: String(item.sha || ""),
        message: String(item.commit?.message || "").split("\n")[0].slice(0, 140),
        author: String(item.commit?.author?.name || item.author?.login || "Neznámy"),
        date: item.commit?.author?.date || "",
        htmlUrl: item.html_url || ""
      }))
      : [];

    const runs = runsRes.response.ok && Array.isArray(runsRes.data?.workflow_runs)
      ? runsRes.data.workflow_runs.map((run) => ({
        id: run.id,
        name: String(run.name || "Workflow").slice(0, 80),
        status: String(run.status || "unknown"),
        conclusion: run.conclusion ? String(run.conclusion) : null,
        branch: String(run.head_branch || ""),
        createdAt: run.created_at || "",
        htmlUrl: run.html_url || ""
      }))
      : [];

    res.json({ commits, runs });
  } catch (error) {
    res.status(500).json({ error: error?.message || "Nepodarilo sa načítať aktivitu repozitára." });
  }
});

app.post("/api/github/pull-request", requireOriginForMutation, requireGitHubSession, async (req, res) => {
  const { owner, repo, title, body = "", head, base } = req.body || {};
  if (!isValidRepoSegment(owner) || !isValidRepoSegment(repo)) {
    res.status(400).json({ error: "Neplatný názov repozitára." });
    return;
  }
  const cleanHead = String(head || "").trim();
  const cleanBase = String(base || "main").trim();
  if (!/^[\w./-]{1,120}$/.test(cleanHead) || !/^[\w./-]{1,120}$/.test(cleanBase) || cleanHead === cleanBase) {
    res.status(400).json({ error: "Vyber odlišnú zdrojovú a cieľovú vetvu pre Pull Request." });
    return;
  }
  const cleanTitle = String(title || "").trim().slice(0, 160);
  if (cleanTitle.length < 3) {
    res.status(400).json({ error: "Zadaj názov Pull Requestu (min. 3 znaky)." });
    return;
  }
  const cleanBody = String(body || "").trim().slice(0, 2000);

  try {
    const { response, data } = await githubFetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls`,
      req.githubSession.accessToken,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: cleanTitle,
          body: cleanBody,
          head: cleanHead,
          base: cleanBase
        })
      }
    );
    if (!response.ok) {
      res.status(response.status).json({ error: data?.errors?.[0]?.message || data?.message || "Vytvorenie Pull Requestu zlyhalo." });
      return;
    }
    res.json({
      ok: true,
      number: data.number,
      title: data.title,
      htmlUrl: data.html_url || ""
    });
  } catch (error) {
    res.status(500).json({ error: error?.message || "Vytvorenie Pull Requestu zlyhalo." });
  }
});

app.post("/api/web/fetch", requireOriginForMutation, async (req, res) => {
  const rawUrl = String(req.body?.url || "").trim();
  try {
    const safeUrl = await assertSafePublicUrl(rawUrl);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    let response;
    try {
      response = await fetch(safeUrl.href, {
        signal: controller.signal,
        redirect: "manual",
        headers: {
          "User-Agent": "ARES-Learning-Bot/1.0 (+https://github.com/nosayy/Ares)",
          Accept: "text/html,text/plain,application/json,text/markdown;q=0.9"
        }
      });
    } finally {
      clearTimeout(timeout);
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) throw new Error("Stránka presmerovala bez cieľovej adresy.");
      const redirectUrl = await assertSafePublicUrl(new URL(location, safeUrl).href);
      response = await fetch(redirectUrl.href, {
        redirect: "error",
        headers: { "User-Agent": "ARES-Learning-Bot/1.0" }
      });
    }
    if (!response.ok) {
      res.status(400).json({ error: `Stránku sa nepodarilo načítať (HTTP ${response.status}).` });
      return;
    }
    const contentType = response.headers.get("content-type") || "text/plain";
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > 1500000) {
      res.status(413).json({ error: "Stránka je príliš veľká na spracovanie (limit 1,5 MB)." });
      return;
    }
    const rawText = new TextDecoder("utf-8", { fatal: false }).decode(buffer);
    const extracted = extractReadableWebContent(rawText, contentType, safeUrl.href);
    if (!extracted.content || extracted.content.length < 20) {
      res.status(422).json({ error: "Zo stránky sa nepodarilo extrahovať čitateľný text." });
      return;
    }
    res.json({
      url: safeUrl.href,
      title: extracted.title,
      summary: extracted.summary,
      content: extracted.content
    });
  } catch (error) {
    const status = error?.name === "AbortError" ? 408 : 400;
    res.status(status).json({ error: error?.message || "Načítanie stránky zlyhalo." });
  }
});

app.get("/api/web/search", async (req, res) => {
  const query = String(req.query["q"] || "").trim().slice(0, 140);
  if (query.length < 2) {
    res.status(400).json({ error: "Zadaj aspoň 2 znaky na vyhľadávanie." });
    return;
  }
  try {
    const [skWiki, enWiki, ghResults, mdnResults] = await Promise.all([
      (async () => {
        try {
          const resp = await fetch(`https://sk.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=2&format=json&utf8=1`, { headers: { "User-Agent": "ARES-Learning-Bot/1.0" } });
          if (!resp.ok) return [];
          const data = await resp.json();
          return (data?.query?.search || []).map((item) => ({
            source: "Wikipedia (SK)",
            title: item.title,
            snippet: String(item.snippet || "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim(),
            url: `https://sk.wikipedia.org/wiki/${encodeURIComponent(String(item.title || "").replace(/ /g, "_"))}`
          }));
        } catch { return []; }
      })(),
      (async () => {
        try {
          const resp = await fetch(`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=2&format=json&utf8=1`, { headers: { "User-Agent": "ARES-Learning-Bot/1.0" } });
          if (!resp.ok) return [];
          const data = await resp.json();
          return (data?.query?.search || []).map((item) => ({
            source: "Wikipedia (EN)",
            title: item.title,
            snippet: String(item.snippet || "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim(),
            url: `https://en.wikipedia.org/wiki/${encodeURIComponent(String(item.title || "").replace(/ /g, "_"))}`
          }));
        } catch { return []; }
      })(),
      (async () => {
        try {
          const resp = await fetch(`https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&sort=stars&order=desc&per_page=3`, { headers: { Accept: "application/vnd.github+json", "User-Agent": "ARES-Game-Studio/1.0" } });
          if (!resp.ok) return [];
          const data = await resp.json();
          return (data?.items || []).slice(0, 3).map((repo) => ({
            source: "GitHub",
            title: repo.full_name,
            snippet: repo.description || "Otvorený repozitár na GitHube",
            url: `https://raw.githubusercontent.com/${repo.full_name}/${repo.default_branch || "main"}/README.md`
          }));
        } catch { return []; }
      })(),
      (async () => {
        try {
          const resp = await fetch(`https://developer.mozilla.org/api/v1/search?q=${encodeURIComponent(query)}&locale=en-US&size=3`, { headers: { "User-Agent": "ARES-Learning-Bot/1.0" } });
          if (!resp.ok) return [];
          const data = await resp.json();
          return (data?.documents || []).filter((doc) => doc?.mdn_url).slice(0, 3).map((doc) => ({
            source: "MDN Web Docs",
            title: doc.title || "MDN dokumentácia",
            snippet: String(doc.summary || "").replace(/\s+/g, " ").trim(),
            url: `https://developer.mozilla.org${doc.mdn_url}`
          }));
        } catch { return []; }
      })()
    ]);

    const results = [...mdnResults, ...ghResults, ...skWiki, ...enWiki].slice(0, 10);
    res.json({ query, results });
  } catch (error) {
    res.status(500).json({ error: error?.message || "Vyhľadávanie na internete zlyhalo." });
  }
});

app.use(express.static(__dirname));

app.get(/.*/, (req, res, next) => {
  if (req.path.startsWith("/src/") || req.path.startsWith("/assets/") || req.path.startsWith("/tests/") || req.path.startsWith("/scripts/") || req.path.startsWith("/api/") || req.path.startsWith("/auth/") || req.path.includes(".")) {
    return next();
  }
  res.sendFile(path.join(__dirname, "index.html"));
});

const PORT = Number(process.env["PORT"] || 3000);
app.listen(PORT, "0.0.0.0", () => {
  console.log(`ARES Game Studio running at http://0.0.0.0:${PORT}`);
});
