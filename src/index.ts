import { readFileSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import path from "node:path";
import { Effect, Layer, ManagedRuntime } from "effect";
import { AppConfig, AppConfigLive } from "./config.js";
import { AppDatabaseLive } from "./db.js";
import { AuthRepositoryLive } from "./features/auth/repository.js";
import { authRoutes } from "./features/auth/routes.js";
import { AuthService, AuthServiceLive } from "./features/auth/service.js";
import {
  RelayImportService,
  RelayImportServiceLive,
} from "./features/finance/relay.js";
import { FinanceRepositoryLive } from "./features/finance/repository.js";
import { financeRoutes } from "./features/finance/routes.js";
import {
  FinanceService,
  FinanceServiceLive,
} from "./features/finance/service.js";
import { sendRedirect, sendText } from "./http/datastar.js";
import {
  type AuthenticatedPrincipal,
  matchRoute,
  type Route,
} from "./http/router.js";

type AppEnv = AppConfig | AuthService | FinanceService | RelayImportService;

const PUBLIC_PATHS = new Set([
  "/login",
  "/logout",
  "/health",
  "/static/styles.css",
]);

const isPublicPath = (pathname: string): boolean => PUBLIC_PATHS.has(pathname);

const sharedRoutes: ReadonlyArray<Route<AppEnv>> = [
  {
    method: "GET",
    pattern: "/",
    handler: ({ res }) => sendRedirect(res, "/finance"),
  },
  {
    method: "GET",
    pattern: "/static/styles.css",
    handler: ({ res }) =>
      Effect.gen(function* () {
        const config = yield* AppConfig;
        const css = readFileSync(
          path.join(config.publicDir, "styles.css"),
          "utf-8",
        );
        yield* sendText(res, 200, "text/css; charset=utf-8", css);
      }),
  },
];

const allRoutes: ReadonlyArray<Route<AppEnv>> = [
  ...sharedRoutes,
  ...authRoutes,
  ...financeRoutes,
];

export const makeAppLayer = (
  configLayer: Layer.Layer<AppConfig> = AppConfigLive,
  authLayerOverride?: Layer.Layer<AuthService>,
) => {
  const dbLayer = AppDatabaseLive.pipe(Layer.provide(configLayer));
  const authRepoLayer = AuthRepositoryLive.pipe(Layer.provide(dbLayer));
  const authLayer =
    authLayerOverride ??
    AuthServiceLive.pipe(
      Layer.provide(Layer.merge(configLayer, authRepoLayer)),
    );

  const financeRepoLayer = FinanceRepositoryLive.pipe(Layer.provide(dbLayer));
  const financeServiceLayer = FinanceServiceLive.pipe(
    Layer.provide(financeRepoLayer),
  );
  const relayImportServiceLayer = RelayImportServiceLive.pipe(
    Layer.provide(dbLayer),
  );

  return Layer.mergeAll(
    configLayer,
    authLayer,
    financeServiceLayer,
    relayImportServiceLayer,
  );
};

export const handleHttpRequest = (
  req: IncomingMessage,
  res: ServerResponse,
): Effect.Effect<void, never, AppEnv> =>
  Effect.gen(function* () {
    const method = (req.method ?? "GET").toUpperCase();
    const url = new URL(
      req.url ?? "/",
      `http://${req.headers.host ?? "localhost"}`,
    );

    const matched = matchRoute(allRoutes, method, url.pathname);
    if (!matched) {
      yield* sendText(res, 404, "text/plain; charset=utf-8", "Not Found");
      return;
    }

    const auth = yield* AuthService;
    let user: AuthenticatedPrincipal | null = null;
    if (auth.enabled && !isPublicPath(url.pathname)) {
      user = yield* auth.authenticateRequest(req);
      if (!user) {
        const accept = req.headers.accept ?? "";
        const isSse = accept.includes("text/event-stream");
        if (method === "GET" && !isSse) {
          const next = `${url.pathname}${url.search}`;
          yield* sendRedirect(res, `/login?next=${encodeURIComponent(next)}`);
        } else {
          yield* sendText(res, 401, "text/plain; charset=utf-8", "Unauthorized");
        }
        return;
      }
    }

    yield* matched.route.handler({
      req,
      res,
      url,
      params: matched.params,
      user,
    });
  }).pipe(
    Effect.catchAll((err) =>
      Effect.sync(() => {
        console.error("Unhandled request error:", err);
        if (!res.headersSent) {
          res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("Internal Server Error");
        }
      }),
    ),
  );

const main = async (): Promise<void> => {
  const runtime = ManagedRuntime.make(makeAppLayer());
  const config = await runtime.runPromise(AppConfig);
  // Eagerly resolve AuthService so startup fails fast on missing AUTH_COOKIE_SECRET
  await runtime.runPromise(AuthService);

  const server = createServer((req, res) => {
    void runtime.runPromise(handleHttpRequest(req, res));
  });

  server.listen(config.port, config.host, () => {
    console.log(
      `Finance Tracker listening at http://${config.host}:${config.port}/finance`,
    );
  });

  const shutdown = (): void => {
    server.close(() => {
      void runtime.dispose().then(() => process.exit(0));
    });
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
};

const isDirectExecution =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) ===
    path.resolve(new URL(import.meta.url).pathname);

if (isDirectExecution) {
  void main();
}
