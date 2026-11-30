import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server.js";

const { proxy } = await import("../proxy.ts");
const { POST } = await import("../app/api/access-login/route.ts");
const base = "http://localhost:30141";

test("access login protects requests without putting credentials in URLs", async (t) => {
  const previous = process.env.PI_WEB_ACCESS_TOKEN;
  process.env.PI_WEB_ACCESS_TOKEN = "test-token";
  t.after(() => { if (previous === undefined) delete process.env.PI_WEB_ACCESS_TOKEN; else process.env.PI_WEB_ACCESS_TOKEN = previous; });
  const request = (path, options = {}) => new NextRequest(base + path, options);
  assert.equal(proxy(request("/api/home")).status, 401);
  const oldLink = proxy(request("/?token=test-token"));
  assert.equal(oldLink.status, 307);
  assert.equal(oldLink.headers.get("location"), `${base}/login`);
  assert.equal(oldLink.headers.get("set-cookie"), null);
  assert.equal(proxy(request("/api/home", { headers: { authorization: "Bearer test-token" } })).status, 200);
  assert.equal(proxy(request("/api/home", { headers: { "x-pi-web-token": "test-token" } })).status, 200);
  const rewritten = proxy(new NextRequest("http://localhost:30141/", { headers: { host: "127.0.0.1:30141" } }));
  assert.equal(rewritten.headers.get("location"), "http://127.0.0.1:30141/login");
  const login = (body, origin = base) => request("/api/access-login", {
    method: "POST", headers: { host: "localhost:30141", origin, "content-type": "application/x-www-form-urlencoded" }, body,
  });
  assert.equal((await POST(login("token=test-token", "https://attacker.example"))).status, 403);
  assert.equal((await POST(login("token="))).status, 303);
  assert.equal((await POST(login("token=wrong"))).headers.get("location"), `${base}/login?error=1`);
  assert.equal((await POST(login(`token=${"x".repeat(4097)}`))).status, 413);
  const accepted = await POST(login("token=test-token"));
  assert.equal(accepted.status, 303);
  const cookie = accepted.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=strict/i);
  assert.equal(proxy(request("/api/home", { headers: { cookie: cookie.split(";")[0] } })).status, 200);
  const httpsLogin = new NextRequest("https://example.test/api/access-login", {
    method: "POST", headers: { host: "example.test", origin: "https://example.test", "content-type": "application/x-www-form-urlencoded" }, body: "token=test-token",
  });
  const secure = await POST(httpsLogin);
  assert.equal(secure.headers.get("location"), "https://example.test/");
  assert.match(secure.headers.get("set-cookie"), /; Secure/i);
});
