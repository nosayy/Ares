import assert from "node:assert/strict";
import test from "node:test";
import { assertSafePublicUrl, isBlockedIp, readResponseBodyLimited } from "../server/webSafety.js";

test("web fetch body reader accepts content at the configured byte limit", async () => {
  const response = new Response("12345");
  const body = await readResponseBodyLimited(response, 5);
  assert.equal(body.toString("utf8"), "12345");
});

test("web fetch body reader cancels oversized responses and reports HTTP 413", async () => {
  const response = new Response("123456");
  await assert.rejects(
    readResponseBodyLimited(response, 5),
    (error) => error.statusCode === 413 && /1,5 MB/.test(error.message)
  );
});

test("web fetch rejects local, private and non-HTTP destinations", async () => {
  for (const url of [
    "http://127.0.0.1/",
    "http://10.0.0.5/",
    "http://169.254.169.254/latest/meta-data/",
    "http://[::1]/",
    "file:///etc/passwd"
  ]) {
    await assert.rejects(assertSafePublicUrl(url));
  }
  assert.equal((await assertSafePublicUrl("https://8.8.8.8/")).hostname, "8.8.8.8");
});

test("IP classifier blocks private IPv4 and IPv6 destinations", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "::1", "fe80::1", "fc00::1", "fd00::1", "::ffff:127.0.0.1"]) {
    assert.equal(isBlockedIp(ip), true, `${ip} must be blocked`);
  }
  assert.equal(isBlockedIp("8.8.8.8"), false);
  assert.equal(isBlockedIp("2606:4700:4700::1111"), false);
});
