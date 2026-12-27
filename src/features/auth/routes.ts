import type { IncomingMessage } from "node:http";
import { Effect } from "effect";
import {
  SECURITY_HEADERS,
  sendHtml,
  sendRedirect,
  sendText,
} from "../../http/datastar.js";
import type { Route } from "../../http/router.js";
import { sanitizeNextPath } from "./crypto.js";
import { AuthService } from "./service.js";
import { renderLoginPage } from "./views.js";

const readFormBody = (
  req: IncomingMessage,
): Effect.Effect<URLSearchParams, Error> =>
  Effect.tryPromise({
    try: () =>
      new Promise<URLSearchParams>((resolve, reject) => {
        const chunks: Buffer[] = [];
        req.on("data", (chunk: Buffer | string) => {
          chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
        });
        req.on("end", () => {
          resolve(new URLSearchParams(Buffer.concat(chunks).toString("utf-8")));
        });
        req.on("error", reject);
      }),
    catch: (cause) =>
      new Error(`Failed to read login form body: ${String(cause)}`),
  });

export const authRoutes: ReadonlyArray<Route<AuthService>> = [
  {
    method: "GET",
    pattern: "/health",
    handler: ({ res }) =>
      Effect.gen(function* () {
        const auth = yield* AuthService;
        const ok = yield* auth.checkReady();
        yield* sendText(
          res,
          ok ? 200 : 503,
          "text/plain; charset=utf-8",
          ok ? "OK" : "KO",
        );
      }),
  },
  {
    method: "GET",
    pattern: "/login",
    handler: ({ req, res, url }) =>
      Effect.gen(function* () {
        const auth = yield* AuthService;
        const next = sanitizeNextPath(url.searchParams.get("next"));
        if (!auth.enabled) {
          yield* sendRedirect(res, next);
          return;
        }
        const existing = yield* auth.authenticateRequest(req).pipe(Effect.either);
        if (existing._tag === "Right" && existing.right) {
          yield* sendRedirect(res, next);
          return;
        }
        yield* sendHtml(res, 200, renderLoginPage({ next }));
      }),
  },
  {
    method: "POST",
    pattern: "/login",
    handler: ({ req, res }) =>
      Effect.gen(function* () {
        const auth = yield* AuthService;
        const form = yield* readFormBody(req);
        const email = form.get("email") ?? "";
        const password = form.get("password") ?? "";
        const next = sanitizeNextPath(form.get("next"));

        if (!auth.enabled) {
          yield* sendRedirect(res, next);
          return;
        }

        const outcome = yield* auth
          .verifyLogin(email, password)
          .pipe(Effect.either);

        if (outcome._tag === "Left") {
          yield* sendHtml(
            res,
            500,
            renderLoginPage({
              error: "Unable to verify credentials right now. Please try again.",
              email,
              next,
            }),
          );
          return;
        }

        if (!outcome.right) {
          yield* sendHtml(
            res,
            403,
            renderLoginPage({
              error: "Invalid email or password.",
              email,
              next,
            }),
          );
          return;
        }

        const cookie = auth.createSessionCookie(outcome.right.id, req);
        res.writeHead(303, {
          ...SECURITY_HEADERS,
          Location: next,
          "Set-Cookie": cookie,
        });
        res.end();
      }),
  },
  {
    method: "POST",
    pattern: "/logout",
    handler: ({ req, res }) =>
      Effect.gen(function* () {
        const auth = yield* AuthService;
        const cookie = auth.clearSessionCookie(req);
        res.writeHead(303, {
          ...SECURITY_HEADERS,
          Location: "/login",
          ...(cookie ? { "Set-Cookie": cookie } : {}),
        });
        res.end();
      }),
  },
];
