import assert from "node:assert/strict";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import test from "node:test";
import {
  consumeOAuthState,
  createOAuthState,
  createSessionCookie,
  getCookieOptions,
  readSessionCookie
} from "../server/oauthHelpers.js";

process.env["SESSION_SECRET"] = "ares-test-secret-with-at-least-32-characters";

test("OAuth state is signed, time-bounded and bound to its HttpOnly nonce", () => {
  const { state, nonce } = createOAuthState();
  assert.equal(consumeOAuthState(state, nonce), true);
  assert.equal(consumeOAuthState(state, "0".repeat(64)), false);
  assert.equal(consumeOAuthState(state + "x", nonce), false);
  assert.equal(consumeOAuthState("", nonce), false);
  assert.equal(consumeOAuthState(state, ""), false);

  const oldTimestamp = String(Date.now() - 11 * 60 * 1000);
  const random = "a".repeat(32);
  const nonceHash = crypto.createHash("sha256").update(nonce, "utf8").digest("hex");
  const signature = crypto.createHmac("sha256", process.env["SESSION_SECRET"])
    .update(`${oldTimestamp}.${random}.${nonceHash}`, "utf8")
    .digest("hex");
  assert.equal(consumeOAuthState(`${oldTimestamp}.${random}.${signature}`, nonce), false);
});

test("GitHub session cookie encrypts the access token and restores a bounded session", () => {
  const token = "ghp_example_token_value_that_is_not_plaintext";
  const cookie = createSessionCookie({
    accessToken: token,
    mode: "pat",
    user: { login: "ares-user", name: "ARES User", avatarUrl: "https://avatars.githubusercontent.com/u/1" }
  });

  assert.ok(cookie.length < 3500);
  assert.equal(cookie.includes(token), false, "access token must not be readable in the cookie");
  const session = readSessionCookie(cookie);
  assert.ok(session && session.expiresAt > Date.now());
  assert.equal(session.accessToken, token);
  assert.equal(session.mode, "pat");
  assert.deepEqual(session.user, {
    login: "ares-user",
    name: "ARES User",
    avatarUrl: "https://avatars.githubusercontent.com/u/1"
  });
});

test("tampered, malformed and wrong-key session cookies are rejected", () => {
  const cookie = createSessionCookie({
    accessToken: "gho_example_oauth_token_value",
    mode: "oauth",
    user: { login: "ares-user" }
  });
  const parts = cookie.split(".");
  const firstCipherChar = parts[3][0];
  parts[3] = (firstCipherChar === "a" ? "b" : "a") + parts[3].slice(1);
  const tampered = parts.join(".");
  assert.equal(readSessionCookie(tampered), null);
  assert.equal(readSessionCookie("not-a-session-cookie"), null);

  const originalSecret = process.env["SESSION_SECRET"];
  process.env["SESSION_SECRET"] = "different-secret-with-at-least-32-characters";
  assert.equal(readSessionCookie(cookie), null);
  process.env["SESSION_SECRET"] = originalSecret;
});

test("session creation rejects invalid tokens and modes", () => {
  assert.throws(() => createSessionCookie({ accessToken: "short", mode: "pat" }), /access token/);
  assert.throws(() => createSessionCookie({ accessToken: "ghp_example_token_value", mode: "admin" }), /typ GitHub relácie/);
});

test("OAuth state and encrypted sessions survive a fresh server process", () => {
  const script = `
    import { createOAuthState, createSessionCookie } from "./server/oauthHelpers.js";
    const auth = createOAuthState();
    const cookie = createSessionCookie({ accessToken: "gho_cross_process_test_token", mode: "oauth", user: { login: "restart-test" } });
    process.stdout.write(JSON.stringify({ ...auth, cookie }));
  `;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: process.cwd(),
    encoding: "utf8",
    env: { ...process.env, SESSION_SECRET: process.env["SESSION_SECRET"] }
  });
  assert.equal(child.status, 0, child.stderr);
  const generated = JSON.parse(child.stdout);
  assert.equal(consumeOAuthState(generated.state, generated.nonce), true);
  assert.equal(readSessionCookie(generated.cookie)?.accessToken, "gho_cross_process_test_token");
});

test("GitHub auth cookies are HttpOnly, SameSite=Lax and Secure in production", () => {
  const previous = process.env["NODE_ENV"];
  try {
    process.env["NODE_ENV"] = "production";
    assert.deepEqual(getCookieOptions(), {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/"
    });
    assert.deepEqual(getCookieOptions("/auth/callback"), {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/auth/callback"
    });
    process.env["NODE_ENV"] = "development";
    assert.equal(getCookieOptions().secure, false);
  } finally {
    if (previous === undefined) delete process.env["NODE_ENV"];
    else process.env["NODE_ENV"] = previous;
  }
});
