import assert from "node:assert/strict";
import test from "node:test";

const origin = process.env.TEST_API_URL;
assert.ok(origin, "Set TEST_API_URL to the disposable API.");

test("HTTP errors preserve their status, message, and middleware order", async () => {
  const cases = [
    { path: "/api/unrecognized", status: 404, message: "Route not found.", cache: "no-store" },
    { path: "/api/students", status: 401, message: "Sign in required.", cache: "no-store" },
    { path: "/api/auth/login", body: "{", status: 400, message: "Invalid JSON.", cache: null },
    { path: "/api/auth/login", body: JSON.stringify({ text: "a".repeat(17 * 1024) }),
      status: 413, message: "Request is too large.", cache: null },
  ];

  for (const { path, body, status, message, cache } of cases) {
    const response = await fetch(origin + path, body === undefined ? undefined : {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    assert.equal(response.status, status, path);
    assert.deepEqual(await response.json(), { error: message });
    assert.equal(response.headers.get("Cache-Control"), cache);
    assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
  }
});
