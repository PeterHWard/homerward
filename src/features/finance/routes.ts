import type { IncomingMessage } from "node:http";
import { Effect } from "effect";
import {
  readSignals,
  sendHtml,
  sendRedirect,
  sendText,
  streamSse,
} from "../../http/datastar.js";
import type { Route } from "../../http/router.js";
import {
  formatCurrencyCents,
  toDateTimeLocalValue,
} from "../../views/html.js";
import {
  renderExpensesReportPage,
  renderExpensesVsBalanceCard,
} from "./expense-views.js";
import {
  buildExpensesReportUrl,
  getDefaultExpensesDateRange,
  parseExpensesReportQuery,
} from "./expenses.js";
import { FinanceService } from "./service.js";
import {
  renderCreateCreditCardModal,
  renderCreateCreditCardTransactionModal,
  renderCreditCardDetailPage,
  renderCreditCardHeaderCard,
  renderCreditCardRecentImportsCard,
  renderCreditCardTransactionsTable,
  renderStagedCreditCardImportReviewPage,
  renderStagedCreditCardImportWorkspace,
} from "./credit-card-views.js";
import {
  renderAccountDetailPage,
  renderAccountHeaderCard,
  renderBankCardsGrid,
  renderCreateAccountModal,
  renderCreateTransactionModal,
  renderEmptyFinanceModal,
  renderFinanceAlert,
  renderFinanceDashboardPage,
  renderRecentImportsCard,
  renderStagedImportReviewPage,
  renderStagedImportWorkspace,
  renderTransactionsTable,
} from "./views.js";

const asString = (value: unknown): string =>
  typeof value === "string" ? value : value == null ? "" : String(value);

const asBool = (value: unknown): boolean =>
  value === true || value === "true" || value === 1 || value === "1";

const parsePositiveInt = (raw: string | undefined): number | null => {
  if (!raw) return null;
  const n = Number.parseInt(raw, 10);
  return Number.isInteger(n) && n > 0 ? n : null;
};

const formatErrorMessage = (err: unknown): string =>
  typeof err === "object" && err !== null && "message" in err
    ? String((err as { message: unknown }).message)
    : String(err);

const MAX_CSV_UPLOAD_BYTES = 10 * 1024 * 1024;

const readRequestBuffer = (
  req: IncomingMessage,
  maxBytes: number,
): Promise<Buffer> =>
  new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    req.on("data", (chunk: Buffer | string) => {
      if (settled) return;
      const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      total += buf.length;
      if (total > maxBytes) {
        settled = true;
        reject(new Error("Uploaded file exceeds the 10 MB limit."));
        req.resume();
        return;
      }
      chunks.push(buf);
    });
    req.on("end", () => {
      if (!settled) {
        settled = true;
        resolve(Buffer.concat(chunks));
      }
    });
    req.on("error", (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });

const parseCsvUploadForm = (
  req: IncomingMessage,
): Effect.Effect<
  {
    readonly csvText: string;
    readonly filename: string;
    readonly includePending: boolean;
    readonly seedOpeningBalance: boolean;
  },
  Error
> =>
  Effect.tryPromise({
    try: async () => {
      const contentType = req.headers["content-type"] ?? "";
      if (!contentType.toLowerCase().includes("multipart/form-data")) {
        throw new Error("Expected multipart/form-data file upload.");
      }
      const rawBody = await readRequestBuffer(req, MAX_CSV_UPLOAD_BYTES);
      const webReq = new Request("http://localhost/upload", {
        method: "POST",
        headers: { "content-type": contentType },
        body: new Uint8Array(rawBody),
      });
      const formData = await webReq.formData();
      const fileEntry = formData.get("file");
      if (!(fileEntry instanceof File) || fileEntry.size === 0) {
        throw new Error("Please select a non-empty CSV file to upload.");
      }
      const csvText = await fileEntry.text();
      return {
        csvText,
        filename: fileEntry.name || "upload.csv",
        includePending: formData.get("includePending") === "true",
        seedOpeningBalance: formData.get("seedOpeningBalance") === "true",
      };
    },
    catch: (cause) =>
      new Error(cause instanceof Error ? cause.message : String(cause)),
  });

const readFormUrlEncoded = (
  req: IncomingMessage,
): Effect.Effect<URLSearchParams, Error> =>
  Effect.tryPromise({
    try: async () => {
      const buf = await readRequestBuffer(req, 64 * 1024);
      return new URLSearchParams(buf.toString("utf-8"));
    },
    catch: (cause) =>
      new Error(cause instanceof Error ? cause.message : String(cause)),
  });

const parseCreditCardCsvUploadForm = (
  req: IncomingMessage,
): Effect.Effect<
  {
    readonly csvText: string;
    readonly filename: string;
    readonly expectedBalanceDollars: string;
  },
  Error
> =>
  Effect.tryPromise({
    try: async () => {
      const contentType = req.headers["content-type"] ?? "";
      if (!contentType.toLowerCase().includes("multipart/form-data")) {
        throw new Error("Expected multipart/form-data file upload.");
      }
      const rawBody = await readRequestBuffer(req, MAX_CSV_UPLOAD_BYTES);
      const webReq = new Request("http://localhost/upload", {
        method: "POST",
        headers: { "content-type": contentType },
        body: new Uint8Array(rawBody),
      });
      const formData = await webReq.formData();
      const fileEntry = formData.get("file");
      if (!(fileEntry instanceof File) || fileEntry.size === 0) {
        throw new Error("Please select a non-empty CSV file to upload.");
      }
      const csvText = await fileEntry.text();
      const expectedBalanceRaw = formData.get("expectedBalance");
      return {
        csvText,
        filename: fileEntry.name || "credit-card.csv",
        expectedBalanceDollars:
          typeof expectedBalanceRaw === "string" ? expectedBalanceRaw : "",
      };
    },
    catch: (cause) =>
      new Error(cause instanceof Error ? cause.message : String(cause)),
  });

const toDateInputToday = (now: Date = new Date()): string => {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

export const financeRoutes: ReadonlyArray<Route<FinanceService>> = [
  {
    method: "GET",
    pattern: "/finance",
    handler: ({ res, url, user }) =>
      Effect.gen(function* () {
        const service = yield* FinanceService;
        const search = url.searchParams.get("search") ?? "";
        const staleOnly = url.searchParams.get("staleOnly") === "true";
        const now = new Date();
        const [summary, weeklyChart] = yield* Effect.all([
          service.getDashboard({ search, staleOnly, now }),
          service.getWeeklyExpensesVsBalance({ weeks: 52, now }),
        ]);
        yield* sendHtml(
          res,
          200,
          renderFinanceDashboardPage({
            summary,
            weeklyChart,
            user,
            search,
            staleOnly,
            now,
          }),
        );
      }),
  },
  {
    method: "GET",
    pattern: "/finance/expenses",
    handler: ({ res, url, user }) =>
      Effect.gen(function* () {
        const now = new Date();
        const defaults = getDefaultExpensesDateRange(now);
        const filter = parseExpensesReportQuery(url.searchParams, now);

        // Canonicalize non-JS form submissions that include empty/default query params
        const canonicalUrl = buildExpensesReportUrl(
          filter,
          defaults.from,
          defaults.to,
        );
        const currentUrl = `${url.pathname}${url.search}`;
        if (url.search.length > 0 && canonicalUrl !== currentUrl) {
          yield* sendRedirect(res, canonicalUrl, 302);
          return;
        }

        const service = yield* FinanceService;
        const report = yield* service.getExpensesReport(filter, now);
        yield* sendHtml(res, 200, renderExpensesReportPage({ report, user }));
      }),
  },
  {
    method: "GET",
    pattern: "/finance/cards",
    handler: ({ req, res, url }) =>
      Effect.gen(function* () {
        const service = yield* FinanceService;
        const signals = yield* readSignals(req).pipe(
          Effect.catchAll(() => Effect.succeed({} as Record<string, unknown>)),
        );
        const searchParam = url.searchParams.get("search");
        const staleParam = url.searchParams.get("staleOnly");
        const search =
          searchParam !== null ? searchParam : asString(signals.financeSearch);
        const staleOnly =
          staleParam !== null
            ? staleParam === "true"
            : asBool(signals.financeStaleOnly);
        const now = new Date();
        const summary = yield* service.getDashboard({ search, staleOnly, now });
        yield* streamSse(req, res, (sse) => {
          sse.patchElements(renderBankCardsGrid(summary, now));
        });
      }),
  },
  {
    method: "GET",
    pattern: "/finance/alert/clear",
    handler: ({ req, res }) =>
      streamSse(req, res, (sse) => {
        sse.patchElements(renderFinanceAlert("none"));
      }),
  },
  {
    method: "GET",
    pattern: "/finance/modal/close",
    handler: ({ req, res }) =>
      streamSse(req, res, (sse) => {
        sse.patchElements(renderEmptyFinanceModal());
      }),
  },
  {
    method: "GET",
    pattern: "/finance/modal/account",
    handler: ({ req, res }) =>
      streamSse(req, res, (sse) => {
        sse.patchElements(renderCreateAccountModal());
        sse.patchSignals(
          JSON.stringify({
            acctName: "",
            acctInstitution: "",
            acctLastFour: "",
            acctType: "checking",
            acctOpeningBalance: "",
            acctOpeningAt: toDateTimeLocalValue(new Date()),
          }),
        );
      }),
  },
  {
    method: "GET",
    pattern: "/finance/modal/transaction",
    handler: ({ req, res, url }) =>
      Effect.gen(function* () {
        const service = yield* FinanceService;
        const accounts = yield* service.listAccounts();
        const categories = yield* service.listExpenseCategories();
        const requestedAccountId =
          parsePositiveInt(url.searchParams.get("accountId") ?? undefined) ??
          accounts[0]?.id;
        const returnTo =
          url.searchParams.get("returnTo") === "account"
            ? "account"
            : "dashboard";

        yield* streamSse(req, res, (sse) => {
          if (accounts.length === 0) {
            sse.patchElements(
              renderFinanceAlert(
                "warning",
                "Add a bank account before recording a transaction.",
              ),
            );
            return;
          }
          sse.patchElements(
            renderCreateTransactionModal({
              accounts,
              categories,
              selectedAccountId: requestedAccountId,
              returnTo,
            }),
          );
          sse.patchSignals(
            JSON.stringify({
              txnAccountId: requestedAccountId ? String(requestedAccountId) : "",
              txnDirection: "debit",
              txnAmount: "",
              txnOccurredAt: toDateTimeLocalValue(new Date()),
              txnDescription: "",
              txnCategory: "",
              txnNotes: "",
            }),
          );
        });
      }),
  },
  {
    method: "POST",
    pattern: "/finance/accounts",
    handler: ({ req, res }) =>
      Effect.gen(function* () {
        const service = yield* FinanceService;
        const signals = yield* readSignals(req);
        const outcome = yield* service
          .createAccount({
            name: asString(signals.acctName),
            institutionName: asString(signals.acctInstitution),
            lastFour: asString(signals.acctLastFour),
            accountType: asString(signals.acctType) || "checking",
            openingBalanceDollars: asString(signals.acctOpeningBalance),
            openingBalanceAt: asString(signals.acctOpeningAt),
          })
          .pipe(Effect.either);

        const now = new Date();
        const summary =
          outcome._tag === "Right"
            ? yield* service.getDashboard({
                search: asString(signals.financeSearch),
                staleOnly: asBool(signals.financeStaleOnly),
                now,
              })
            : undefined;

        yield* streamSse(req, res, (sse) => {
          if (outcome._tag === "Left") {
            sse.patchElements(
              renderFinanceAlert("danger", formatErrorMessage(outcome.left)),
            );
            return;
          }
          sse.patchElements(renderEmptyFinanceModal());
          sse.patchElements(
            renderFinanceAlert(
              "success",
              `Added account "${outcome.right.name}" at ${outcome.right.institutionName}.`,
            ),
          );
          if (summary) {
            sse.patchElements(renderBankCardsGrid(summary, now));
          }
        });
      }),
  },
  {
    method: "POST",
    pattern: "/finance/transactions",
    handler: ({ req, res }) =>
      Effect.gen(function* () {
        const service = yield* FinanceService;
        const signals = yield* readSignals(req);
        const accountId = parsePositiveInt(asString(signals.txnAccountId)) ?? 0;
        const dirRaw = asString(signals.txnDirection);
        const direction =
          dirRaw === "credit"
            ? "credit"
            : dirRaw === "debit"
              ? "debit"
              : "signed";

        const outcome = yield* service
          .createTransaction({
            accountId,
            occurredAt: asString(signals.txnOccurredAt),
            amountDollars: asString(signals.txnAmount),
            direction,
            description: asString(signals.txnDescription),
            notes: asString(signals.txnNotes),
            expensePrimaryCategory: asString(signals.txnCategory),
          })
          .pipe(Effect.either);

        const now = new Date();
        const [summary, weeklyChart] =
          outcome._tag === "Right"
            ? yield* Effect.all([
                service.getDashboard({
                  search: asString(signals.financeSearch),
                  staleOnly: asBool(signals.financeStaleOnly),
                  now,
                }),
                service.getWeeklyExpensesVsBalance({ weeks: 52, now }),
              ])
            : [undefined, undefined];

        yield* streamSse(req, res, (sse) => {
          if (outcome._tag === "Left") {
            sse.patchElements(
              renderFinanceAlert("danger", formatErrorMessage(outcome.left)),
            );
            return;
          }
          sse.patchElements(renderEmptyFinanceModal());
          sse.patchElements(
            renderFinanceAlert("success", "Transaction recorded."),
          );
          if (summary) {
            sse.patchElements(renderBankCardsGrid(summary, now));
          }
          if (weeklyChart) {
            sse.patchElements(renderExpensesVsBalanceCard(weeklyChart));
          }
        });
      }),
  },
  {
    method: "GET",
    pattern: "/finance/accounts/:id",
    handler: ({ res, url, params, user }) =>
      Effect.gen(function* () {
        const id = parsePositiveInt(params.id);
        if (!id) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Account not found",
          );
          return;
        }
        const service = yield* FinanceService;
        const now = new Date();
        const outcome = yield* service
          .getAccountDetail(id, now)
          .pipe(Effect.either);
        if (outcome._tag === "Left") {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            formatErrorMessage(outcome.left),
          );
          return;
        }
        const errorMsg = url.searchParams.get("error");
        const noticeMsg = url.searchParams.get("notice");
        const alert = errorMsg
          ? { kind: "danger" as const, message: errorMsg }
          : noticeMsg
            ? { kind: "success" as const, message: noticeMsg }
            : undefined;
        yield* sendHtml(
          res,
          200,
          renderAccountDetailPage({
            detail: outcome.right,
            user,
            alert,
            now,
          }),
        );
      }),
  },
  {
    method: "POST",
    pattern: "/finance/accounts/:id/import-csv",
    handler: ({ req, res, params }) =>
      Effect.gen(function* () {
        const id = parsePositiveInt(params.id);
        if (!id) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Account not found",
          );
          return;
        }
        const base = `/finance/accounts/${id}`;
        const parsedForm = yield* parseCsvUploadForm(req).pipe(Effect.either);
        if (parsedForm._tag === "Left") {
          yield* sendRedirect(
            res,
            `${base}?error=${encodeURIComponent(parsedForm.left.message)}`,
            303,
          );
          return;
        }

        const service = yield* FinanceService;
        const outcome = yield* service
          .stageTransactionsCsv({
            accountId: id,
            csvText: parsedForm.right.csvText,
            filename: parsedForm.right.filename,
            includePending: parsedForm.right.includePending,
            seedOpeningBalance: parsedForm.right.seedOpeningBalance,
          })
          .pipe(Effect.either);

        if (outcome._tag === "Left") {
          yield* sendRedirect(
            res,
            `${base}?error=${encodeURIComponent(formatErrorMessage(outcome.left))}`,
            303,
          );
          return;
        }

        yield* sendRedirect(
          res,
          `${base}/imports/stage/${encodeURIComponent(outcome.right.staging.stagingId)}`,
          303,
        );
      }),
  },
  {
    method: "GET",
    pattern: "/finance/accounts/:id/imports/stage/:stagingId",
    handler: ({ res, url, params, user }) =>
      Effect.gen(function* () {
        const id = parsePositiveInt(params.id);
        const stagingId = params.stagingId ?? "";
        if (!id || !stagingId) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Staged import not found",
          );
          return;
        }
        const service = yield* FinanceService;
        const outcome = yield* service
          .getStagedImportReview(id, stagingId)
          .pipe(Effect.either);
        if (outcome._tag === "Left") {
          yield* sendRedirect(
            res,
            `/finance/accounts/${id}?error=${encodeURIComponent(formatErrorMessage(outcome.left))}`,
            303,
          );
          return;
        }
        const errorMsg = url.searchParams.get("error");
        const alert = errorMsg
          ? { kind: "danger" as const, message: errorMsg }
          : undefined;
        yield* sendHtml(
          res,
          200,
          renderStagedImportReviewPage({
            review: outcome.right,
            user,
            alert,
          }),
        );
      }),
  },
  {
    method: "GET",
    pattern: "/finance/accounts/:id/imports/stage/:stagingId/step",
    handler: ({ req, res, url, params }) =>
      Effect.gen(function* () {
        const id = parsePositiveInt(params.id);
        const stagingId = params.stagingId ?? "";
        if (!id || !stagingId) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Staged import not found",
          );
          return;
        }
        const rawIdx = url.searchParams.get("index");
        const parsedIdx =
          rawIdx !== null ? Number.parseInt(rawIdx, 10) : undefined;
        const activeIndex =
          parsedIdx !== undefined && !Number.isNaN(parsedIdx)
            ? parsedIdx
            : undefined;
        const service = yield* FinanceService;
        const outcome = yield* service
          .getStagedImportReview(id, stagingId)
          .pipe(Effect.either);
        yield* streamSse(req, res, (sse) => {
          if (outcome._tag === "Left") {
            sse.patchElements(
              renderFinanceAlert("danger", formatErrorMessage(outcome.left)),
            );
            return;
          }
          sse.patchElements(
            renderStagedImportWorkspace(outcome.right, activeIndex),
          );
        });
      }),
  },
  {
    method: "POST",
    pattern: "/finance/accounts/:id/imports/stage/:stagingId/rows/:rowId/decision",
    handler: ({ req, res, url, params }) =>
      Effect.gen(function* () {
        const id = parsePositiveInt(params.id);
        const stagingId = params.stagingId ?? "";
        const rowId = parsePositiveInt(params.rowId);
        const rawDecision = url.searchParams.get("decision");
        if (
          !id ||
          !stagingId ||
          !rowId ||
          (rawDecision !== "keep" && rawDecision !== "drop")
        ) {
          yield* sendText(
            res,
            400,
            "text/plain; charset=utf-8",
            "Invalid decision parameters",
          );
          return;
        }
        const service = yield* FinanceService;
        const outcome = yield* service
          .setStagedRowDecision(id, stagingId, rowId, rawDecision)
          .pipe(Effect.either);

        yield* streamSse(req, res, (sse) => {
          if (outcome._tag === "Left") {
            sse.patchElements(
              renderFinanceAlert("danger", formatErrorMessage(outcome.left)),
            );
            return;
          }
          const review = outcome.right;
          const nextPendingIdx = review.duplicates.findIndex(
            (d) => d.row.decision === "pending",
          );
          const rawIdx = url.searchParams.get("index");
          const currentIdx =
            rawIdx !== null ? Number.parseInt(rawIdx, 10) : 0;
          const nextIdx =
            nextPendingIdx >= 0
              ? nextPendingIdx
              : Math.min(
                  Math.max(0, Number.isNaN(currentIdx) ? 0 : currentIdx),
                  Math.max(0, review.duplicates.length - 1),
                );
          sse.patchElements(renderFinanceAlert("none"));
          sse.patchElements(renderStagedImportWorkspace(review, nextIdx));
        });
      }),
  },
  {
    method: "POST",
    pattern: "/finance/accounts/:id/imports/stage/:stagingId/commit",
    handler: ({ req, res, params }) =>
      Effect.gen(function* () {
        const id = parsePositiveInt(params.id);
        const stagingId = params.stagingId ?? "";
        if (!id || !stagingId) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Staged import not found",
          );
          return;
        }
        const form = yield* readFormUrlEncoded(req).pipe(
          Effect.catchAll(() => Effect.succeed(new URLSearchParams())),
        );
        const allowBalanceMismatch = form.get("allowBalanceMismatch") === "true";
        const forceUpload = form.get("forceUpload") === "true";

        const service = yield* FinanceService;
        const outcome = yield* service
          .commitStagedImport(id, stagingId, {
            allowBalanceMismatch,
            forceUpload,
          })
          .pipe(Effect.either);

        if (outcome._tag === "Left") {
          yield* sendRedirect(
            res,
            `/finance/accounts/${id}/imports/stage/${encodeURIComponent(stagingId)}?error=${encodeURIComponent(formatErrorMessage(outcome.left))}`,
            303,
          );
          return;
        }

        const r = outcome.right;
        const details: string[] = [];
        if (r.skippedDuplicateCount > 0) {
          details.push(`${r.skippedDuplicateCount} duplicate(s) dropped`);
        }
        if (r.skippedPendingCount > 0) {
          details.push(`${r.skippedPendingCount} pending skipped`);
        }
        if (r.skippedOtherStatusCount > 0) {
          details.push(`${r.skippedOtherStatusCount} cancelled/failed skipped`);
        }
        if (r.seededOpeningBalanceCents !== null) {
          details.push(
            `seeded ${formatCurrencyCents(r.seededOpeningBalanceCents)} opening balance`,
          );
        }
        const summary =
          details.length > 0
            ? `Imported ${r.importedCount} transaction(s) (${details.join(", ")}).`
            : `Imported ${r.importedCount} transaction(s).`;

        yield* sendRedirect(
          res,
          `/finance/accounts/${id}?notice=${encodeURIComponent(summary)}`,
          303,
        );
      }),
  },
  {
    method: "POST",
    pattern: "/finance/accounts/:id/imports/stage/:stagingId/cancel",
    handler: ({ res, params }) =>
      Effect.gen(function* () {
        const id = parsePositiveInt(params.id);
        const stagingId = params.stagingId ?? "";
        if (!id || !stagingId) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Staged import not found",
          );
          return;
        }
        const service = yield* FinanceService;
        yield* service.cancelStagedImport(id, stagingId).pipe(Effect.either);
        yield* sendRedirect(
          res,
          `/finance/accounts/${id}?notice=${encodeURIComponent("CSV import cancelled.")}`,
          303,
        );
      }),
  },
  {
    method: "POST",
    pattern: "/finance/accounts/:id",
    handler: ({ req, res, params }) =>
      Effect.gen(function* () {
        const id = parsePositiveInt(params.id);
        if (!id) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Account not found",
          );
          return;
        }
        const service = yield* FinanceService;
        const signals = yield* readSignals(req);
        const outcome = yield* service
          .updateAccount(id, {
            name: asString(signals.editAcctName),
            institutionName: asString(signals.editAcctInstitution),
            lastFour: asString(signals.editAcctLastFour),
            accountType: asString(signals.editAcctType),
          })
          .pipe(Effect.either);

        const now = new Date();
        const detail =
          outcome._tag === "Right"
            ? yield* service.getAccountDetail(id, now)
            : undefined;

        yield* streamSse(req, res, (sse) => {
          if (outcome._tag === "Left") {
            sse.patchElements(
              renderFinanceAlert("danger", formatErrorMessage(outcome.left)),
            );
            return;
          }
          sse.patchElements(
            renderFinanceAlert("success", "Account details updated."),
          );
          if (detail) {
            sse.patchElements(renderAccountHeaderCard(detail.account, now));
          }
        });
      }),
  },
  {
    method: "POST",
    pattern: "/finance/accounts/:id/delete",
    handler: ({ res, params }) =>
      Effect.gen(function* () {
        const id = parsePositiveInt(params.id);
        if (!id) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Account not found",
          );
          return;
        }
        const service = yield* FinanceService;
        yield* service.deleteAccount(id).pipe(Effect.either);
        yield* sendRedirect(res, "/finance", 303);
      }),
  },
  {
    method: "POST",
    pattern: "/finance/accounts/:id/transactions",
    handler: ({ req, res, params }) =>
      Effect.gen(function* () {
        const id = parsePositiveInt(params.id);
        if (!id) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Account not found",
          );
          return;
        }
        const service = yield* FinanceService;
        const signals = yield* readSignals(req);
        const targetAccountId =
          parsePositiveInt(asString(signals.txnAccountId)) ?? id;
        const dirRaw = asString(signals.txnDirection);
        const direction =
          dirRaw === "credit"
            ? "credit"
            : dirRaw === "debit"
              ? "debit"
              : "signed";

        const outcome = yield* service
          .createTransaction({
            accountId: targetAccountId,
            occurredAt: asString(signals.txnOccurredAt),
            amountDollars: asString(signals.txnAmount),
            direction,
            description: asString(signals.txnDescription),
            notes: asString(signals.txnNotes),
            expensePrimaryCategory: asString(signals.txnCategory),
          })
          .pipe(Effect.either);

        const now = new Date();
        const detail =
          outcome._tag === "Right"
            ? yield* service.getAccountDetail(id, now)
            : undefined;

        yield* streamSse(req, res, (sse) => {
          if (outcome._tag === "Left") {
            sse.patchElements(
              renderFinanceAlert("danger", formatErrorMessage(outcome.left)),
            );
            return;
          }
          sse.patchElements(renderEmptyFinanceModal());
          sse.patchElements(
            renderFinanceAlert("success", "Transaction recorded."),
          );
          if (detail) {
            sse.patchElements(renderAccountHeaderCard(detail.account, now));
            sse.patchElements(
              renderTransactionsTable(id, detail.transactions, detail.categories),
            );
          }
        });
      }),
  },
  {
    method: "POST",
    pattern: "/finance/accounts/:id/transactions/:txnId/category",
    handler: ({ req, res, params }) =>
      Effect.gen(function* () {
        const id = parsePositiveInt(params.id);
        const txnId = parsePositiveInt(params.txnId);
        if (!id || !txnId) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Transaction not found",
          );
          return;
        }
        const form = yield* readFormUrlEncoded(req).pipe(
          Effect.catchAll(() => Effect.succeed(new URLSearchParams())),
        );
        const category = form.get("category") ?? "";
        const service = yield* FinanceService;
        const outcome = yield* service
          .updateBankTransactionCategory(id, txnId, category)
          .pipe(Effect.either);
        if (outcome._tag === "Left") {
          yield* sendRedirect(
            res,
            `/finance/accounts/${id}?error=${encodeURIComponent(formatErrorMessage(outcome.left))}`,
            303,
          );
          return;
        }
        yield* sendRedirect(
          res,
          `/finance/accounts/${id}?notice=${encodeURIComponent("Expense category updated.")}`,
          303,
        );
      }),
  },
  {
    method: "DELETE",
    pattern: "/finance/accounts/:id/imports/:importId",
    handler: ({ req, res, params }) =>
      Effect.gen(function* () {
        const id = parsePositiveInt(params.id);
        const importId = params.importId ?? "";
        if (!id || !importId) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Import not found",
          );
          return;
        }
        const service = yield* FinanceService;
        const outcome = yield* service
          .undoImport(id, importId)
          .pipe(Effect.either);
        const now = new Date();
        const detail =
          outcome._tag === "Right"
            ? yield* service.getAccountDetail(id, now)
            : undefined;

        yield* streamSse(req, res, (sse) => {
          if (outcome._tag === "Left") {
            sse.patchElements(
              renderFinanceAlert("danger", formatErrorMessage(outcome.left)),
            );
            return;
          }
          sse.patchElements(
            renderFinanceAlert(
              "success",
              `Undid CSV import (${outcome.right.deletedTransactionCount} transaction(s) removed).`,
            ),
          );
          if (detail) {
            sse.patchElements(renderAccountHeaderCard(detail.account, now));
            sse.patchElements(
              renderTransactionsTable(id, detail.transactions, detail.categories),
            );
            sse.patchElements(renderRecentImportsCard(id, detail.imports));
          }
        });
      }),
  },
  {
    method: "DELETE",
    pattern: "/finance/accounts/:id/transactions/:txnId",
    handler: ({ req, res, params }) =>
      Effect.gen(function* () {
        const id = parsePositiveInt(params.id);
        const txnId = parsePositiveInt(params.txnId);
        if (!id || !txnId) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Transaction not found",
          );
          return;
        }
        const service = yield* FinanceService;
        const outcome = yield* service
          .deleteTransaction(id, txnId)
          .pipe(Effect.either);
        const now = new Date();
        const detail =
          outcome._tag === "Right"
            ? yield* service.getAccountDetail(id, now)
            : undefined;

        yield* streamSse(req, res, (sse) => {
          if (outcome._tag === "Left") {
            sse.patchElements(
              renderFinanceAlert("danger", formatErrorMessage(outcome.left)),
            );
            return;
          }
          sse.patchElements(
            renderFinanceAlert("success", "Transaction deleted."),
          );
          if (detail) {
            sse.patchElements(renderAccountHeaderCard(detail.account, now));
            sse.patchElements(
              renderTransactionsTable(id, detail.transactions, detail.categories),
            );
            sse.patchElements(renderRecentImportsCard(id, detail.imports));
          }
        });
      }),
  },

  // --- Credit Card Routes ---

  {
    method: "GET",
    pattern: "/finance/modal/credit-card",
    handler: ({ req, res }) =>
      streamSse(req, res, (sse) => {
        sse.patchElements(renderCreateCreditCardModal());
        sse.patchSignals(
          JSON.stringify({
            ccName: "",
            ccIssuer: "",
            ccLastFour: "",
          }),
        );
      }),
  },
  {
    method: "GET",
    pattern: "/finance/modal/credit-card-transaction",
    handler: ({ req, res, url }) =>
      Effect.gen(function* () {
        const service = yield* FinanceService;
        const cards = yield* service.listCreditCards();
        const categories = yield* service.listExpenseCategories();
        const requestedCardId =
          parsePositiveInt(url.searchParams.get("creditCardId") ?? undefined) ??
          cards[0]?.id;
        const returnTo =
          url.searchParams.get("returnTo") === "card" ? "card" : "dashboard";

        yield* streamSse(req, res, (sse) => {
          if (cards.length === 0) {
            sse.patchElements(
              renderFinanceAlert(
                "warning",
                "Add a credit card before recording a credit card transaction.",
              ),
            );
            return;
          }
          sse.patchElements(
            renderCreateCreditCardTransactionModal({
              cards,
              categories,
              selectedCardId: requestedCardId,
              returnTo,
            }),
          );
          sse.patchSignals(
            JSON.stringify({
              ccTxnCardId: requestedCardId ? String(requestedCardId) : "",
              ccTxnDirection: "debit",
              ccTxnAmount: "",
              ccTxnDate: toDateInputToday(new Date()),
              ccTxnPostedDate: "",
              ccTxnDescription: "",
              ccTxnCategory: "",
            }),
          );
        });
      }),
  },
  {
    method: "POST",
    pattern: "/finance/credit-cards",
    handler: ({ req, res }) =>
      Effect.gen(function* () {
        const service = yield* FinanceService;
        const signals = yield* readSignals(req);
        const outcome = yield* service
          .createCreditCard({
            name: asString(signals.ccName),
            issuer: asString(signals.ccIssuer),
            lastFourDigits: asString(signals.ccLastFour),
          })
          .pipe(Effect.either);

        const now = new Date();
        const summary =
          outcome._tag === "Right"
            ? yield* service.getDashboard({
                search: asString(signals.financeSearch),
                staleOnly: asBool(signals.financeStaleOnly),
                now,
              })
            : undefined;

        yield* streamSse(req, res, (sse) => {
          if (outcome._tag === "Left") {
            sse.patchElements(
              renderFinanceAlert("danger", formatErrorMessage(outcome.left)),
            );
            return;
          }
          sse.patchElements(renderEmptyFinanceModal());
          sse.patchElements(
            renderFinanceAlert(
              "success",
              `Added credit card "${outcome.right.name}" (${outcome.right.issuer}).`,
            ),
          );
          if (summary) {
            sse.patchElements(renderBankCardsGrid(summary, now));
          }
        });
      }),
  },
  {
    method: "POST",
    pattern: "/finance/credit-card-transactions",
    handler: ({ req, res }) =>
      Effect.gen(function* () {
        const service = yield* FinanceService;
        const signals = yield* readSignals(req);
        const creditCardId =
          parsePositiveInt(asString(signals.ccTxnCardId)) ?? 0;
        const dirRaw = asString(signals.ccTxnDirection);
        const direction =
          dirRaw === "credit"
            ? "credit"
            : dirRaw === "debit"
              ? "debit"
              : "signed";

        const outcome = yield* service
          .createCreditCardTransaction({
            creditCardId,
            date: asString(signals.ccTxnDate),
            postedDate: asString(signals.ccTxnPostedDate) || null,
            amountDollars: asString(signals.ccTxnAmount),
            direction,
            description: asString(signals.ccTxnDescription),
            expensePrimaryCategory: asString(signals.ccTxnCategory),
          })
          .pipe(Effect.either);

        const now = new Date();
        const summary =
          outcome._tag === "Right"
            ? yield* service.getDashboard({
                search: asString(signals.financeSearch),
                staleOnly: asBool(signals.financeStaleOnly),
                now,
              })
            : undefined;

        yield* streamSse(req, res, (sse) => {
          if (outcome._tag === "Left") {
            sse.patchElements(
              renderFinanceAlert("danger", formatErrorMessage(outcome.left)),
            );
            return;
          }
          sse.patchElements(renderEmptyFinanceModal());
          sse.patchElements(
            renderFinanceAlert("success", "Credit card transaction recorded."),
          );
          if (summary) {
            sse.patchElements(renderBankCardsGrid(summary, now));
          }
        });
      }),
  },
  {
    method: "GET",
    pattern: "/finance/credit-cards/:id",
    handler: ({ res, url, params, user }) =>
      Effect.gen(function* () {
        const id = parsePositiveInt(params.id);
        if (!id) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Credit card not found",
          );
          return;
        }
        const service = yield* FinanceService;
        const now = new Date();
        const outcome = yield* service
          .getCreditCardDetail(id, now)
          .pipe(Effect.either);
        if (outcome._tag === "Left") {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            formatErrorMessage(outcome.left),
          );
          return;
        }
        const errorMsg = url.searchParams.get("error");
        const noticeMsg = url.searchParams.get("notice");
        const alert = errorMsg
          ? { kind: "danger" as const, message: errorMsg }
          : noticeMsg
            ? { kind: "success" as const, message: noticeMsg }
            : undefined;
        yield* sendHtml(
          res,
          200,
          renderCreditCardDetailPage({
            detail: outcome.right,
            user,
            alert,
            now,
          }),
        );
      }),
  },
  {
    method: "POST",
    pattern: "/finance/credit-cards/:id",
    handler: ({ req, res, params }) =>
      Effect.gen(function* () {
        const id = parsePositiveInt(params.id);
        if (!id) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Credit card not found",
          );
          return;
        }
        const service = yield* FinanceService;
        const signals = yield* readSignals(req);
        const outcome = yield* service
          .updateCreditCard(id, {
            name: asString(signals.editCcName),
            issuer: asString(signals.editCcIssuer),
            lastFourDigits: asString(signals.editCcLastFour),
          })
          .pipe(Effect.either);

        const now = new Date();
        const detail =
          outcome._tag === "Right"
            ? yield* service.getCreditCardDetail(id, now)
            : undefined;

        yield* streamSse(req, res, (sse) => {
          if (outcome._tag === "Left") {
            sse.patchElements(
              renderFinanceAlert("danger", formatErrorMessage(outcome.left)),
            );
            return;
          }
          sse.patchElements(
            renderFinanceAlert("success", "Credit card details updated."),
          );
          if (detail) {
            sse.patchElements(renderCreditCardHeaderCard(detail.card, now));
          }
        });
      }),
  },
  {
    method: "POST",
    pattern: "/finance/credit-cards/:id/delete",
    handler: ({ res, params }) =>
      Effect.gen(function* () {
        const id = parsePositiveInt(params.id);
        if (!id) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Credit card not found",
          );
          return;
        }
        const service = yield* FinanceService;
        yield* service.deleteCreditCard(id).pipe(Effect.either);
        yield* sendRedirect(res, "/finance", 303);
      }),
  },
  {
    method: "POST",
    pattern: "/finance/credit-cards/:id/transactions",
    handler: ({ req, res, params }) =>
      Effect.gen(function* () {
        const id = parsePositiveInt(params.id);
        if (!id) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Credit card not found",
          );
          return;
        }
        const service = yield* FinanceService;
        const signals = yield* readSignals(req);
        const targetCardId =
          parsePositiveInt(asString(signals.ccTxnCardId)) ?? id;
        const dirRaw = asString(signals.ccTxnDirection);
        const direction =
          dirRaw === "credit"
            ? "credit"
            : dirRaw === "debit"
              ? "debit"
              : "signed";

        const outcome = yield* service
          .createCreditCardTransaction({
            creditCardId: targetCardId,
            date: asString(signals.ccTxnDate),
            postedDate: asString(signals.ccTxnPostedDate) || null,
            amountDollars: asString(signals.ccTxnAmount),
            direction,
            description: asString(signals.ccTxnDescription),
            expensePrimaryCategory: asString(signals.ccTxnCategory),
          })
          .pipe(Effect.either);

        const now = new Date();
        const detail =
          outcome._tag === "Right"
            ? yield* service.getCreditCardDetail(id, now)
            : undefined;

        yield* streamSse(req, res, (sse) => {
          if (outcome._tag === "Left") {
            sse.patchElements(
              renderFinanceAlert("danger", formatErrorMessage(outcome.left)),
            );
            return;
          }
          sse.patchElements(renderEmptyFinanceModal());
          sse.patchElements(
            renderFinanceAlert("success", "Credit card transaction recorded."),
          );
          if (detail) {
            sse.patchElements(renderCreditCardHeaderCard(detail.card, now));
            sse.patchElements(
              renderCreditCardTransactionsTable(
                id,
                detail.transactions,
                detail.categories,
              ),
            );
          }
        });
      }),
  },
  {
    method: "POST",
    pattern: "/finance/credit-cards/:id/transactions/:txnId/category",
    handler: ({ req, res, params }) =>
      Effect.gen(function* () {
        const id = parsePositiveInt(params.id);
        const txnId = parsePositiveInt(params.txnId);
        if (!id || !txnId) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Transaction not found",
          );
          return;
        }
        const form = yield* readFormUrlEncoded(req).pipe(
          Effect.catchAll(() => Effect.succeed(new URLSearchParams())),
        );
        const category = form.get("category") ?? "";
        const service = yield* FinanceService;
        const outcome = yield* service
          .updateCreditCardTransactionCategory(id, txnId, category)
          .pipe(Effect.either);
        if (outcome._tag === "Left") {
          yield* sendRedirect(
            res,
            `/finance/credit-cards/${id}?error=${encodeURIComponent(formatErrorMessage(outcome.left))}`,
            303,
          );
          return;
        }
        yield* sendRedirect(
          res,
          `/finance/credit-cards/${id}?notice=${encodeURIComponent("Expense category updated.")}`,
          303,
        );
      }),
  },
  {
    method: "DELETE",
    pattern: "/finance/credit-cards/:id/transactions/:txnId",
    handler: ({ req, res, params }) =>
      Effect.gen(function* () {
        const id = parsePositiveInt(params.id);
        const txnId = parsePositiveInt(params.txnId);
        if (!id || !txnId) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Transaction not found",
          );
          return;
        }
        const service = yield* FinanceService;
        const outcome = yield* service
          .deleteCreditCardTransaction(id, txnId)
          .pipe(Effect.either);
        const now = new Date();
        const detail =
          outcome._tag === "Right"
            ? yield* service.getCreditCardDetail(id, now)
            : undefined;

        yield* streamSse(req, res, (sse) => {
          if (outcome._tag === "Left") {
            sse.patchElements(
              renderFinanceAlert("danger", formatErrorMessage(outcome.left)),
            );
            return;
          }
          sse.patchElements(
            renderFinanceAlert("success", "Credit card transaction deleted."),
          );
          if (detail) {
            sse.patchElements(renderCreditCardHeaderCard(detail.card, now));
            sse.patchElements(
              renderCreditCardTransactionsTable(
                id,
                detail.transactions,
                detail.categories,
              ),
            );
            sse.patchElements(
              renderCreditCardRecentImportsCard(id, detail.imports),
            );
          }
        });
      }),
  },
  {
    method: "POST",
    pattern: "/finance/credit-cards/:id/import-csv",
    handler: ({ req, res, params }) =>
      Effect.gen(function* () {
        const id = parsePositiveInt(params.id);
        if (!id) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Credit card not found",
          );
          return;
        }
        const base = `/finance/credit-cards/${id}`;
        const parsedForm = yield* parseCreditCardCsvUploadForm(req).pipe(
          Effect.either,
        );
        if (parsedForm._tag === "Left") {
          yield* sendRedirect(
            res,
            `${base}?error=${encodeURIComponent(parsedForm.left.message)}`,
            303,
          );
          return;
        }

        const service = yield* FinanceService;
        const outcome = yield* service
          .stageCreditCardCsv({
            creditCardId: id,
            csvText: parsedForm.right.csvText,
            filename: parsedForm.right.filename,
            expectedBalanceDollars: parsedForm.right.expectedBalanceDollars,
          })
          .pipe(Effect.either);

        if (outcome._tag === "Left") {
          yield* sendRedirect(
            res,
            `${base}?error=${encodeURIComponent(formatErrorMessage(outcome.left))}`,
            303,
          );
          return;
        }

        yield* sendRedirect(
          res,
          `${base}/imports/stage/${encodeURIComponent(outcome.right.staging.stagingId)}`,
          303,
        );
      }),
  },
  {
    method: "GET",
    pattern: "/finance/credit-cards/:id/imports/stage/:stagingId",
    handler: ({ res, url, params, user }) =>
      Effect.gen(function* () {
        const id = parsePositiveInt(params.id);
        const stagingId = params.stagingId ?? "";
        if (!id || !stagingId) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Staged import not found",
          );
          return;
        }
        const service = yield* FinanceService;
        const outcome = yield* service
          .getStagedCreditCardImportReview(id, stagingId)
          .pipe(Effect.either);
        if (outcome._tag === "Left") {
          yield* sendRedirect(
            res,
            `/finance/credit-cards/${id}?error=${encodeURIComponent(formatErrorMessage(outcome.left))}`,
            303,
          );
          return;
        }
        const errorMsg = url.searchParams.get("error");
        const alert = errorMsg
          ? { kind: "danger" as const, message: errorMsg }
          : undefined;
        yield* sendHtml(
          res,
          200,
          renderStagedCreditCardImportReviewPage({
            review: outcome.right,
            user,
            alert,
          }),
        );
      }),
  },
  {
    method: "GET",
    pattern: "/finance/credit-cards/:id/imports/stage/:stagingId/step",
    handler: ({ req, res, url, params }) =>
      Effect.gen(function* () {
        const id = parsePositiveInt(params.id);
        const stagingId = params.stagingId ?? "";
        if (!id || !stagingId) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Staged import not found",
          );
          return;
        }
        const rawIdx = url.searchParams.get("index");
        const parsedIdx =
          rawIdx !== null ? Number.parseInt(rawIdx, 10) : undefined;
        const activeIndex =
          parsedIdx !== undefined && !Number.isNaN(parsedIdx)
            ? parsedIdx
            : undefined;
        const service = yield* FinanceService;
        const outcome = yield* service
          .getStagedCreditCardImportReview(id, stagingId)
          .pipe(Effect.either);
        yield* streamSse(req, res, (sse) => {
          if (outcome._tag === "Left") {
            sse.patchElements(
              renderFinanceAlert("danger", formatErrorMessage(outcome.left)),
            );
            return;
          }
          sse.patchElements(
            renderStagedCreditCardImportWorkspace(outcome.right, activeIndex),
          );
        });
      }),
  },
  {
    method: "POST",
    pattern:
      "/finance/credit-cards/:id/imports/stage/:stagingId/rows/:rowId/decision",
    handler: ({ req, res, url, params }) =>
      Effect.gen(function* () {
        const id = parsePositiveInt(params.id);
        const stagingId = params.stagingId ?? "";
        const rowId = parsePositiveInt(params.rowId);
        const rawDecision = url.searchParams.get("decision");
        if (
          !id ||
          !stagingId ||
          !rowId ||
          (rawDecision !== "keep" && rawDecision !== "drop")
        ) {
          yield* sendText(
            res,
            400,
            "text/plain; charset=utf-8",
            "Invalid decision parameters",
          );
          return;
        }
        const service = yield* FinanceService;
        const outcome = yield* service
          .setStagedCreditCardRowDecision(id, stagingId, rowId, rawDecision)
          .pipe(Effect.either);

        yield* streamSse(req, res, (sse) => {
          if (outcome._tag === "Left") {
            sse.patchElements(
              renderFinanceAlert("danger", formatErrorMessage(outcome.left)),
            );
            return;
          }
          const review = outcome.right;
          const nextPendingIdx = review.duplicates.findIndex(
            (d) => d.row.decision === "pending",
          );
          const rawIdx = url.searchParams.get("index");
          const currentIdx =
            rawIdx !== null ? Number.parseInt(rawIdx, 10) : 0;
          const nextIdx =
            nextPendingIdx >= 0
              ? nextPendingIdx
              : Math.min(
                  Math.max(0, Number.isNaN(currentIdx) ? 0 : currentIdx),
                  Math.max(0, review.duplicates.length - 1),
                );
          sse.patchElements(renderFinanceAlert("none"));
          sse.patchElements(
            renderStagedCreditCardImportWorkspace(review, nextIdx),
          );
        });
      }),
  },
  {
    method: "POST",
    pattern: "/finance/credit-cards/:id/imports/stage/:stagingId/commit",
    handler: ({ req, res, params }) =>
      Effect.gen(function* () {
        const id = parsePositiveInt(params.id);
        const stagingId = params.stagingId ?? "";
        if (!id || !stagingId) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Staged import not found",
          );
          return;
        }
        const form = yield* readFormUrlEncoded(req).pipe(
          Effect.catchAll(() => Effect.succeed(new URLSearchParams())),
        );
        const allowBalanceMismatch =
          form.get("allowBalanceMismatch") === "true";
        const forceUpload = form.get("forceUpload") === "true";

        const service = yield* FinanceService;
        const outcome = yield* service
          .commitStagedCreditCardImport(id, stagingId, {
            allowBalanceMismatch,
            forceUpload,
          })
          .pipe(Effect.either);

        if (outcome._tag === "Left") {
          yield* sendRedirect(
            res,
            `/finance/credit-cards/${id}/imports/stage/${encodeURIComponent(stagingId)}?error=${encodeURIComponent(formatErrorMessage(outcome.left))}`,
            303,
          );
          return;
        }

        const r = outcome.right;
        const summary =
          r.skippedDuplicateCount > 0
            ? `Imported ${r.importedCount} credit card transaction(s) (${r.skippedDuplicateCount} duplicate(s) dropped).`
            : `Imported ${r.importedCount} credit card transaction(s).`;

        yield* sendRedirect(
          res,
          `/finance/credit-cards/${id}?notice=${encodeURIComponent(summary)}`,
          303,
        );
      }),
  },
  {
    method: "POST",
    pattern: "/finance/credit-cards/:id/imports/stage/:stagingId/cancel",
    handler: ({ res, params }) =>
      Effect.gen(function* () {
        const id = parsePositiveInt(params.id);
        const stagingId = params.stagingId ?? "";
        if (!id || !stagingId) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Staged import not found",
          );
          return;
        }
        const service = yield* FinanceService;
        yield* service
          .cancelStagedCreditCardImport(id, stagingId)
          .pipe(Effect.either);
        yield* sendRedirect(
          res,
          `/finance/credit-cards/${id}?notice=${encodeURIComponent("CSV import cancelled.")}`,
          303,
        );
      }),
  },
  {
    method: "DELETE",
    pattern: "/finance/credit-cards/:id/imports/:importId",
    handler: ({ req, res, params }) =>
      Effect.gen(function* () {
        const id = parsePositiveInt(params.id);
        const importId = params.importId ?? "";
        if (!id || !importId) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Import not found",
          );
          return;
        }
        const service = yield* FinanceService;
        const outcome = yield* service
          .undoCreditCardImport(id, importId)
          .pipe(Effect.either);
        const now = new Date();
        const detail =
          outcome._tag === "Right"
            ? yield* service.getCreditCardDetail(id, now)
            : undefined;

        yield* streamSse(req, res, (sse) => {
          if (outcome._tag === "Left") {
            sse.patchElements(
              renderFinanceAlert("danger", formatErrorMessage(outcome.left)),
            );
            return;
          }
          sse.patchElements(
            renderFinanceAlert(
              "success",
              `Undid CSV import (${outcome.right.deletedTransactionCount} transaction(s) removed).`,
            ),
          );
          if (detail) {
            sse.patchElements(renderCreditCardHeaderCard(detail.card, now));
            sse.patchElements(
              renderCreditCardTransactionsTable(
                id,
                detail.transactions,
                detail.categories,
              ),
            );
            sse.patchElements(
              renderCreditCardRecentImportsCard(id, detail.imports),
            );
          }
        });
      }),
  },
];
