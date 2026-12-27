import type { IncomingMessage, ServerResponse } from "node:http";
import { Effect } from "effect";

export interface AuthenticatedPrincipal {
  readonly id: number;
  readonly email: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly roles: ReadonlyArray<string>;
}

export interface RouteContext {
  readonly req: IncomingMessage;
  readonly res: ServerResponse;
  readonly url: URL;
  readonly params: Readonly<Record<string, string>>;
  readonly user: AuthenticatedPrincipal | null;
}

export interface Route<R> {
  readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  readonly pattern: string;
  readonly handler: (ctx: RouteContext) => Effect.Effect<void, unknown, R>;
}

const matchPattern = (
  pattern: string,
  pathname: string,
): Readonly<Record<string, string>> | null => {
  const patternParts = pattern.split("/").filter(Boolean);
  const pathParts = pathname.split("/").filter(Boolean);

  if (patternParts.length !== pathParts.length) {
    return null;
  }

  const params: Record<string, string> = {};
  for (let i = 0; i < patternParts.length; i += 1) {
    const pat = patternParts[i]!;
    const seg = pathParts[i]!;
    if (pat.startsWith(":")) {
      params[pat.slice(1)] = decodeURIComponent(seg);
    } else if (pat !== seg) {
      return null;
    }
  }
  return params;
};

export const matchRoute = <R>(
  routes: ReadonlyArray<Route<R>>,
  method: string,
  pathname: string,
): {
  readonly route: Route<R>;
  readonly params: Readonly<Record<string, string>>;
} | null => {
  for (const route of routes) {
    if (route.method !== method) {
      continue;
    }
    const params = matchPattern(route.pattern, pathname);
    if (params !== null) {
      return { route, params };
    }
  }
  return null;
};
