import type { AuthenticatedPrincipal } from "../../http/router.js";
import {
  escapeHtml,
  formatCurrencyCents,
  formatDisplayDateTime,
  formatSignedCurrencyCents,
} from "../../views/html.js";
import { renderLayout } from "../../views/layout.js";
import type {
  RelayResolutionStatus,
  RelayStagedAccountView,
  RelayStagingReviewData,
} from "./relay.js";
import { renderFinanceAlert } from "./views.js";

export const renderRelayImportModal = (): string => `<div id="finance-modal-container">
  <div class="hw-modal-backdrop" data-on:click="@get('/finance/modal/close')"></div>
  <div class="modal d-block hw-modal-dialog-wrap" tabindex="-1" role="dialog" aria-modal="true">
    <div class="modal-dialog modal-dialog-centered">
      <div class="modal-content shadow">
        <div class="modal-header">
          <h5 class="modal-title">Import SoFi Relay CSV (Multi-Account)</h5>
          <button type="button" class="btn-close" aria-label="Close" data-on:click="@get('/finance/modal/close')"></button>
        </div>
        <form method="POST" action="/finance/imports/relay" enctype="multipart/form-data">
          <div class="modal-body">
            <div class="mb-3">
              <label class="form-label" for="relay-csv-file">SoFi Relay CSV File <span class="text-danger">*</span></label>
              <input
                id="relay-csv-file"
                name="file"
                type="file"
                accept=".csv,text/csv"
                class="form-control"
                required
              />
              <div class="form-text">
                Expected header: <code>Authorized Date,Posted Date,Status,Account Name,Description,Primary Category,Detailed Category,Amount</code>
              </div>
            </div>
            <div class="form-check mb-0">
              <input
                id="relay-include-pending"
                name="includePending"
                type="checkbox"
                value="true"
                class="form-check-input"
              />
              <label class="form-check-label small" for="relay-include-pending">
                Include Pending transactions
              </label>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline-secondary" data-on:click="@get('/finance/modal/close')">Cancel</button>
            <button type="submit" class="btn btn-primary">Upload &amp; Map Accounts</button>
          </div>
        </form>
      </div>
    </div>
  </div>
</div>`;

const renderResolutionBadge = (
  status: RelayResolutionStatus,
  candidateCount: number,
): string => {
  switch (status) {
    case "mapped":
      return `<span class="badge text-bg-success">Mapped</span>`;
    case "auto_mapped":
      return `<span class="badge text-bg-success-subtle text-success-emphasis border border-success-subtle">Auto-Mapped (last 4)</span>`;
    case "ambiguous":
      return `<span class="badge text-bg-warning text-dark">&#9888; Ambiguous (${candidateCount} matches)</span>`;
    case "unmapped":
      return `<span class="badge text-bg-danger">&#9888; Unmapped</span>`;
    case "skipped":
      return `<span class="badge text-bg-secondary">Skipped</span>`;
  }
};

const buildTargetSelectOptions = (
  acct: RelayStagedAccountView,
  review: RelayStagingReviewData,
): string => {
  const currentValue =
    acct.resolutionStatus === "skipped"
      ? "skip"
      : acct.targetType && acct.targetId !== null
        ? `${acct.targetType}:${acct.targetId}`
        : "";

  const candidateKeys = new Set(
    acct.matchingCandidates.map((c) => `${c.targetType}:${c.targetId}`),
  );
  const otherTargets = review.availableTargets.filter(
    (t) => !candidateKeys.has(`${t.targetType}:${t.targetId}`),
  );

  return [
    `<option value=""${currentValue === "" ? " selected" : ""} disabled>— Choose Homerward account —</option>`,
    ...(acct.matchingCandidates.length > 0
      ? [
          `<optgroup label="Matching Last 4 (${escapeHtml(acct.extractedLastFour ?? "")})">`,
          ...acct.matchingCandidates.map((t) => {
            const val = `${t.targetType}:${t.targetId}`;
            return `<option value="${escapeHtml(val)}"${currentValue === val ? " selected" : ""}>${escapeHtml(t.label)}</option>`;
          }),
          `</optgroup>`,
        ]
      : []),
    ...(otherTargets.length > 0
      ? [
          `<optgroup label="${acct.matchingCandidates.length > 0 ? "Other Accounts & Cards" : "Accounts & Credit Cards"}">`,
          ...otherTargets.map((t) => {
            const val = `${t.targetType}:${t.targetId}`;
            return `<option value="${escapeHtml(val)}"${currentValue === val ? " selected" : ""}>${escapeHtml(t.label)}</option>`;
          }),
          `</optgroup>`,
        ]
      : []),
    `<option value="skip"${currentValue === "skip" ? " selected" : ""}>Skip this account (do not import)</option>`,
  ].join("");
};

export const renderRelayAccountStepModal = (params: {
  readonly review: RelayStagingReviewData;
  readonly stepIndex: number;
}): string => {
  const { review, stepIndex } = params;
  const acct = review.accounts[stepIndex];
  if (!acct) return "";

  const stageBase = `/finance/imports/relay/stage/${encodeURIComponent(review.stagingId)}`;
  const totalSteps = review.accounts.length;
  const isLast = stepIndex >= totalSteps - 1;
  const reportedValueStr =
    acct.reportedBalanceCents !== null
      ? (acct.reportedBalanceCents / 100).toFixed(2)
      : "";

  return `<div id="relay-step-modal" data-step-index="${stepIndex}">
    <div class="hw-modal-backdrop"></div>
    <div class="modal d-block hw-modal-dialog-wrap" tabindex="-1" role="dialog" aria-modal="true">
      <div class="modal-dialog modal-dialog-centered modal-lg">
        <div class="modal-content shadow">
          <div class="modal-header">
            <div class="d-flex flex-wrap align-items-center gap-2">
              <span class="badge text-bg-primary">Account ${stepIndex + 1} of ${totalSteps}</span>
              ${
                acct.institutionName
                  ? `<span class="badge text-bg-light border text-dark">${escapeHtml(acct.institutionName)}</span>`
                  : `<span class="badge text-bg-warning text-dark">Unassigned Institution</span>`
              }
              <h5 class="modal-title mb-0">${escapeHtml(acct.csvAccountName)}</h5>
            </div>
            <a class="btn-close" aria-label="Close to summary" href="${stageBase}?summary=1"></a>
          </div>

          <form method="POST" action="${stageBase}/step">
            <input type="hidden" name="stepIndex" value="${stepIndex}" />
            <input type="hidden" name="csvAccountName" value="${escapeHtml(acct.csvAccountName)}" />
            <div class="modal-body">
              <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3 p-3 bg-light border rounded">
                <div>
                  <div class="small text-muted">CSV Account Summary</div>
                  <div class="fw-semibold">
                    ${acct.rowCount} transaction(s)
                    ${
                      acct.latestCsvDate
                        ? ` &middot; Latest date: <strong>${escapeHtml(formatDisplayDateTime(acct.latestCsvDate))}</strong>`
                        : ""
                    }
                  </div>
                  ${
                    acct.extractedLastFour
                      ? `<div class="small text-muted font-monospace">Detected last 4: &bull;&bull;&bull;&bull; ${escapeHtml(acct.extractedLastFour)}</div>`
                      : ""
                  }
                </div>
                <div>
                  ${
                    acct.institutionLoginUrl
                      ? `<a
                          href="${escapeHtml(acct.institutionLoginUrl)}"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="btn btn-outline-primary btn-sm"
                        >Open ${escapeHtml(acct.institutionName || "Bank")} Login &#8599;</a>`
                      : `<a
                          href="/admin"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="btn btn-outline-secondary btn-sm"
                        >Set Login URL in Admin &#8599;</a>`
                  }
                </div>
              </div>

              <div class="mb-3">
                <label class="form-label fw-semibold" for="step-target-select">
                  Homerward Account / Credit Card <span class="text-danger">*</span>
                </label>
                <select id="step-target-select" name="target" class="form-select" required>
                  ${buildTargetSelectOptions(acct, review)}
                </select>
                <div class="form-text">
                  Status: ${renderResolutionBadge(acct.resolutionStatus, acct.matchingCandidates.length)}
                  ${
                    acct.resolutionStatus === "auto_mapped"
                      ? " &middot; Matched automatically by last 4 digits."
                      : acct.resolutionStatus === "ambiguous"
                        ? " &middot; Multiple accounts share these last 4 digits."
                        : ""
                  }
                </div>
              </div>

              <div class="mb-2">
                <label class="form-label fw-semibold" for="step-reported-balance">
                  Balance as of ${acct.latestCsvDate ? escapeHtml(formatDisplayDateTime(acct.latestCsvDate)) : "latest CSV transaction"} ($)
                </label>
                <input
                  id="step-reported-balance"
                  name="reportedBalance"
                  class="form-control"
                  value="${escapeHtml(reportedValueStr)}"
                  placeholder="e.g. 5581.29 (leave blank if skipping account)"
                  autofocus
                />
                <div class="form-text">
                  ${
                    acct.hasPriorValue
                      ? `Existing balance: ${escapeHtml(formatCurrencyCents(acct.existingBalanceCents))} &middot; New CSV delta: ${escapeHtml(formatSignedCurrencyCents(acct.newRowsSumCents))} &middot; Projected: <strong>${escapeHtml(formatCurrencyCents(acct.projectedBalanceCents))}</strong>`
                      : `No prior transactions in Homerward &middot; New CSV delta: ${escapeHtml(formatSignedCurrencyCents(acct.newRowsSumCents))} (de facto starting balance will be derived backward).`
                  }
                </div>
              </div>

              ${
                acct.balanceStatus === "mismatch"
                  ? `<div class="alert alert-danger py-2 small mt-3 mb-0" role="alert">
                      <strong>Balance mismatch:</strong> Projected ${escapeHtml(formatCurrencyCents(acct.projectedBalanceCents))} differs from entered ${escapeHtml(formatCurrencyCents(acct.reportedBalanceCents ?? 0))} by <strong>${escapeHtml(formatSignedCurrencyCents(acct.balanceDiscrepancyCents ?? 0))}</strong>.
                    </div>`
                  : acct.balanceStatus === "verified"
                    ? `<div class="alert alert-success py-2 small mt-3 mb-0" role="alert">
                        &#10003; Balance verified!
                      </div>`
                    : acct.balanceStatus === "derived_opening"
                      ? `<div class="alert alert-info py-2 small mt-3 mb-0" role="alert">
                          De facto starting balance before first transaction: <strong>${escapeHtml(formatCurrencyCents(acct.computedOpeningBalanceCents ?? 0))}</strong>.
                        </div>`
                      : ""
              }
            </div>

            <div class="modal-footer d-flex justify-content-between">
              <div class="d-flex gap-2">
                ${
                  stepIndex > 0
                    ? `<a class="btn btn-outline-secondary" href="${stageBase}?step=${stepIndex - 1}">&larr; Prev</a>`
                    : ""
                }
                <a class="btn btn-outline-secondary" href="${stageBase}?summary=1">View Summary</a>
              </div>
              <button type="submit" class="btn btn-primary">
                ${isLast ? "Save &amp; Review Summary &rarr;" : "Save &amp; Next &rarr;"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  </div>`;
};

const renderAccountMappingRow = (
  acct: RelayStagedAccountView,
  review: RelayStagingReviewData,
  index: number,
): string => {
  const stageBase = `/finance/imports/relay/stage/${encodeURIComponent(review.stagingId)}`;
  const needsAttention =
    acct.resolutionStatus === "ambiguous" ||
    acct.resolutionStatus === "unmapped";
  const optionsHtml = buildTargetSelectOptions(acct, review);

  const isMapped =
    acct.targetId !== null &&
    acct.resolutionStatus !== "skipped" &&
    acct.resolutionStatus !== "ambiguous" &&
    acct.resolutionStatus !== "unmapped";

  const reportedValueStr =
    acct.reportedBalanceCents !== null
      ? (acct.reportedBalanceCents / 100).toFixed(2)
      : "";

  const balanceCell = !isMapped
    ? `<span class="text-muted small">—</span>`
    : `<div>
        <form method="POST" action="${stageBase}/balance" class="d-flex gap-1 align-items-center m-0">
          <input type="hidden" name="csvAccountName" value="${escapeHtml(acct.csvAccountName)}" />
          <input
            name="reportedBalance"
            class="form-control form-control-sm"
            style="min-width: 110px; max-width: 135px;"
            value="${escapeHtml(reportedValueStr)}"
            placeholder="0.00"
            aria-label="Balance as of ${escapeHtml(acct.latestCsvDate ?? "")}"
          />
          <button type="submit" class="btn btn-outline-primary btn-sm flex-shrink-0">Save</button>
        </form>
        <div class="small mt-1">
          ${
            acct.latestCsvDate
              ? `<span class="text-muted">as of ${escapeHtml(formatDisplayDateTime(acct.latestCsvDate))}</span> &middot; `
              : ""
          }
          ${
            acct.balanceStatus === "verified"
              ? `<span class="badge text-bg-success">&#10003; Balance Verified</span>`
              : acct.balanceStatus === "derived_opening"
                ? `<span class="badge text-bg-info-subtle text-info-emphasis border border-info-subtle">De facto start: ${escapeHtml(formatCurrencyCents(acct.computedOpeningBalanceCents ?? 0))}</span>`
                : acct.balanceStatus === "mismatch"
                  ? `<span class="badge text-bg-danger">&#9888; Mismatch (${escapeHtml(formatSignedCurrencyCents(acct.balanceDiscrepancyCents ?? 0))})</span>
                     <div class="text-danger mt-1">Projected: ${escapeHtml(formatCurrencyCents(acct.projectedBalanceCents))}</div>`
                  : `<span class="badge text-bg-warning text-dark">Enter balance</span>`
          }
        </div>
      </div>`;

  return `<tr${needsAttention || acct.balanceStatus === "mismatch" ? ' class="table-warning"' : ""}>
    <td>
      <div class="fw-semibold">${escapeHtml(acct.csvAccountName)}</div>
      ${
        acct.extractedLastFour
          ? `<div class="text-muted small font-monospace">Detected last 4: ${escapeHtml(acct.extractedLastFour)}</div>`
          : `<div class="text-muted small">No last 4 digits detected</div>`
      }
    </td>
    <td>${renderResolutionBadge(acct.resolutionStatus, acct.matchingCandidates.length)}</td>
    <td>
      <form method="POST" action="${stageBase}/mapping" class="d-flex gap-2 align-items-center m-0">
        <input type="hidden" name="csvAccountName" value="${escapeHtml(acct.csvAccountName)}" />
        <select name="target" class="form-select form-select-sm" style="min-width: 220px;" required>
          ${optionsHtml}
        </select>
        <button type="submit" class="btn btn-outline-primary btn-sm flex-shrink-0">Save</button>
      </form>
    </td>
    <td>${balanceCell}</td>
    <td class="text-end text-nowrap small">
      <strong>${acct.rowCount}</strong> total
      ${
        acct.targetId !== null
          ? `<div class="text-muted">${acct.newRowCount} new${acct.suspectedDuplicateCount > 0 ? `, ${acct.suspectedDuplicateCount} dup` : ""}</div>`
          : ""
      }
      <div class="mt-1">
        <a class="btn btn-link btn-sm p-0 text-decoration-none" href="${stageBase}?step=${index}">Step &rarr;</a>
      </div>
    </td>
  </tr>`;
};

export const renderRelayStagingReviewPage = (params: {
  readonly review: RelayStagingReviewData;
  readonly user: AuthenticatedPrincipal | null;
  readonly activeStepIndex?: number | null;
  readonly alert?: {
    readonly kind: "success" | "danger" | "warning";
    readonly message: string;
  };
}): string => {
  const { review, user, activeStepIndex } = params;
  const stageBase = `/finance/imports/relay/stage/${encodeURIComponent(review.stagingId)}`;

  const totalNewRows = review.accounts.reduce(
    (sum, a) => (a.targetId !== null ? sum + a.newRowCount : sum),
    0,
  );
  const totalDupRows = review.accounts.reduce(
    (sum, a) => (a.targetId !== null ? sum + a.suspectedDuplicateCount : sum),
    0,
  );
  const totalMappedRows = review.accounts.reduce(
    (sum, a) => (a.targetId !== null ? sum + a.rowCount : sum),
    0,
  );

  return renderLayout({
    title: "Review SoFi Relay Import",
    activeNav: "dashboard",
    user,
    body: `<div>
      <div class="mb-3">
        <a class="text-decoration-none" href="/finance">&larr; Back to Dashboard</a>
      </div>
      <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div>
          <h1 class="h3 mb-1">Review SoFi Relay Import</h1>
          <p class="text-muted mb-0">
            <strong>${escapeHtml(review.filename || "SoFi-Relay.csv")}</strong> &middot;
            ${review.totalRows} row(s) across ${review.accounts.length} CSV account(s)${
              review.skippedPendingCount > 0
                ? ` (${review.skippedPendingCount} pending skipped)`
                : ""
            }
          </p>
        </div>
      </div>

      ${
        params.alert
          ? renderFinanceAlert(params.alert.kind, params.alert.message)
          : renderFinanceAlert("none")
      }

      ${
        review.unresolvedAccountCount > 0
          ? `<div class="alert alert-warning" role="alert">
              <strong>Action required:</strong> ${review.unresolvedAccountCount} CSV account(s) could not be uniquely matched by last 4 digits. Choose a Homerward account/card (saved for future imports) or select <strong>Skip this account</strong>.
            </div>`
          : review.balanceMismatchCount > 0
            ? `<div class="alert alert-danger" role="alert">
                <strong>Balance mismatch:</strong> ${review.balanceMismatchCount} account(s) do not sum to the entered balance as of the latest CSV transaction. Verify the balance or use <strong>Force Import As-Is</strong> below.
              </div>`
            : review.missingBalanceCount > 0
              ? `<div class="alert alert-warning" role="alert">
                  <strong>Enter account balances:</strong> Please enter the balance as of the most recent CSV transaction for ${review.missingBalanceCount} mapped account(s) so balances can be validated (or starting balances derived for new accounts).
                </div>`
              : `<div class="alert alert-success" role="alert">
                  All CSV accounts are mapped and balances are verified!
                </div>`
      }

      <div class="card shadow-sm mb-4">
        <div class="card-header bg-white fw-semibold d-flex flex-wrap justify-content-between align-items-center gap-2">
          <span>Account Mappings &amp; Balance Validation (Ordered by Institution)</span>
          ${
            review.accounts.length > 0
              ? `<a class="btn btn-outline-primary btn-sm" href="${stageBase}?step=0">Step Through Accounts (${review.accounts.length})</a>`
              : ""
          }
        </div>
        <div class="table-responsive">
          <table class="table align-middle mb-0">
            <thead class="table-light">
              <tr>
                <th>CSV Account Name</th>
                <th>Status</th>
                <th>Homerward Account / Credit Card</th>
                <th>Balance as of Latest CSV Txn ($)</th>
                <th class="text-end">Rows</th>
              </tr>
            </thead>
            <tbody>
              ${review.accounts
                .map((acct, idx) => renderAccountMappingRow(acct, review, idx))
                .join("")}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card shadow-sm">
        <div class="card-body d-flex flex-wrap justify-content-between align-items-center gap-3">
          <div class="small text-muted">
            Ready to import across mapped accounts:
            <strong>${totalNewRows}</strong> new row(s)
            (${totalMappedRows} total mapped${totalDupRows > 0 ? `, ${totalDupRows} suspected duplicate(s)` : ""}).
          </div>
          <div class="d-flex flex-wrap align-items-center gap-3">
            <form method="POST" action="${stageBase}/cancel" class="m-0">
              <button type="submit" class="btn btn-outline-secondary">Cancel Import</button>
            </form>
            <form method="POST" action="${stageBase}/commit" class="d-flex flex-wrap align-items-center gap-3 m-0">
              <div class="form-check m-0">
                <input type="hidden" name="isCurrentPresent" value="1" />
                <input
                  id="relay-is-current"
                  name="isCurrent"
                  type="checkbox"
                  value="true"
                  class="form-check-input"
                  checked
                />
                <label class="form-check-label small" for="relay-is-current">
                  Mark referenced accounts current
                </label>
              </div>
              <div class="form-check m-0">
                <input
                  id="relay-skip-dups"
                  name="skipDuplicates"
                  type="checkbox"
                  value="true"
                  class="form-check-input"
                  checked
                />
                <label class="form-check-label small" for="relay-skip-dups">
                  Skip suspected duplicates (${totalDupRows})
                </label>
              </div>
              ${
                review.unresolvedAccountCount === 0 &&
                (review.missingBalanceCount > 0 ||
                  review.balanceMismatchCount > 0)
                  ? `<div class="form-check m-0">
                      <input
                        id="relay-force-upload"
                        name="forceUpload"
                        type="checkbox"
                        value="true"
                        class="form-check-input"
                        required
                      />
                      <label class="form-check-label small text-danger fw-semibold" for="relay-force-upload">
                        Force upload despite balance errors
                      </label>
                    </div>
                    <button type="submit" class="btn btn-warning">Force Import As-Is</button>`
                  : `<button
                      type="submit"
                      class="btn btn-primary"
                      ${review.unresolvedAccountCount > 0 ? "disabled" : ""}
                    >Confirm &amp; Import All</button>`
              }
            </form>
          </div>
        </div>
      </div>
      ${
        activeStepIndex !== undefined &&
        activeStepIndex !== null &&
        activeStepIndex >= 0 &&
        activeStepIndex < review.accounts.length
          ? renderRelayAccountStepModal({ review, stepIndex: activeStepIndex })
          : ""
      }
    </div>`,
  });
};
