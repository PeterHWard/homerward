import type { IncomingMessage, ServerResponse } from "node:http";
import { ServerSentEventGenerator } from "@starfederation/datastar-sdk";
import { Data, Effect } from "effect";

export class SignalReadError extends Data.TaggedError("SignalReadError")<{
  readonly message: string;
}> {}

export class SseStreamError extends Data.TaggedError("SseStreamError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "same-origin",
};

export const readSignals = (
  req: IncomingMessage,
): Effect.Effect<Record<string, unknown>, SignalReadError> =>
  Effect.tryPromise({
    try: () => ServerSentEventGenerator.readSignals(req),
    catch: (cause) =>
      new SignalReadError({
        message: `Failed to read Datastar signals: ${String(cause)}`,
      }),
  }).pipe(
    Effect.flatMap((result) =>
      result.success
        ? Effect.succeed(result.signals as Record<string, unknown>)
        : Effect.fail(new SignalReadError({ message: result.error })),
    ),
  );

export const streamSse = (
  req: IncomingMessage,
  res: ServerResponse,
  handler: (sse: ServerSentEventGenerator) => Promise<void> | void,
): Effect.Effect<void, SseStreamError> =>
  Effect.tryPromise({
    try: () => ServerSentEventGenerator.stream(req, res, handler),
    catch: (cause) =>
      new SseStreamError({
        message: `Failed to stream Datastar SSE response: ${String(cause)}`,
        cause,
      }),
  });

export const sendHtml = (
  res: ServerResponse,
  statusCode: number,
  html: string,
): Effect.Effect<void> =>
  Effect.sync(() => {
    res.writeHead(statusCode, {
      ...SECURITY_HEADERS,
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(html);
  });

export const sendRedirect = (
  res: ServerResponse,
  location: string,
  statusCode = 302,
): Effect.Effect<void> =>
  Effect.sync(() => {
    res.writeHead(statusCode, {
      ...SECURITY_HEADERS,
      Location: location,
    });
    res.end();
  });

export const sendText = (
  res: ServerResponse,
  statusCode: number,
  contentType: string,
  body: string | Buffer,
): Effect.Effect<void> =>
  Effect.sync(() => {
    res.writeHead(statusCode, {
      ...SECURITY_HEADERS,
      "Content-Type": contentType,
    });
    res.end(body);
  });
