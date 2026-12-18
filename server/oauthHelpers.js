import crypto from "node:crypto";

const STATE_TTL_MS = 10 * 60 * 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SESSION_COOKIE_LENGTH = 3500;
const DEVELOPMENT_SECRET = crypto.randomBytes(32);

export const STATE_COOKIE_NAME = "oauth_state_nonce";
export const SESSION_COOKIE_NAME = "oauth_session";

export function getCookieOptions(cookiePath = "/") {
  return {
    httpOnly: true,
    secure: process.env["NODE_ENV"] === "production",
    sameSite: "lax",
    path: cookiePath
  };
}

function getSessionKey() {
  const configured = process.env["SESSION_SECRET"]?.trim();
  if (configured) {
    if (configured.length < 32) {
      throw new Error("SESSION_SECRET musí obsahovať aspoň 32 znakov.");
    }
    return crypto.createHash("sha256").update(configured, "utf8").digest();
  }
  if (process.env["NODE_ENV"] === "production") {
    throw new Error("SESSION_SECRET nie je nakonfigurovaný.");
  }
  return DEVELOPMENT_SECRET;
}

export function isSessionSecretConfigured() {
  return process.env["NODE_ENV"] !== "production"
    || (typeof process.env["SESSION_SECRET"] === "string" && process.env["SESSION_SECRET"].trim().length >= 32);
}

export function getAppUrl() {
  const raw = process.env["APP_URL"] || "http://localhost:3000";
  return raw.replace(/\/+$/, "");
}

export function getExpectedOrigin() {
  return new URL(getAppUrl()).origin;
}

export function isAllowedRequestOrigin(originHeader) {
  if (!originHeader) return false;
  if (process.env["APP_URL"]) {
    return originHeader === getExpectedOrigin();
  }
  return originHeader === "http://localhost:3000" || originHeader === "http://127.0.0.1:3000";
}

export function getRedirectUri(callbackPath = "/auth/callback") {
  return `${getAppUrl()}${callbackPath}`;
}

function sha256Hex(value) {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function safeEqualHex(left, right) {
  if (!/^[a-f0-9]{64}$/i.test(left) || !/^[a-f0-9]{64}$/i.test(right)) return false;
  const leftBuffer = Buffer.from(left, "hex");
  const rightBuffer = Buffer.from(right, "hex");
  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

export function createOAuthState() {
  const timestamp = String(Date.now());
  const random = crypto.randomBytes(16).toString("hex");
  const nonce = crypto.randomBytes(32).toString("hex");
  const nonceHash = sha256Hex(nonce);
  const signature = crypto.createHmac("sha256", getSessionKey())
    .update(`${timestamp}.${random}.${nonceHash}`, "utf8")
    .digest("hex");
  return { state: `${timestamp}.${random}.${signature}`, nonce };
}

export function consumeOAuthState(incomingState, cookieNonce) {
  if (typeof incomingState !== "string" || typeof cookieNonce !== "string") return false;
  if (!/^[a-f0-9]{64}$/i.test(cookieNonce)) return false;
  const parts = incomingState.split(".");
  if (parts.length !== 3) return false;
  const [timestampText, random, signature] = parts;
  if (!/^\d{13}$/.test(timestampText) || !/^[a-f0-9]{32}$/i.test(random)) return false;
  const timestamp = Number(timestampText);
  const now = Date.now();
  if (!Number.isSafeInteger(timestamp) || timestamp > now + 30_000 || now - timestamp > STATE_TTL_MS) return false;

  const expected = crypto.createHmac("sha256", getSessionKey())
    .update(`${timestampText}.${random}.${sha256Hex(cookieNonce)}`, "utf8")
    .digest("hex");
  return safeEqualHex(expected, signature);
}

function normalizeSessionUser(user) {
  if (!user || typeof user !== "object") return null;
  const login = typeof user.login === "string" ? user.login.slice(0, 100) : "";
  if (!login) return null;
  return {
    login,
    name: typeof user.name === "string" ? user.name.slice(0, 120) : login,
    avatarUrl: typeof user.avatarUrl === "string" ? user.avatarUrl.slice(0, 500) : ""
  };
}

export function createSessionCookie({ accessToken, mode = "oauth", user = null }) {
  if (typeof accessToken !== "string" || accessToken.length < 10 || accessToken.length > 300) {
    throw new Error("Neplatný GitHub access token.");
  }
  if (mode !== "oauth" && mode !== "pat") {
    throw new Error("Neplatný typ GitHub relácie.");
  }

  const payload = Buffer.from(JSON.stringify({
    version: 1,
    accessToken,
    mode,
    user: normalizeSessionUser(user),
    expiresAt: Date.now() + SESSION_TTL_MS
  }), "utf8");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getSessionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(payload), cipher.final()]);
  const tag = cipher.getAuthTag();
  const cookie = `v1.${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
  if (cookie.length > MAX_SESSION_COOKIE_LENGTH) {
    throw new Error("GitHub relácia prekračuje bezpečný limit veľkosti cookie.");
  }
  return cookie;
}

export function readSessionCookie(cookie) {
  if (typeof cookie !== "string" || cookie.length < 40 || cookie.length > MAX_SESSION_COOKIE_LENGTH) return null;
  const parts = cookie.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") return null;
  try {
    const iv = Buffer.from(parts[1], "base64url");
    const tag = Buffer.from(parts[2], "base64url");
    const encrypted = Buffer.from(parts[3], "base64url");
    if (iv.length !== 12 || tag.length !== 16 || encrypted.length === 0) return null;
    const decipher = crypto.createDecipheriv("aes-256-gcm", getSessionKey(), iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    const payload = JSON.parse(decrypted.toString("utf8"));
    if (
      payload?.version !== 1 ||
      typeof payload.accessToken !== "string" ||
      payload.accessToken.length < 10 ||
      payload.accessToken.length > 300 ||
      !["oauth", "pat"].includes(payload.mode) ||
      !Number.isFinite(payload.expiresAt) ||
      payload.expiresAt <= Date.now()
    ) {
      return null;
    }
    return {
      accessToken: payload.accessToken,
      mode: payload.mode,
      user: normalizeSessionUser(payload.user),
      expiresAt: payload.expiresAt
    };
  } catch {
    return null;
  }
}

export function renderOAuthCallbackHtml(success, errorMessage = "") {
  const payload = success
    ? { type: "OAUTH_AUTH_SUCCESS" }
    : { type: "OAUTH_AUTH_ERROR", error: errorMessage || "Prihlásenie cez GitHub zlyhalo." };
  const safeJson = JSON.stringify(payload).replace(/</g, "\\u003c");
  const statusText = success
    ? "GitHub je pripojený. Toto okno sa automaticky zatvorí."
    : "Pripojenie zlyhalo. Toto okno môžeš zavrieť a skúsiť to znova.";

  return `<!doctype html>
<html lang="sk">
  <head><meta charset="utf-8" /><title>ARES GitHub OAuth</title></head>
  <body style="background:#0b0f16;color:#e6edf6;font-family:system-ui,sans-serif;padding:24px;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = "/";
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}
