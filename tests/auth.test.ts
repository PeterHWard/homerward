import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { Effect, ManagedRuntime } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { makeAppConfigLayer } from "../src/config.js";
import {
  encodePassword,
  generateSalt,
  sanitizeNextPath,
  signAuthToken,
  verifyAuthToken,
  verifyPassword,
} from "../src/features/auth/crypto.js";
import { AuthService } from "../src/features/auth/service.js";
import { handleHttpRequest, makeAppLayer } from "../src/index.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("auth crypto", () => {
  it("encodes and verifies PBKDF2-SHA512 password hashes", () => {
    const salt = generateSalt();
    const stored = encodePassword("correct-horse-battery", salt, 1000, 512);
    const parts = stored.split(":");
    expect(parts.length).toBe(3);
    expect(parts[0]).toBe("1000");
    expect(parts[1]).toBe(salt);
    expect(Buffer.from(parts[2]!, "base64").length).toBe(64);

    expect(verifyPassword("correct-horse-battery", stored, salt)).toBe(true);
    expect(verifyPassword("wrong-password", stored, salt)).toBe(false);
  });

  it("signs, verifies, and rejects tampered or expired HMAC auth tokens", () => {
    const secret = "test-secret-key";
    const token = signAuthToken(42, secret, 3600, 1_000_000);
    expect(verifyAuthToken(token, secret, 1_000_100)).toBe(42);
    expect(verifyAuthToken(token, "wrong-secret", 1_000_100)).toBeNull();
    expect(verifyAuthToken(`${token}x`, secret, 1_000_100)).toBeNull();
    expect(verifyAuthToken(token, secret, 1_003_601)).toBeNull();
  });

  it("sanitizes next redirect paths to local relative paths only", () => {
    expect(sanitizeNextPath("/finance/accounts/1")).toBe("/finance/accounts/1");
    expect(sanitizeNextPath("https://evil.example/")).toBe("/finance");
    expect(sanitizeNextPath("//evil.example/")).toBe("/finance");
    expect(sanitizeNextPath("/login")).toBe("/finance");
    expect(sanitizeNextPath("")).toBe("/finance");
  });
});

describe("SQLite auth permissions and HTTP middleware", () => {
  it("enforces permissioned user login, role checks, active flag, and session cookies", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "homerward-auth-"));
    tempDirs.push(dir);

    const configLayer = makeAppConfigLayer({
      dbPath: path.join(dir, "test.db"),
      auth: {
        enabled: true,
        cookieSecret: "super-secret-test-key",
        cookieName: "homerward_auth",
        cookieSecure: false,
        cookieMaxAgeSeconds: 3600,
        requiredRole: "USER",
        passwordIterations: 1000,
        passwordKeyLengthBits: 512,
      },
    });

    const runtime = ManagedRuntime.make(makeAppLayer(configLayer));
    const server = createServer((req, res) => {
      void runtime.runPromise(handleHttpRequest(req, res));
    });

    try {
      await runtime.runPromise(
        Effect.gen(function* () {
          const auth = yield* AuthService;
          yield* auth.createOrUpdateUser({
            email: "allowed@example.com",
            password: "StrongPassword123!",
            firstName: "Jane",
            lastName: "Doe",
            roles: ["USER"],
          });
          yield* auth.createOrUpdateUser({
            email: "admin@example.com",
            password: "AdminPassword123!",
            firstName: "Admin",
            lastName: "User",
            roles: ["ADMIN"],
          });
          yield* auth.createOrUpdateUser({
            email: "norole@example.com",
            password: "NoRolePassword123!",
            roles: ["GUEST"],
          });
          yield* auth.createOrUpdateUser({
            email: "disabled@example.com",
            password: "DisabledPassword123!",
            roles: ["USER"],
            isActive: false,
          });
        }),
      );

      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const { port } = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${port}`;

      // Health endpoint is public
      const healthRes = await fetch(`${base}/health`);
      expect(healthRes.status).toBe(200);
      expect(await healthRes.text()).toBe("OK");

      // Unauthenticated GET redirects to /login
      const unauthGet = await fetch(`${base}/finance`, { redirect: "manual" });
      expect(unauthGet.status).toBe(302);
      expect(unauthGet.headers.get("location")).toBe(
        "/login?next=%2Ffinance",
      );

      // Unauthenticated SSE GET returns 401
      const unauthSse = await fetch(`${base}/finance/cards`, {
        headers: { Accept: "text/event-stream" },
      });
      expect(unauthSse.status).toBe(401);

      // Unauthenticated POST returns 401
      const unauthPost = await fetch(`${base}/finance/accounts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      expect(unauthPost.status).toBe(401);

      // User without required role is rejected
      const noRoleLogin = await fetch(`${base}/login`, {
        method: "POST",
        redirect: "manual",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          email: "norole@example.com",
          password: "NoRolePassword123!",
          next: "/finance",
        }),
      });
      expect(noRoleLogin.status).toBe(403);

      // Inactive user is rejected
      const disabledLogin = await fetch(`${base}/login`, {
        method: "POST",
        redirect: "manual",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          email: "disabled@example.com",
          password: "DisabledPassword123!",
          next: "/finance",
        }),
      });
      expect(disabledLogin.status).toBe(403);

      // Permitted user logs in successfully and gets HttpOnly cookie
      const loginRes = await fetch(`${base}/login`, {
        method: "POST",
        redirect: "manual",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          email: "allowed@example.com",
          password: "StrongPassword123!",
          next: "/finance",
        }),
      });
      expect(loginRes.status).toBe(303);
      expect(loginRes.headers.get("location")).toBe("/finance");
      const setCookie = loginRes.headers.get("set-cookie") ?? "";
      expect(setCookie).toContain("homerward_auth=");
      expect(setCookie).toContain("HttpOnly");
      const cookiePair = setCookie.split(";")[0]!;

      // Authenticated GET succeeds and shows user name
      const dashRes = await fetch(`${base}/finance`, {
        headers: { Cookie: cookiePair },
      });
      expect(dashRes.status).toBe(200);
      const html = await dashRes.text();
      expect(html).toContain("Finance Tracker");
      expect(html).toContain("Jane Doe");

      // ADMIN role also satisfies USER requirement
      const adminLogin = await fetch(`${base}/login`, {
        method: "POST",
        redirect: "manual",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          email: "admin@example.com",
          password: "AdminPassword123!",
          next: "/finance",
        }),
      });
      expect(adminLogin.status).toBe(303);

      // Logout clears the cookie
      const logoutRes = await fetch(`${base}/logout`, {
        method: "POST",
        redirect: "manual",
        headers: { Cookie: cookiePair },
      });
      expect(logoutRes.status).toBe(303);
      expect(logoutRes.headers.get("set-cookie")).toContain("Max-Age=0");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await runtime.dispose();
    }
  });
});
