import assert from "node:assert/strict";
import test from "node:test";
import {
  consumeOAuthState,
  createOAuthState,
  createSessionCookie,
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
  assert.deepEqual(readSessionCookie(cookie), {
    accessToken: token,
    mode: "pat",
    user: {
      login: "ares-user",
      name: "ARES User",
      avatarUrl: "https://avatars.githubusercontent.com/u/1"
    },
    expiresAt: readSessionCookie(cookie).expiresAt
  });
});

test("tampered, malformed and wrong-key session cookies are rejected", () => {
  const cookie = createSessionCookie({
    accessToken: "gho_example_oauth_token_value",
    mode: "oauth",
    user: { login: "ares-user" }
  });
  const last = cookie.at(-1);
  const tampered = cookie.slice(0, -1) + (last === "a" ? "b" : "a");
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
