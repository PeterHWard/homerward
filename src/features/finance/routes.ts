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
import { renderAdminPage } from "./admin-views.js";
import {
  renderExpensesReportPage,
  renderExpensesVsBalanceCard,
} from "./expense-views.js";
import {
  buildExpensesReportUrl,
  getDefaultExpensesDateRange,
  parseExpensesReportQuery,
} from "./expenses.js";
import {
  buildDefaultIncomeSources,
  generateQuarterKeys,
  normalizeHorizonYears,
  normalizeLookbackMonths,
  type ProjectionConfig,
  type ProjectionIncomeSourceConfig,
  type ProjectionOneOff,
} from "./projections.js";
import {
  renderProjectionsPage,
  renderProjectionsWorkspace,
  renderSaveProjectionModal,
} from "./projections-views.js";
import { RelayImportService } from "./relay.js";
import {
  renderRelayImportModal,
  renderRelayStagingReviewPage,
} from "./relay-views.js";
import {
  renderDiagnoseAccountPage,
  renderDiagnoseWorkspace,
  renderInsertCorrectiveModal,
  renderTransactionRepairOverviewPage,
} from "./repair-views.js";
import { FinanceService } from "./service.js";
import {
  renderAutoLinkReviewPage,
  renderAutoLinkWorkspace,
  renderBulkCategorizeModal,
  renderBulkDeleteByFileModal,
  renderTransactionDetailModal,
  renderTransactionsGridTable,
  renderTransactionsPage,
} from "./transactions-view.js";
import {
  renderCreateCreditCardModal,
  renderCreateCreditCardTransactionModal,
  renderCreditCardDetailPage,
  renderCreditCardHeaderCard,
  renderCreditCardRecentImportsCard,
  renderCreditCardSettingsModal,
  renderCreditCardTransactionsTable,
  renderCreditCardUploadModal,
  renderStagedCreditCardImportReviewPage,
  renderStagedCreditCardImportWorkspace,
} from "./credit-card-views.js";
import {
  renderAccountDetailPage,
  renderAccountHeaderCard,
  renderAccountSettingsModal,
  renderAccountUploadModal,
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

const parseNonNegativeCents = (raw: string | null): number => {
  if (!raw) return 0;
  const n = Number.parseFloat(raw.replace(/[$,\s]/g, ""));
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100);
};

const parseFiniteNumber = (raw: string | null, fallback: number): number => {
  if (!raw) return fallback;
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) ? n : fallback;
};

const parseProjectionConfigFromForm = (
  form: URLSearchParams,
): ProjectionConfig => {
  const savedProjectionId = parsePositiveInt(
    form.get("savedProjectionId") ?? undefined,
  );
  const savedProjectionName = (form.get("savedProjectionName") ?? "").trim() || null;
  const horizonYears = normalizeHorizonYears(
    Number.parseInt(form.get("horizonYears") ?? "1", 10),
  );
  const lookbackMonths = normalizeLookbackMonths(
    Number.parseInt(form.get("lookbackMonths") ?? "12", 10),
  );
  const inflationPercent = parseFiniteNumber(form.get("inflationPercent"), 3.0);
  const quarterlyExpenseCents = parseNonNegativeCents(
    form.get("quarterlyExpenseDollars"),
  );

  const sourceCount = Math.max(
    0,
    Math.min(100, Number.parseInt(form.get("sourceCount") ?? "0", 10) || 0),
  );
  const incomeSources: ProjectionIncomeSourceConfig[] = [];
  for (let i = 0; i < sourceCount; i += 1) {
    const id = form.get(`source_${i}_id`) ?? `source:${i}`;
    const userId = Number.parseInt(form.get(`source_${i}_userId`) ?? "0", 10) || 0;
    const userLabel = form.get(`source_${i}_userLabel`) ?? "User";
    const label = form.get(`source_${i}_label`) ?? "Combined";
    const selected = form.get(`source_${i}_selected`) === "1";
    const quarterlyIncomeCents = parseNonNegativeCents(
      form.get(`source_${i}_income`),
    );
    const annualIncreasePercent = parseFiniteNumber(
      form.get(`source_${i}_increase`),
      0,
    );
    incomeSources.push({
      id,
      userId,
      userLabel,
      sourceType: "combined",
      label,
      selected,
      quarterlyIncomeCents,
      annualIncreasePercent,
    });
  }

  const oneOffCount = Math.max(
    0,
    Math.min(200, Number.parseInt(form.get("oneOffCount") ?? "0", 10) || 0),
  );
  const oneOffs: ProjectionOneOff[] = [];
  for (let i = 0; i < oneOffCount; i += 1) {
    const id = form.get(`oneoff_${i}_id`) ?? `oo-${i}`;
    const label = (form.get(`oneoff_${i}_label`) ?? "").trim();
    const kind =
      form.get(`oneoff_${i}_kind`) === "windfall" ? "windfall" : "expense";
    const quarterKey = form.get(`oneoff_${i}_quarter`) ?? "";
    const amountCents = parseNonNegativeCents(form.get(`oneoff_${i}_amount`));
    oneOffs.push({
      id,
      label,
      kind,
      quarterKey,
      amountCents,
    });
  }

  return {
    savedProjectionId,
    savedProjectionName,
    horizonYears,
    lookbackMonths,
    inflationPercent,
    quarterlyExpenseCents,
    incomeSources,
    oneOffs,
  };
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
    readonly isCurrent: boolean;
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
      const isCurrentPresent = formData.get("isCurrentPresent") === "1";
      const isCurrent = isCurrentPresent
        ? formData.get("isCurrent") === "true"
        : formData.get("isCurrent") !== "false";
      return {
        csvText,
        filename: fileEntry.name || "upload.csv",
        includePending: formData.get("includePending") === "true",
        seedOpeningBalance: formData.get("seedOpeningBalance") !== "false",
        isCurrent,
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
    readonly isCurrent: boolean;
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
      const isCurrentPresent = formData.get("isCurrentPresent") === "1";
      const isCurrent = isCurrentPresent
        ? formData.get("isCurrent") === "true"
        : formData.get("isCurrent") !== "false";
      return {
        csvText,
        filename: fileEntry.name || "credit-card.csv",
        expectedBalanceDollars:
          typeof expectedBalanceRaw === "string" ? expectedBalanceRaw : "",
        isCurrent,
      };
    },
    catch: (cause) =>
      new Error(cause instanceof Error ? cause.message : String(cause)),
  });

const toDateInputToday = (now: Date = new Date()): string => {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

export const financeRoutes: ReadonlyArray<
  Route<FinanceService | RelayImportService>
> = [
  {
    method: "GET",
    pattern: "/admin",
    handler: ({ res, url, user }) =>
      Effect.gen(function* () {
        if (user && !user.roles.includes("ADMIN")) {
          yield* sendText(
            res,
            403,
            "text/plain; charset=utf-8",
            "Forbidden: ADMIN role required",
          );
          return;
        }
        const service = yield* FinanceService;
        const institutions = yield* service.listInstitutions();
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
          renderAdminPage({ institutions, user, alert }),
        );
      }),
  },
  {
    method: "POST",
    pattern: "/admin/institutions",
    handler: ({ req, res, user }) =>
      Effect.gen(function* () {
        if (user && !user.roles.includes("ADMIN")) {
          yield* sendText(
            res,
            403,
            "text/plain; charset=utf-8",
            "Forbidden: ADMIN role required",
          );
          return;
        }
        const form = yield* readFormUrlEncoded(req).pipe(
          Effect.catchAll(() => Effect.succeed(new URLSearchParams())),
        );
        const service = yield* FinanceService;
        const outcome = yield* service
          .createInstitution({
            name: form.get("name") ?? "",
            loginUrl: form.get("loginUrl") ?? "",
          })
          .pipe(Effect.either);
        if (outcome._tag === "Left") {
          yield* sendRedirect(
            res,
            `/admin?error=${encodeURIComponent(formatErrorMessage(outcome.left))}`,
            303,
          );
          return;
        }
        yield* sendRedirect(
          res,
          `/admin?notice=${encodeURIComponent(`Added institution "${outcome.right.name}".`)}`,
          303,
        );
      }),
  },
  {
    method: "POST",
    pattern: "/admin/institutions/:id",
    handler: ({ req, res, params, user }) =>
      Effect.gen(function* () {
        if (user && !user.roles.includes("ADMIN")) {
          yield* sendText(
            res,
            403,
            "text/plain; charset=utf-8",
            "Forbidden: ADMIN role required",
          );
          return;
        }
        const id = parsePositiveInt(params.id);
        if (!id) {
          yield* sendRedirect(
            res,
            `/admin?error=${encodeURIComponent("Institution not found.")}`,
            303,
          );
          return;
        }
        const form = yield* readFormUrlEncoded(req).pipe(
          Effect.catchAll(() => Effect.succeed(new URLSearchParams())),
        );
        const service = yield* FinanceService;
        const outcome = yield* service
          .updateInstitution(id, {
            name: form.get("name") ?? "",
            loginUrl: form.get("loginUrl") ?? "",
          })
          .pipe(Effect.either);
        if (outcome._tag === "Left") {
          yield* sendRedirect(
            res,
            `/admin?error=${encodeURIComponent(formatErrorMessage(outcome.left))}`,
            303,
          );
          return;
        }
        yield* sendRedirect(
          res,
          `/admin?notice=${encodeURIComponent(`Updated institution "${outcome.right.name}".`)}`,
          303,
        );
      }),
  },
  {
    method: "POST",
    pattern: "/admin/institutions/:id/delete",
    handler: ({ res, params, user }) =>
      Effect.gen(function* () {
        if (user && !user.roles.includes("ADMIN")) {
          yield* sendText(
            res,
            403,
            "text/plain; charset=utf-8",
            "Forbidden: ADMIN role required",
          );
          return;
        }
        const id = parsePositiveInt(params.id);
        if (!id) {
          yield* sendRedirect(
            res,
            `/admin?error=${encodeURIComponent("Institution not found.")}`,
            303,
          );
          return;
        }
        const service = yield* FinanceService;
        const outcome = yield* service
          .deleteInstitution(id)
          .pipe(Effect.either);
        if (outcome._tag === "Left") {
          yield* sendRedirect(
            res,
            `/admin?error=${encodeURIComponent(formatErrorMessage(outcome.left))}`,
            303,
          );
          return;
        }
        yield* sendRedirect(
          res,
          `/admin?notice=${encodeURIComponent("Institution deleted.")}`,
          303,
        );
      }),
  },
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
          renderFinanceDashboardPage({
            summary,
            weeklyChart,
            user,
            alert,
            search,
            staleOnly,
            now,
          }),
        );
      }),
  },
  {
    method: "GET",
    pattern: "/finance/modal/relay-import",
    handler: ({ req, res }) =>
      streamSse(req, res, (sse) => {
        sse.patchElements(renderRelayImportModal());
      }),
  },
  {
    method: "POST",
    pattern: "/finance/imports/relay",
    handler: ({ req, res, user }) =>
      Effect.gen(function* () {
        const userId = user?.id ?? 0;
        const parsedForm = yield* parseCsvUploadForm(req).pipe(Effect.either);
        if (parsedForm._tag === "Left") {
          yield* sendRedirect(
            res,
            `/finance?error=${encodeURIComponent(parsedForm.left.message)}`,
            303,
          );
          return;
        }
        const relay = yield* RelayImportService;
        const outcome = yield* relay
          .stageRelayCsv({
            userId,
            csvText: parsedForm.right.csvText,
            filename: parsedForm.right.filename,
            includePending: parsedForm.right.includePending,
          })
          .pipe(Effect.either);
        if (outcome._tag === "Left") {
          yield* sendRedirect(
            res,
            `/finance?error=${encodeURIComponent(formatErrorMessage(outcome.left))}`,
            303,
          );
          return;
        }
        yield* sendRedirect(
          res,
          `/finance/imports/relay/stage/${encodeURIComponent(outcome.right.stagingId)}`,
          303,
        );
      }),
  },
  {
    method: "GET",
    pattern: "/finance/imports/relay/stage/:stagingId",
    handler: ({ res, url, params, user }) =>
      Effect.gen(function* () {
        const stagingId = params.stagingId ?? "";
        if (!stagingId) {
          yield* sendRedirect(res, "/finance", 303);
          return;
        }
        const relay = yield* RelayImportService;
        const outcome = yield* relay
          .getRelayStagingReview(user?.id ?? 0, stagingId)
          .pipe(Effect.either);
        if (outcome._tag === "Left") {
          yield* sendRedirect(
            res,
            `/finance?error=${encodeURIComponent(formatErrorMessage(outcome.left))}`,
            303,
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
        const summaryRequested = url.searchParams.get("summary") === "1";
        const rawStep = url.searchParams.get("step");
        let activeStepIndex: number | null = null;
        if (!summaryRequested && outcome.right.accounts.length > 0) {
          if (rawStep !== null) {
            const parsedStep = Number.parseInt(rawStep, 10);
            if (
              !Number.isNaN(parsedStep) &&
              parsedStep >= 0 &&
              parsedStep < outcome.right.accounts.length
            ) {
              activeStepIndex = parsedStep;
            }
          } else {
            // Auto-open modal on the first account needing mapping or balance validation
            const firstIncomplete = outcome.right.accounts.findIndex(
              (a) =>
                a.resolutionStatus === "ambiguous" ||
                a.resolutionStatus === "unmapped" ||
                a.balanceStatus === "missing_balance" ||
                a.balanceStatus === "mismatch",
            );
            activeStepIndex = firstIncomplete >= 0 ? firstIncomplete : null;
          }
        }
        yield* sendHtml(
          res,
          200,
          renderRelayStagingReviewPage({
            review: outcome.right,
            user,
            activeStepIndex,
            alert,
          }),
        );
      }),
  },
  {
    method: "POST",
    pattern: "/finance/imports/relay/stage/:stagingId/step",
    handler: ({ req, res, params, user }) =>
      Effect.gen(function* () {
        const stagingId = params.stagingId ?? "";
        const base = `/finance/imports/relay/stage/${encodeURIComponent(stagingId)}`;
        const form = yield* readFormUrlEncoded(req).pipe(
          Effect.catchAll(() => Effect.succeed(new URLSearchParams())),
        );
        const csvAccountName = (form.get("csvAccountName") ?? "").trim();
        const rawTarget = (form.get("target") ?? "").trim();
        const reportedBalance = form.get("reportedBalance") ?? "";
        const stepIdxRaw = Number.parseInt(form.get("stepIndex") ?? "0", 10);
        const currentStep = Number.isNaN(stepIdxRaw) ? 0 : stepIdxRaw;

        if (!stagingId || !csvAccountName || !rawTarget) {
          yield* sendRedirect(
            res,
            `${base}?step=${currentStep}&error=${encodeURIComponent("Please select a target account or Skip.")}`,
            303,
          );
          return;
        }

        let target:
          | { readonly kind: "skip" }
          | { readonly kind: "bank" | "credit_card"; readonly targetId: number };
        if (rawTarget === "skip") {
          target = { kind: "skip" };
        } else {
          const [kind, idStr] = rawTarget.split(":");
          const targetId = parsePositiveInt(idStr);
          if ((kind !== "bank" && kind !== "credit_card") || !targetId) {
            yield* sendRedirect(
              res,
              `${base}?step=${currentStep}&error=${encodeURIComponent("Invalid account selection.")}`,
              303,
            );
            return;
          }
          target = { kind, targetId };
        }

        const relay = yield* RelayImportService;
        const outcome = yield* relay
          .updateRelayAccountStep({
            userId: user?.id ?? 0,
            stagingId,
            csvAccountName,
            target,
            reportedBalanceDollars: reportedBalance,
          })
          .pipe(Effect.either);

        if (outcome._tag === "Left") {
          yield* sendRedirect(
            res,
            `${base}?step=${currentStep}&error=${encodeURIComponent(formatErrorMessage(outcome.left))}`,
            303,
          );
          return;
        }

        const nextStep = currentStep + 1;
        if (nextStep < outcome.right.accounts.length) {
          yield* sendRedirect(res, `${base}?step=${nextStep}`, 303);
        } else {
          yield* sendRedirect(res, `${base}?summary=1`, 303);
        }
      }),
  },
  {
    method: "POST",
    pattern: "/finance/imports/relay/stage/:stagingId/mapping",
    handler: ({ req, res, params, user }) =>
      Effect.gen(function* () {
        const stagingId = params.stagingId ?? "";
        const base = `/finance/imports/relay/stage/${encodeURIComponent(stagingId)}`;
        const form = yield* readFormUrlEncoded(req).pipe(
          Effect.catchAll(() => Effect.succeed(new URLSearchParams())),
        );
        const csvAccountName = (form.get("csvAccountName") ?? "").trim();
        const rawTarget = (form.get("target") ?? "").trim();
        if (!stagingId || !csvAccountName || !rawTarget) {
          yield* sendRedirect(
            res,
            `${base}?error=${encodeURIComponent("Please select a target account or Skip.")}`,
            303,
          );
          return;
        }

        let target:
          | { readonly kind: "skip" }
          | { readonly kind: "bank" | "credit_card"; readonly targetId: number };
        if (rawTarget === "skip") {
          target = { kind: "skip" };
        } else {
          const [kind, idStr] = rawTarget.split(":");
          const targetId = parsePositiveInt(idStr);
          if ((kind !== "bank" && kind !== "credit_card") || !targetId) {
            yield* sendRedirect(
              res,
              `${base}?error=${encodeURIComponent("Invalid account selection.")}`,
              303,
            );
            return;
          }
          target = { kind, targetId };
        }

        const relay = yield* RelayImportService;
        const outcome = yield* relay
          .updateRelayAccountMapping({
            userId: user?.id ?? 0,
            stagingId,
            csvAccountName,
            target,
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
          `${base}?notice=${encodeURIComponent(`Saved mapping for "${csvAccountName}".`)}`,
          303,
        );
      }),
  },
  {
    method: "POST",
    pattern: "/finance/imports/relay/stage/:stagingId/balance",
    handler: ({ req, res, params, user }) =>
      Effect.gen(function* () {
        const stagingId = params.stagingId ?? "";
        const base = `/finance/imports/relay/stage/${encodeURIComponent(stagingId)}`;
        const form = yield* readFormUrlEncoded(req).pipe(
          Effect.catchAll(() => Effect.succeed(new URLSearchParams())),
        );
        const csvAccountName = (form.get("csvAccountName") ?? "").trim();
        const reportedBalance = form.get("reportedBalance") ?? "";
        if (!stagingId || !csvAccountName) {
          yield* sendRedirect(
            res,
            `${base}?error=${encodeURIComponent("Account name is required.")}`,
            303,
          );
          return;
        }

        const relay = yield* RelayImportService;
        const outcome = yield* relay
          .updateRelayAccountBalance({
            userId: user?.id ?? 0,
            stagingId,
            csvAccountName,
            reportedBalanceDollars: reportedBalance,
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
          `${base}?notice=${encodeURIComponent(`Saved balance for "${csvAccountName}".`)}`,
          303,
        );
      }),
  },
  {
    method: "POST",
    pattern: "/finance/imports/relay/stage/:stagingId/commit",
    handler: ({ req, res, params, user }) =>
      Effect.gen(function* () {
        const stagingId = params.stagingId ?? "";
        const base = `/finance/imports/relay/stage/${encodeURIComponent(stagingId)}`;
        const form = yield* readFormUrlEncoded(req).pipe(
          Effect.catchAll(() => Effect.succeed(new URLSearchParams())),
        );
        const skipDuplicates = form.get("skipDuplicates") === "true";
        const isCurrent =
          form.get("isCurrentPresent") === "1"
            ? form.get("isCurrent") === "true"
            : form.get("isCurrent") !== "false";
        const forceUpload = form.get("forceUpload") === "true";

        const relay = yield* RelayImportService;
        const outcome = yield* relay
          .commitRelayStaging({
            userId: user?.id ?? 0,
            stagingId,
            skipDuplicates,
            isCurrent,
            forceUpload,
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

        const r = outcome.right;
        const details: string[] = [];
        if (r.skippedDuplicateCount > 0) {
          details.push(`${r.skippedDuplicateCount} duplicate(s) skipped`);
        }
        if (r.skippedAccountCount > 0) {
          details.push(`${r.skippedAccountCount} account(s) skipped`);
        }
        const summary =
          details.length > 0
            ? `Imported ${r.importedCount} transaction(s) across ${r.accountsUpdatedCount} account(s) (${details.join(", ")}).`
            : `Imported ${r.importedCount} transaction(s) across ${r.accountsUpdatedCount} account(s).`;

        if (r.autoLinkStagingId) {
          const reviewNotice = `${summary} Review ${r.candidateSelfTransferCount} candidate self-transfer pair(s) below.`;
          yield* sendRedirect(
            res,
            `/finance/transactions/auto-link/stage/${encodeURIComponent(r.autoLinkStagingId)}?notice=${encodeURIComponent(reviewNotice)}`,
            303,
          );
          return;
        }

        yield* sendRedirect(
          res,
          `/finance?notice=${encodeURIComponent(summary)}`,
          303,
        );
      }),
  },
  {
    method: "POST",
    pattern: "/finance/imports/relay/stage/:stagingId/cancel",
    handler: ({ res, params, user }) =>
      Effect.gen(function* () {
        const stagingId = params.stagingId ?? "";
        if (stagingId) {
          const relay = yield* RelayImportService;
          yield* relay
            .cancelRelayStaging(user?.id ?? 0, stagingId)
            .pipe(Effect.either);
        }
        yield* sendRedirect(
          res,
          `/finance?notice=${encodeURIComponent("SoFi Relay import cancelled.")}`,
          303,
        );
      }),
  },
  {
    method: "GET",
    pattern: "/finance/transactions",
    handler: ({ res, url, user }) =>
      Effect.gen(function* () {
        const service = yield* FinanceService;
        const search = url.searchParams.get("q") ?? "";
        const from = (url.searchParams.get("from") ?? "").trim();
        const to = (url.searchParams.get("to") ?? "").trim();
        const grid = yield* service.getUnifiedTransactionsGrid({
          search,
          from: /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : undefined,
          to: /^\d{4}-\d{2}-\d{2}$/.test(to) ? to : undefined,
        });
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
          renderTransactionsPage({
            grid,
            search,
            from: /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : "",
            to: /^\d{4}-\d{2}-\d{2}$/.test(to) ? to : "",
            alert,
            user,
          }),
        );
      }),
  },
  {
    method: "POST",
    pattern: "/finance/transactions/auto-link/stage",
    handler: ({ res }) =>
      Effect.gen(function* () {
        const service = yield* FinanceService;
        const outcome = yield* service
          .stageAutoLinkSelfTransfers()
          .pipe(Effect.either);
        if (outcome._tag === "Left") {
          yield* sendRedirect(
            res,
            `/finance/transactions?error=${encodeURIComponent(formatErrorMessage(outcome.left))}`,
            303,
          );
          return;
        }
        if (outcome.right.pairs.length === 0) {
          yield* service
            .cancelStagedAutoLinks(outcome.right.stagingId)
            .pipe(Effect.either);
          yield* sendRedirect(
            res,
            `/finance/transactions?notice=${encodeURIComponent("No unlinked matching self-transfer pairs found.")}`,
            303,
          );
          return;
        }
        yield* sendRedirect(
          res,
          `/finance/transactions/auto-link/stage/${encodeURIComponent(outcome.right.stagingId)}`,
          303,
        );
      }),
  },
  {
    method: "GET",
    pattern: "/finance/transactions/auto-link/stage/:stagingId",
    handler: ({ res, url, params, user }) =>
      Effect.gen(function* () {
        const stagingId = params.stagingId ?? "";
        if (!stagingId) {
          yield* sendRedirect(res, "/finance/transactions", 303);
          return;
        }
        const service = yield* FinanceService;
        const outcome = yield* service
          .getStagedAutoLinkReview(stagingId)
          .pipe(Effect.either);
        if (outcome._tag === "Left") {
          yield* sendRedirect(
            res,
            `/finance/transactions?error=${encodeURIComponent(formatErrorMessage(outcome.left))}`,
            303,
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
        const summaryRequested = url.searchParams.get("summary") === "1";
        const rawStep = url.searchParams.get("step");
        let activeStepIndex: number | null = null;
        if (!summaryRequested && outcome.right.pairs.length > 0) {
          if (rawStep !== null) {
            const parsedStep = Number.parseInt(rawStep, 10);
            activeStepIndex =
              !Number.isNaN(parsedStep) &&
              parsedStep >= 0 &&
              parsedStep < outcome.right.pairs.length
                ? parsedStep
                : null;
          } else {
            activeStepIndex = 0;
          }
        }
        yield* sendHtml(
          res,
          200,
          renderAutoLinkReviewPage({
            review: outcome.right,
            user,
            activeStepIndex,
            alert,
          }),
        );
      }),
  },
  {
    method: "GET",
    pattern: "/finance/transactions/auto-link/stage/:stagingId/step",
    handler: ({ req, res, url, params }) =>
      Effect.gen(function* () {
        const stagingId = params.stagingId ?? "";
        if (!stagingId) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Staged session not found",
          );
          return;
        }
        const summaryRequested = url.searchParams.get("summary") === "1";
        const rawStep = url.searchParams.get("step");
        const parsedStep =
          !summaryRequested && rawStep !== null
            ? Number.parseInt(rawStep, 10)
            : null;
        const activeStep =
          parsedStep !== null && !Number.isNaN(parsedStep) ? parsedStep : null;

        const service = yield* FinanceService;
        const outcome = yield* service
          .getStagedAutoLinkReview(stagingId)
          .pipe(Effect.either);
        yield* streamSse(req, res, (sse) => {
          if (outcome._tag === "Left") {
            sse.patchElements(
              renderFinanceAlert("danger", formatErrorMessage(outcome.left)),
            );
            return;
          }
          sse.patchElements(
            renderAutoLinkWorkspace(outcome.right, activeStep),
          );
        });
      }),
  },
  {
    method: "POST",
    pattern: "/finance/transactions/auto-link/stage/:stagingId/rows/:rowId/veto",
    handler: ({ req, res, url, params }) =>
      Effect.gen(function* () {
        const stagingId = params.stagingId ?? "";
        const rowId = parsePositiveInt(params.rowId);
        const vetoed = url.searchParams.get("vetoed") === "true";
        const advance = url.searchParams.get("advance") === "1";
        const rawStep = url.searchParams.get("step");
        if (!stagingId || !rowId) {
          yield* sendText(
            res,
            400,
            "text/plain; charset=utf-8",
            "Invalid veto parameters",
          );
          return;
        }
        const service = yield* FinanceService;
        const outcome = yield* service
          .setStagedAutoLinkVeto(stagingId, rowId, vetoed)
          .pipe(Effect.either);
        yield* streamSse(req, res, (sse) => {
          if (outcome._tag === "Left") {
            sse.patchElements(
              renderFinanceAlert("danger", formatErrorMessage(outcome.left)),
            );
            return;
          }
          let nextStep: number | null = null;
          if (advance && rawStep !== null) {
            const cur = Number.parseInt(rawStep, 10);
            if (!Number.isNaN(cur) && cur + 1 < outcome.right.pairs.length) {
              nextStep = cur + 1;
            }
          }
          sse.patchElements(renderFinanceAlert("none"));
          sse.patchElements(renderAutoLinkWorkspace(outcome.right, nextStep));
        });
      }),
  },
  {
    method: "POST",
    pattern: "/finance/transactions/auto-link/stage/:stagingId/commit",
    handler: ({ res, params }) =>
      Effect.gen(function* () {
        const stagingId = params.stagingId ?? "";
        if (!stagingId) {
          yield* sendRedirect(res, "/finance/transactions", 303);
          return;
        }
        const service = yield* FinanceService;
        const outcome = yield* service
          .commitStagedAutoLinks(stagingId)
          .pipe(Effect.either);
        if (outcome._tag === "Left") {
          yield* sendRedirect(
            res,
            `/finance/transactions?error=${encodeURIComponent(formatErrorMessage(outcome.left))}`,
            303,
          );
          return;
        }
        const r = outcome.right;
        const summary =
          r.linkedCount === 0 && r.vetoedCount > 0
            ? `No self-transfers linked (${r.vetoedCount} vetoed).`
            : r.vetoedCount > 0
              ? `Linked ${r.linkedCount} self-transfer pair(s) (${r.vetoedCount} vetoed).`
              : `Linked ${r.linkedCount} self-transfer pair(s).`;
        yield* sendRedirect(
          res,
          `/finance/transactions?notice=${encodeURIComponent(summary)}`,
          303,
        );
      }),
  },
  {
    method: "POST",
    pattern: "/finance/transactions/auto-link/stage/:stagingId/cancel",
    handler: ({ res, params }) =>
      Effect.gen(function* () {
        const stagingId = params.stagingId ?? "";
        if (stagingId) {
          const service = yield* FinanceService;
          yield* service.cancelStagedAutoLinks(stagingId).pipe(Effect.either);
        }
        yield* sendRedirect(
          res,
          `/finance/transactions?notice=${encodeURIComponent("Auto-link cancelled.")}`,
          303,
        );
      }),
  },
  {
    method: "GET",
    pattern: "/finance/transactions/modal/bulk-categorize",
    handler: ({ req, res }) =>
      Effect.gen(function* () {
        const signals = yield* readSignals(req).pipe(
          Effect.catchAll(() => Effect.succeed({} as Record<string, unknown>)),
        );
        const ids = asString(signals.selectedTxnIds)
          .split(",")
          .map((s) => Number.parseInt(s.trim(), 10))
          .filter((n) => Number.isInteger(n) && n > 0);
        const service = yield* FinanceService;
        const categories = yield* service.listExpenseCategories();
        yield* streamSse(req, res, (sse) => {
          if (ids.length === 0) {
            sse.patchElements(
              renderFinanceAlert(
                "warning",
                "Select at least one transaction to categorize.",
              ),
            );
            return;
          }
          sse.patchElements(renderFinanceAlert("none"));
          sse.patchElements(
            renderBulkCategorizeModal({
              selectedCount: ids.length,
              categories,
            }),
          );
          sse.patchSignals(JSON.stringify({ bulkCategory: "" }));
        });
      }),
  },
  {
    method: "POST",
    pattern: "/finance/transactions/bulk-categorize",
    handler: ({ req, res }) =>
      Effect.gen(function* () {
        const service = yield* FinanceService;
        const signals = yield* readSignals(req);
        const ids = asString(signals.selectedTxnIds)
          .split(",")
          .map((s) => Number.parseInt(s.trim(), 10))
          .filter((n) => Number.isInteger(n) && n > 0);
        const category = asString(signals.bulkCategory);

        const outcome = yield* service
          .bulkCategorizeTransactions(ids, category)
          .pipe(Effect.either);

        const search = asString(signals.txnGridSearch);
        const from = asString(signals.txnGridFrom).trim();
        const to = asString(signals.txnGridTo).trim();
        const grid =
          outcome._tag === "Right"
            ? yield* service.getUnifiedTransactionsGrid({
                search,
                from: /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : undefined,
                to: /^\d{4}-\d{2}-\d{2}$/.test(to) ? to : undefined,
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
          sse.patchSignals(
            JSON.stringify({ selectedTxnIds: "", bulkCategory: "" }),
          );
          const label = category.trim()
            ? `"${category.trim()}"`
            : "Uncategorized";
          sse.patchElements(
            renderFinanceAlert(
              "success",
              `Applied category ${label} to ${outcome.right.updatedCount} expense transaction(s).`,
            ),
          );
          if (grid) {
            sse.patchElements(renderTransactionsGridTable(grid));
          }
        });
      }),
  },
  {
    method: "GET",
    pattern: "/finance/transactions/modal/bulk-delete",
    handler: ({ req, res }) =>
      Effect.gen(function* () {
        const service = yield* FinanceService;
        const files = yield* service.listImportedFilenames();
        yield* streamSse(req, res, (sse) => {
          sse.patchElements(renderBulkDeleteByFileModal(files));
        });
      }),
  },
  {
    method: "POST",
    pattern: "/finance/transactions/bulk-delete-by-file",
    handler: ({ req, res }) =>
      Effect.gen(function* () {
        const form = yield* readFormUrlEncoded(req).pipe(
          Effect.catchAll(() => Effect.succeed(new URLSearchParams())),
        );
        const filename = (form.get("filename") ?? "").trim();
        const service = yield* FinanceService;
        const outcome = yield* service
          .deleteTransactionsByFilename(filename)
          .pipe(Effect.either);
        if (outcome._tag === "Left") {
          yield* sendRedirect(
            res,
            `/finance/transactions?error=${encodeURIComponent(formatErrorMessage(outcome.left))}`,
            303,
          );
          return;
        }
        yield* sendRedirect(
          res,
          `/finance/transactions?notice=${encodeURIComponent(`Deleted ${outcome.right.deletedCount} transaction(s) imported from "${filename}".`)}`,
          303,
        );
      }),
  },
  {
    method: "GET",
    pattern: "/finance/transactions/grid",
    handler: ({ req, res, url }) =>
      Effect.gen(function* () {
        const service = yield* FinanceService;
        const signals = yield* readSignals(req).pipe(
          Effect.catchAll(() => Effect.succeed({} as Record<string, unknown>)),
        );
        const searchParam = url.searchParams.get("q");
        const search =
          searchParam !== null ? searchParam : asString(signals.txnGridSearch);
        const from = (
          url.searchParams.get("from") ?? asString(signals.txnGridFrom)
        ).trim();
        const to = (
          url.searchParams.get("to") ?? asString(signals.txnGridTo)
        ).trim();
        const grid = yield* service.getUnifiedTransactionsGrid({
          search,
          from: /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : undefined,
          to: /^\d{4}-\d{2}-\d{2}$/.test(to) ? to : undefined,
        });
        yield* streamSse(req, res, (sse) => {
          sse.patchElements(renderTransactionsGridTable(grid));
        });
      }),
  },
  {
    method: "GET",
    pattern: "/finance/transactions/:transactionId/modal",
    handler: ({ req, res, url, params }) =>
      Effect.gen(function* () {
        const transactionId = parsePositiveInt(params.transactionId);
        if (!transactionId) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Transaction not found",
          );
          return;
        }
        const editMode = url.searchParams.get("edit") === "true";
        const service = yield* FinanceService;
        const outcome = yield* service
          .getTransactionModalDetail(transactionId)
          .pipe(Effect.either);

        yield* streamSse(req, res, (sse) => {
          if (outcome._tag === "Left") {
            sse.patchElements(
              renderFinanceAlert("danger", formatErrorMessage(outcome.left)),
            );
            return;
          }
          const detail = outcome.right;
          sse.patchElements(
            renderTransactionDetailModal({ detail, editMode }),
          );
          if (editMode) {
            sse.patchSignals(
              JSON.stringify({
                modalTxnType:
                  detail.item.transactionType === "self-transfer"
                    ? "self-transfer"
                    : detail.item.transactionType === "credit"
                      ? "credit"
                      : "payment",
                modalTxnCategory: detail.item.category ?? "",
                modalLinkedTxnId:
                  detail.item.linkedTransactionId !== null
                    ? String(detail.item.linkedTransactionId)
                    : "",
                modalTransferDesc: detail.linkedTransfer?.description ?? "",
              }),
            );
          }
        });
      }),
  },
  {
    method: "POST",
    pattern: "/finance/transactions/:transactionId",
    handler: ({ req, res, params }) =>
      Effect.gen(function* () {
        const transactionId = parsePositiveInt(params.transactionId);
        if (!transactionId) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Transaction not found",
          );
          return;
        }
        const service = yield* FinanceService;
        const signals = yield* readSignals(req);

        const rawType = asString(signals.modalTxnType);
        const transactionType =
          rawType === "self-transfer"
            ? ("self-transfer" as const)
            : rawType === "credit"
              ? ("credit" as const)
              : rawType === "payment"
                ? ("payment" as const)
                : undefined;

        const rawLinked = asString(signals.modalLinkedTxnId).trim();
        const linkedTransactionId =
          rawLinked.length === 0 ? null : parsePositiveInt(rawLinked);

        const outcome = yield* service
          .updateTransactionFromModal(transactionId, {
            transactionType,
            expensePrimaryCategory: asString(signals.modalTxnCategory),
            linkedTransactionId,
            transferDescription: asString(signals.modalTransferDesc),
          })
          .pipe(Effect.either);

        const search = asString(signals.txnGridSearch);
        const from = asString(signals.txnGridFrom).trim();
        const to = asString(signals.txnGridTo).trim();
        const grid =
          outcome._tag === "Right"
            ? yield* service.getUnifiedTransactionsGrid({
                search,
                from: /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : undefined,
                to: /^\d{4}-\d{2}-\d{2}$/.test(to) ? to : undefined,
              })
            : undefined;

        yield* streamSse(req, res, (sse) => {
          if (outcome._tag === "Left") {
            sse.patchElements(
              renderFinanceAlert("danger", formatErrorMessage(outcome.left)),
            );
            return;
          }
          sse.patchElements(renderFinanceAlert("none"));
          if (grid) {
            sse.patchElements(renderTransactionsGridTable(grid));
          }
          sse.patchElements(
            renderTransactionDetailModal({
              detail: outcome.right,
              editMode: false,
              savedNotice: "Transaction updated.",
            }),
          );
        });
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
      Effect.gen(function* () {
        const service = yield* FinanceService;
        const institutions = yield* service.listInstitutions();
        const firstId = institutions[0] ? String(institutions[0].id) : "";
        yield* streamSse(req, res, (sse) => {
          sse.patchElements(renderCreateAccountModal(institutions));
          sse.patchSignals(
            JSON.stringify({
              acctName: "",
              acctInstitutionId: firstId,
              acctLastFour: "",
              acctType: "checking",
            }),
          );
        });
      }),
  },
  {
    method: "GET",
    pattern: "/finance/modal/account-upload",
    handler: ({ req, res, url }) =>
      Effect.gen(function* () {
        const accountId = parsePositiveInt(
          url.searchParams.get("accountId") ?? undefined,
        );
        if (!accountId) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Account not found",
          );
          return;
        }
        const service = yield* FinanceService;
        const outcome = yield* service
          .getAccountDetail(accountId)
          .pipe(Effect.either);
        yield* streamSse(req, res, (sse) => {
          if (outcome._tag === "Left") {
            sse.patchElements(
              renderFinanceAlert("danger", formatErrorMessage(outcome.left)),
            );
            return;
          }
          sse.patchElements(renderAccountUploadModal(outcome.right.account));
        });
      }),
  },
  {
    method: "GET",
    pattern: "/finance/modal/account-settings",
    handler: ({ req, res, url }) =>
      Effect.gen(function* () {
        const accountId = parsePositiveInt(
          url.searchParams.get("accountId") ?? undefined,
        );
        if (!accountId) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Account not found",
          );
          return;
        }
        const service = yield* FinanceService;
        const outcome = yield* service
          .getAccountDetail(accountId)
          .pipe(Effect.either);
        yield* streamSse(req, res, (sse) => {
          if (outcome._tag === "Left") {
            sse.patchElements(
              renderFinanceAlert("danger", formatErrorMessage(outcome.left)),
            );
            return;
          }
          sse.patchElements(renderAccountSettingsModal(outcome.right));
        });
      }),
  },
  {
    method: "GET",
    pattern: "/finance/modal/credit-card-upload",
    handler: ({ req, res, url }) =>
      Effect.gen(function* () {
        const creditCardId = parsePositiveInt(
          url.searchParams.get("creditCardId") ?? undefined,
        );
        if (!creditCardId) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Credit card not found",
          );
          return;
        }
        const service = yield* FinanceService;
        const outcome = yield* service
          .getCreditCardDetail(creditCardId)
          .pipe(Effect.either);
        yield* streamSse(req, res, (sse) => {
          if (outcome._tag === "Left") {
            sse.patchElements(
              renderFinanceAlert("danger", formatErrorMessage(outcome.left)),
            );
            return;
          }
          sse.patchElements(renderCreditCardUploadModal(outcome.right.card));
        });
      }),
  },
  {
    method: "GET",
    pattern: "/finance/modal/credit-card-settings",
    handler: ({ req, res, url }) =>
      Effect.gen(function* () {
        const creditCardId = parsePositiveInt(
          url.searchParams.get("creditCardId") ?? undefined,
        );
        if (!creditCardId) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Credit card not found",
          );
          return;
        }
        const service = yield* FinanceService;
        const outcome = yield* service
          .getCreditCardDetail(creditCardId)
          .pipe(Effect.either);
        yield* streamSse(req, res, (sse) => {
          if (outcome._tag === "Left") {
            sse.patchElements(
              renderFinanceAlert("danger", formatErrorMessage(outcome.left)),
            );
            return;
          }
          sse.patchElements(renderCreditCardSettingsModal(outcome.right));
        });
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
            institutionId:
              parsePositiveInt(asString(signals.acctInstitutionId)) ??
              undefined,
            institutionName: asString(signals.acctInstitution) || undefined,
            lastFour: asString(signals.acctLastFour),
            accountType: asString(signals.acctType) || "checking",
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
            : dirRaw === "debit" || dirRaw === "self-transfer"
              ? "debit"
              : "signed";
        const transactionType =
          dirRaw === "self-transfer"
            ? ("self-transfer" as const)
            : dirRaw === "credit"
              ? ("credit" as const)
              : ("payment" as const);

        const outcome = yield* service
          .createTransaction({
            accountId,
            occurredAt: asString(signals.txnOccurredAt),
            amountDollars: asString(signals.txnAmount),
            direction,
            transactionType,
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
            isCurrent: parsedForm.right.isCurrent,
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
    pattern:
      "/finance/accounts/:id/imports/stage/:stagingId/rows/:rowId/self-transfer",
    handler: ({ req, res, url, params }) =>
      Effect.gen(function* () {
        const id = parsePositiveInt(params.id);
        const stagingId = params.stagingId ?? "";
        const rowId = parsePositiveInt(params.rowId);
        const rawType = url.searchParams.get("type");
        const transactionType =
          rawType === "self-transfer"
            ? ("self-transfer" as const)
            : rawType === "credit"
              ? ("credit" as const)
              : ("payment" as const);
        const linkedTransactionId = parsePositiveInt(
          url.searchParams.get("linkedTransactionId") ?? undefined,
        );
        if (!id || !stagingId || !rowId) {
          yield* sendText(
            res,
            400,
            "text/plain; charset=utf-8",
            "Invalid self-transfer parameters",
          );
          return;
        }
        const service = yield* FinanceService;
        const outcome = yield* service
          .setStagedRowSelfTransfer(id, stagingId, rowId, {
            transactionType,
            linkedTransactionId,
          })
          .pipe(Effect.either);

        yield* streamSse(req, res, (sse) => {
          if (outcome._tag === "Left") {
            sse.patchElements(
              renderFinanceAlert("danger", formatErrorMessage(outcome.left)),
            );
            return;
          }
          sse.patchElements(renderFinanceAlert("none"));
          sse.patchElements(renderStagedImportWorkspace(outcome.right));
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
        const isCurrent =
          form.get("isCurrentPresent") === "1"
            ? form.get("isCurrent") === "true"
            : form.has("isCurrent")
              ? form.get("isCurrent") === "true"
              : undefined;

        const service = yield* FinanceService;
        const outcome = yield* service
          .commitStagedImport(id, stagingId, {
            allowBalanceMismatch,
            forceUpload,
            isCurrent,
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

        const autoLink = yield* service
          .stageAutoLinkSelfTransfers()
          .pipe(Effect.either);
        if (autoLink._tag === "Right") {
          if (autoLink.right.pairs.length > 0) {
            const reviewNotice = `${summary} Review ${autoLink.right.pairs.length} candidate self-transfer pair(s) below.`;
            yield* sendRedirect(
              res,
              `/finance/transactions/auto-link/stage/${encodeURIComponent(autoLink.right.stagingId)}?notice=${encodeURIComponent(reviewNotice)}`,
              303,
            );
            return;
          }
          yield* service
            .cancelStagedAutoLinks(autoLink.right.stagingId)
            .pipe(Effect.either);
        }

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
            institutionId:
              parsePositiveInt(asString(signals.editAcctInstitutionId)) ??
              undefined,
            institutionName: asString(signals.editAcctInstitution) || undefined,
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
          sse.patchElements(renderEmptyFinanceModal());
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
    pattern: "/finance/accounts/:id/sync",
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
        const now = new Date();
        const outcome = yield* service
          .markAccountSynced(id, now)
          .pipe(Effect.either);
        yield* streamSse(req, res, (sse) => {
          if (outcome._tag === "Left") {
            sse.patchElements(
              renderFinanceAlert("danger", formatErrorMessage(outcome.left)),
            );
            return;
          }
          sse.patchElements(
            renderFinanceAlert("success", "Account marked current."),
          );
          sse.patchElements(renderAccountHeaderCard(outcome.right, now));
        });
      }),
  },
  {
    method: "POST",
    pattern: "/finance/accounts/:id/reconcile-balance",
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
        const form = yield* readFormUrlEncoded(req).pipe(
          Effect.catchAll(() => Effect.succeed(new URLSearchParams())),
        );
        const currentBalance = form.get("currentBalance") ?? "";
        const service = yield* FinanceService;
        const outcome = yield* service
          .reconcileAccountBalance(id, currentBalance)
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
          `/finance/accounts/${id}?notice=${encodeURIComponent(`Updated current balance to ${formatCurrencyCents(outcome.right.currentBalanceCents)} (opening balance before first transaction: ${formatCurrencyCents(outcome.right.openingBalanceCents)}).`)}`,
          303,
        );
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
            : dirRaw === "debit" || dirRaw === "self-transfer"
              ? "debit"
              : "signed";
        const transactionType =
          dirRaw === "self-transfer"
            ? ("self-transfer" as const)
            : dirRaw === "credit"
              ? ("credit" as const)
              : ("payment" as const);

        const outcome = yield* service
          .createTransaction({
            accountId: targetAccountId,
            occurredAt: asString(signals.txnOccurredAt),
            amountDollars: asString(signals.txnAmount),
            direction,
            transactionType,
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
              renderTransactionsTable(
                id,
                detail.transactions,
                detail.categories,
                detail.linkedTransactionIds,
              ),
            );
          }
        });
      }),
  },
  {
    method: "POST",
    pattern: "/finance/accounts/:id/transactions/:txnId/type",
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
        const rawType = form.get("transactionType");
        const transactionType =
          rawType === "self-transfer"
            ? ("self-transfer" as const)
            : ("payment" as const);
        const service = yield* FinanceService;
        const outcome = yield* service
          .updateBankTransactionType(id, txnId, transactionType)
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
          `/finance/accounts/${id}?notice=${encodeURIComponent("Transaction type updated.")}`,
          303,
        );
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
      Effect.gen(function* () {
        const service = yield* FinanceService;
        const institutions = yield* service.listInstitutions();
        const firstId = institutions[0] ? String(institutions[0].id) : "";
        yield* streamSse(req, res, (sse) => {
          sse.patchElements(renderCreateCreditCardModal(institutions));
          sse.patchSignals(
            JSON.stringify({
              ccName: "",
              ccInstitutionId: firstId,
              ccLastFour: "",
            }),
          );
        });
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
            institutionId:
              parsePositiveInt(asString(signals.ccInstitutionId)) ?? undefined,
            issuer: asString(signals.ccIssuer) || undefined,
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
            institutionId:
              parsePositiveInt(asString(signals.editCcInstitutionId)) ??
              undefined,
            issuer: asString(signals.editCcIssuer) || undefined,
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
          sse.patchElements(renderEmptyFinanceModal());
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
    pattern: "/finance/credit-cards/:id/sync",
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
        const now = new Date();
        const outcome = yield* service
          .markCreditCardSynced(id, now)
          .pipe(Effect.either);
        yield* streamSse(req, res, (sse) => {
          if (outcome._tag === "Left") {
            sse.patchElements(
              renderFinanceAlert("danger", formatErrorMessage(outcome.left)),
            );
            return;
          }
          sse.patchElements(
            renderFinanceAlert("success", "Credit card marked current."),
          );
          sse.patchElements(renderCreditCardHeaderCard(outcome.right, now));
        });
      }),
  },
  {
    method: "POST",
    pattern: "/finance/credit-cards/:id/reconcile-balance",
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
        const form = yield* readFormUrlEncoded(req).pipe(
          Effect.catchAll(() => Effect.succeed(new URLSearchParams())),
        );
        const currentBalance = form.get("currentBalance") ?? "";
        const service = yield* FinanceService;
        const outcome = yield* service
          .reconcileCreditCardBalance(id, currentBalance)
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
          `/finance/credit-cards/${id}?notice=${encodeURIComponent(`Updated current balance to ${formatCurrencyCents(outcome.right.currentBalanceCents)} (opening balance before first transaction: ${formatCurrencyCents(outcome.right.openingBalanceCents)}).`)}`,
          303,
        );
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
            isCurrent: parsedForm.right.isCurrent,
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
    pattern:
      "/finance/credit-cards/:id/imports/stage/:stagingId/rows/:rowId/self-transfer",
    handler: ({ req, res, url, params }) =>
      Effect.gen(function* () {
        const id = parsePositiveInt(params.id);
        const stagingId = params.stagingId ?? "";
        const rowId = parsePositiveInt(params.rowId);
        const linkedTransactionId = parsePositiveInt(
          url.searchParams.get("linkedTransactionId") ?? undefined,
        );
        if (!id || !stagingId || !rowId) {
          yield* sendText(
            res,
            400,
            "text/plain; charset=utf-8",
            "Invalid self-transfer parameters",
          );
          return;
        }
        const service = yield* FinanceService;
        const outcome = yield* service
          .setStagedCreditCardRowSelfTransfer(
            id,
            stagingId,
            rowId,
            linkedTransactionId,
          )
          .pipe(Effect.either);

        yield* streamSse(req, res, (sse) => {
          if (outcome._tag === "Left") {
            sse.patchElements(
              renderFinanceAlert("danger", formatErrorMessage(outcome.left)),
            );
            return;
          }
          sse.patchElements(renderFinanceAlert("none"));
          sse.patchElements(
            renderStagedCreditCardImportWorkspace(outcome.right),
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
        const isCurrent =
          form.get("isCurrentPresent") === "1"
            ? form.get("isCurrent") === "true"
            : form.has("isCurrent")
              ? form.get("isCurrent") === "true"
              : undefined;

        const service = yield* FinanceService;
        const outcome = yield* service
          .commitStagedCreditCardImport(id, stagingId, {
            allowBalanceMismatch,
            forceUpload,
            isCurrent,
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

        const autoLink = yield* service
          .stageAutoLinkSelfTransfers()
          .pipe(Effect.either);
        if (autoLink._tag === "Right") {
          if (autoLink.right.pairs.length > 0) {
            const reviewNotice = `${summary} Review ${autoLink.right.pairs.length} candidate self-transfer pair(s) below.`;
            yield* sendRedirect(
              res,
              `/finance/transactions/auto-link/stage/${encodeURIComponent(autoLink.right.stagingId)}?notice=${encodeURIComponent(reviewNotice)}`,
              303,
            );
            return;
          }
          yield* service
            .cancelStagedAutoLinks(autoLink.right.stagingId)
            .pipe(Effect.either);
        }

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

  // --- Transaction Repair ---
  {
    method: "GET",
    pattern: "/finance/repair",
    handler: ({ res, url, user }) =>
      Effect.gen(function* () {
        if (!user) {
          yield* sendRedirect(res, "/login", 303);
          return;
        }
        const service = yield* FinanceService;
        const cards = yield* service.getTransactionRepairOverview();
        const notice = url.searchParams.get("notice") ?? undefined;
        yield* sendHtml(
          res,
          200,
          renderTransactionRepairOverviewPage({ user, cards, notice }),
        );
      }),
  },
  {
    method: "GET",
    pattern: "/finance/repair/:accountType/:accountId",
    handler: ({ res, url, params, user }) =>
      Effect.gen(function* () {
        if (!user) {
          yield* sendRedirect(res, "/login", 303);
          return;
        }
        const accountType =
          params.accountType === "bank" || params.accountType === "credit_card"
            ? params.accountType
            : null;
        const accountId = parsePositiveInt(params.accountId);
        if (!accountType || !accountId) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Account not found",
          );
          return;
        }
        const service = yield* FinanceService;
        const outcome = yield* service
          .diagnoseAccountBalance(accountType, accountId)
          .pipe(Effect.either);
        if (outcome._tag === "Left") {
          yield* sendRedirect(res, "/finance/repair", 303);
          return;
        }
        const notice = url.searchParams.get("notice") ?? undefined;
        yield* sendHtml(
          res,
          200,
          renderDiagnoseAccountPage({
            user,
            diagnosis: outcome.right,
            notice,
          }),
        );
      }),
  },
  {
    method: "GET",
    pattern: "/finance/repair/:accountType/:accountId/modal/insert",
    handler: ({ req, res, url, params }) =>
      Effect.gen(function* () {
        const accountType =
          params.accountType === "bank" || params.accountType === "credit_card"
            ? params.accountType
            : null;
        const accountId = parsePositiveInt(params.accountId);
        if (!accountType || !accountId) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Account not found",
          );
          return;
        }
        const service = yield* FinanceService;
        const [accounts, creditCards, categories] = yield* Effect.all([
          service.listAccounts(),
          service.listCreditCards(),
          service.listExpenseCategories(),
        ]);
        const afterTxnId = parsePositiveInt(
          url.searchParams.get("afterTxnId") ?? undefined,
        );
        const beforeTxnId = parsePositiveInt(
          url.searchParams.get("beforeTxnId") ?? undefined,
        );
        const gapRaw = Number.parseInt(
          url.searchParams.get("gapCents") ?? "0",
          10,
        );
        const defaultAmountDollars = Number.isFinite(gapRaw) && gapRaw !== 0
          ? (gapRaw / 100).toFixed(2)
          : "";
        const defaultDate =
          url.searchParams.get("defaultDate")?.slice(0, 10) ||
          new Date().toISOString().slice(0, 10);

        yield* streamSse(req, res, (sse) => {
          sse.patchElements(
            renderInsertCorrectiveModal({
              accountType,
              accountId,
              accounts,
              creditCards,
              categories,
              afterTransactionId: afterTxnId,
              beforeTransactionId: beforeTxnId,
              defaultDate,
              defaultAmountDollars,
            }),
          );
        });
      }),
  },
  {
    method: "POST",
    pattern: "/finance/repair/:accountType/:accountId/insert",
    handler: ({ req, res, params }) =>
      Effect.gen(function* () {
        const accountType =
          params.accountType === "bank" || params.accountType === "credit_card"
            ? params.accountType
            : null;
        const accountId = parsePositiveInt(params.accountId);
        if (!accountType || !accountId) {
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
        const kindRaw = asString(signals.repairKind);
        const kind: "adjustment" | "bank" | "credit_card" =
          kindRaw === "bank" || kindRaw === "credit_card"
            ? kindRaw
            : "adjustment";

        const targetAccountId =
          kind === "bank"
            ? (parsePositiveInt(asString(signals.repairBankAccountId)) ??
              accountId)
            : kind === "credit_card"
              ? (parsePositiveInt(asString(signals.repairCreditCardId)) ??
                accountId)
              : accountId;

        const afterTxnId = parsePositiveInt(asString(signals.repairAfterTxnId));
        const beforeTxnId = parsePositiveInt(
          asString(signals.repairBeforeTxnId),
        );
        const repairDate = asString(signals.repairDate);
        const repairAmount = asString(signals.repairAmount);
        const repairDescription = asString(signals.repairDescription);
        const repairCategory = asString(signals.repairCategory);

        const outcome = yield* service
          .insertCorrectiveTransaction({
            kind,
            accountType,
            accountId: targetAccountId,
            date: repairDate,
            amountDollars: repairAmount,
            description: repairDescription,
            expensePrimaryCategory: repairCategory || null,
            afterTransactionId: afterTxnId,
            beforeTransactionId: beforeTxnId,
          })
          .pipe(Effect.either);

        if (outcome._tag === "Left") {
          const [accounts, creditCards, categories] = yield* Effect.all([
            service.listAccounts(),
            service.listCreditCards(),
            service.listExpenseCategories(),
          ]);
          yield* streamSse(req, res, (sse) => {
            sse.patchElements(
              renderInsertCorrectiveModal({
                accountType,
                accountId,
                accounts,
                creditCards,
                categories,
                afterTransactionId: afterTxnId,
                beforeTransactionId: beforeTxnId,
                defaultDate: repairDate,
                defaultAmountDollars: repairAmount,
                defaultDescription: repairDescription,
                error: formatErrorMessage(outcome.left),
              }),
            );
          });
          return;
        }

        const refreshed = yield* service.diagnoseAccountBalance(
          accountType,
          accountId,
        );
        yield* streamSse(req, res, (sse) => {
          sse.patchElements(renderEmptyFinanceModal());
          sse.patchElements(
            renderDiagnoseWorkspace({
              diagnosis: refreshed,
              notice: "Corrective transaction inserted.",
            }),
          );
        });
      }),
  },
  {
    method: "POST",
    pattern: "/finance/repair/:accountType/:accountId/swap-order",
    handler: ({ req, res, url, params }) =>
      Effect.gen(function* () {
        const accountType =
          params.accountType === "bank" || params.accountType === "credit_card"
            ? params.accountType
            : null;
        const accountId = parsePositiveInt(params.accountId);
        const firstTxnId = parsePositiveInt(
          url.searchParams.get("firstTxnId") ?? undefined,
        );
        const secondTxnId = parsePositiveInt(
          url.searchParams.get("secondTxnId") ?? undefined,
        );
        if (!accountType || !accountId || !firstTxnId || !secondTxnId) {
          yield* sendText(
            res,
            400,
            "text/plain; charset=utf-8",
            "Invalid swap parameters",
          );
          return;
        }
        const service = yield* FinanceService;
        yield* service.swapTransactionSortOrder({
          accountType,
          accountId,
          firstTransactionId: firstTxnId,
          secondTransactionId: secondTxnId,
        });
        const refreshed = yield* service.diagnoseAccountBalance(
          accountType,
          accountId,
        );
        yield* streamSse(req, res, (sse) => {
          sse.patchElements(
            renderDiagnoseWorkspace({
              diagnosis: refreshed,
              notice: "Swapped same-date transaction order.",
            }),
          );
        });
      }),
  },

  // --- Financial Projections ---
  {
    method: "GET",
    pattern: "/finance/projections",
    handler: ({ res, url, user }) =>
      Effect.gen(function* () {
        if (!user) {
          yield* sendRedirect(res, "/login", 303);
          return;
        }
        const savedId = parsePositiveInt(
          url.searchParams.get("id") ?? undefined,
        );
        const service = yield* FinanceService;
        const ws = yield* service.getProjectionWorkspace({
          currentUserId: user.id,
          savedProjectionId: savedId,
        });
        const notice = url.searchParams.get("notice") ?? undefined;
        yield* sendHtml(
          res,
          200,
          renderProjectionsPage({
            user,
            result: ws.result,
            savedProjections: ws.savedProjections,
            notice,
          }),
        );
      }),
  },
  {
    method: "POST",
    pattern: "/finance/projections/calculate",
    handler: ({ req, res, url, user }) =>
      Effect.gen(function* () {
        if (!user) {
          yield* sendText(res, 401, "text/plain; charset=utf-8", "Unauthorized");
          return;
        }
        const form = yield* readFormUrlEncoded(req).pipe(
          Effect.catchAll(() => Effect.succeed(new URLSearchParams())),
        );
        const service = yield* FinanceService;
        let config = parseProjectionConfigFromForm(form);

        const setHorizonParam = url.searchParams.get("setHorizon");
        if (setHorizonParam) {
          config = {
            ...config,
            horizonYears: normalizeHorizonYears(
              Number.parseInt(setHorizonParam, 10),
            ),
          };
        }

        if (url.searchParams.get("refreshBaseline") === "1") {
          const { baseline, users } = yield* service.getProjectionBaseline(
            config.lookbackMonths,
          );
          const refreshedSources = buildDefaultIncomeSources({
            users,
            currentUserId: user.id,
            derivedQuarterlyIncomeCents: baseline.derivedQuarterlyIncomeCents,
          }).map((def) => {
            const existing = config.incomeSources.find((s) => s.id === def.id);
            return existing
              ? {
                  ...def,
                  selected: existing.selected,
                  annualIncreasePercent: existing.annualIncreasePercent,
                  quarterlyIncomeCents:
                    existing.selected && def.userId === user.id
                      ? baseline.derivedQuarterlyIncomeCents
                      : existing.quarterlyIncomeCents,
                }
              : def;
          });
          config = {
            ...config,
            quarterlyExpenseCents: baseline.derivedQuarterlyExpenseCents,
            incomeSources: refreshedSources,
          };
        }

        if (url.searchParams.get("addOneOff") === "1") {
          const quarters = generateQuarterKeys(config.horizonYears);
          const newOneOff: ProjectionOneOff = {
            id: `oo-${Date.now()}-${config.oneOffs.length}`,
            label: "",
            kind: "expense",
            quarterKey: quarters[0]?.quarterKey ?? "2027-Q1",
            amountCents: 0,
          };
          config = {
            ...config,
            oneOffs: [...config.oneOffs, newOneOff],
          };
        }

        const removeIdxRaw = url.searchParams.get("removeOneOff");
        if (removeIdxRaw !== null) {
          const removeIdx = Number.parseInt(removeIdxRaw, 10);
          if (Number.isInteger(removeIdx) && removeIdx >= 0) {
            config = {
              ...config,
              oneOffs: config.oneOffs.filter((_, i) => i !== removeIdx),
            };
          }
        }

        const [result, ws] = yield* Effect.all([
          service.computeProjection(config),
          service.getProjectionWorkspace({ currentUserId: user.id }),
        ]);

        yield* streamSse(req, res, (sse) => {
          sse.patchElements(
            renderProjectionsWorkspace({
              result,
              savedProjections: ws.savedProjections,
            }),
          );
        });
      }),
  },
  {
    method: "POST",
    pattern: "/finance/projections/modal/save",
    handler: ({ req, res, user }) =>
      Effect.gen(function* () {
        if (!user) {
          yield* sendText(res, 401, "text/plain; charset=utf-8", "Unauthorized");
          return;
        }
        const form = yield* readFormUrlEncoded(req).pipe(
          Effect.catchAll(() => Effect.succeed(new URLSearchParams())),
        );
        const config = parseProjectionConfigFromForm(form);
        yield* streamSse(req, res, (sse) => {
          sse.patchElements(renderSaveProjectionModal({ config }));
        });
      }),
  },
  {
    method: "POST",
    pattern: "/finance/projections/save",
    handler: ({ req, res, user }) =>
      Effect.gen(function* () {
        if (!user) {
          yield* sendText(res, 401, "text/plain; charset=utf-8", "Unauthorized");
          return;
        }
        const form = yield* readFormUrlEncoded(req).pipe(
          Effect.catchAll(() => Effect.succeed(new URLSearchParams())),
        );
        const rawConfigJson = form.get("configJson") ?? "{}";
        let config: ProjectionConfig;
        try {
          config = JSON.parse(rawConfigJson) as ProjectionConfig;
        } catch {
          config = parseProjectionConfigFromForm(form);
        }
        const saveMode =
          form.get("saveMode") === "update" ? "update" : "create";
        const existingId = parsePositiveInt(
          form.get("existingId") ?? undefined,
        );
        const name = (form.get("name") ?? "").trim();

        const service = yield* FinanceService;
        const outcome = yield* service
          .saveProjection({
            mode: saveMode,
            existingId,
            userId: user.id,
            name,
            horizonYears: config.horizonYears,
            lookbackMonths: config.lookbackMonths,
            inflationPercent: config.inflationPercent,
            quarterlyExpenseCents: config.quarterlyExpenseCents,
            incomeSources: config.incomeSources,
            oneOffs: config.oneOffs,
          })
          .pipe(Effect.either);

        if (outcome._tag === "Left") {
          yield* streamSse(req, res, (sse) => {
            sse.patchElements(
              renderSaveProjectionModal({
                config,
                error: formatErrorMessage(outcome.left),
              }),
            );
          });
          return;
        }

        const saved = outcome.right;
        const ws = yield* service.getProjectionWorkspace({
          currentUserId: user.id,
          savedProjectionId: saved.id,
        });
        yield* streamSse(req, res, (sse) => {
          sse.patchElements(renderEmptyFinanceModal());
          sse.patchElements(
            renderProjectionsWorkspace({
              result: ws.result,
              savedProjections: ws.savedProjections,
              notice:
                saveMode === "update"
                  ? `Updated projection "${saved.name}".`
                  : `Saved new projection "${saved.name}".`,
            }),
          );
        });
      }),
  },
  {
    method: "POST",
    pattern: "/finance/projections/:id/delete",
    handler: ({ req, res, params, user }) =>
      Effect.gen(function* () {
        if (!user) {
          yield* sendText(res, 401, "text/plain; charset=utf-8", "Unauthorized");
          return;
        }
        const id = parsePositiveInt(params.id);
        if (!id) {
          yield* sendText(
            res,
            404,
            "text/plain; charset=utf-8",
            "Projection not found",
          );
          return;
        }
        const service = yield* FinanceService;
        yield* service.deleteSavedProjection(id);
        const ws = yield* service.getProjectionWorkspace({
          currentUserId: user.id,
        });
        yield* streamSse(req, res, (sse) => {
          sse.patchElements(
            renderProjectionsWorkspace({
              result: ws.result,
              savedProjections: ws.savedProjections,
              notice: "Saved projection deleted.",
            }),
          );
        });
      }),
  },
];
