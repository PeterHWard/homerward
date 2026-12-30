import type { AuthenticatedPrincipal } from "../../http/router.js";
import {
  escapeHtml,
  formatCurrencyCents,
  formatDisplayDateTime,
  formatSignedCurrencyCents,
} from "../../views/html.js";
import { renderLayout } from "../../views/layout.js";
import type {
  AccountDiagnosisResult,
  AccountRepairCard,
  AccountSummary,
  BalanceDiscrepancyPair,
  CreditCardSummary,
  RepairTimelineEntry,
} from "./domain.js";
import { renderEmptyFinanceModal, renderFinanceAlert } from "./views.js";

const renderEntryKindBadge = (entry: RepairTimelineEntry): string => {
  if (entry.isInitial) {
    return `<span class="badge text-bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">Initial</span>`;
  }
  switch (entry.kind) {
    case "adjustment":
      return `<span class="badge text-bg-warning-subtle text-warning-emphasis border border-warning-subtle">Adjustment</span>`;
    case "bank":
      return `<span class="badge text-bg-primary-subtle text-primary-emphasis border border-primary-subtle">Bank</span>`;
    case "credit_card":
      return `<span class="badge text-bg-info-subtle text-info-emphasis border border-info-subtle">Card</span>`;
  }
};

export const renderTransactionRepairOverviewPage = (params: {
  readonly user: AuthenticatedPrincipal;
  readonly cards: ReadonlyArray<AccountRepairCard>;
  readonly notice?: string;
}): string => {
  const accountsWithIssues = params.cards.filter((c) => c.issues.length > 0);
  const totalIssues = params.cards.reduce((sum, c) => sum + c.issues.length, 0);

  const cardsHtml =
    params.cards.length === 0
      ? `<div class="card shadow-sm border-0">
          <div class="card-body text-center py-5 text-muted">
            No bank accounts or credit cards found yet.
          </div>
        </div>`
      : `<div class="row g-3">
          ${params.cards
            .map((card) => {
              const hasIssues = card.issues.length > 0;
              const typeBadge =
                card.accountType === "bank"
                  ? `<span class="badge text-bg-primary-subtle text-primary-emphasis border border-primary-subtle">Bank</span>`
                  : `<span class="badge text-bg-info-subtle text-info-emphasis border border-info-subtle">Credit Card</span>`;
              const statusBadge = hasIssues
                ? `<span class="badge text-bg-warning text-dark">${card.issues.length} Issue${card.issues.length === 1 ? "" : "s"}</span>`
                : `<span class="badge text-bg-success-subtle text-success-emphasis border border-success-subtle">Reconciled</span>`;

              const issuesListHtml = hasIssues
                ? `<ul class="list-group list-group-flush border-top">
                    ${card.issues
                      .map(
                        (issue) => `<li class="list-group-item d-flex flex-wrap justify-content-between align-items-center gap-2 py-3">
                          <div>
                            <div class="fw-semibold text-warning-emphasis">${escapeHtml(issue.title)}</div>
                            <div class="small text-muted">${escapeHtml(issue.summary)}</div>
                          </div>
                          <a
                            class="btn btn-sm btn-outline-primary"
                            href="/finance/repair/${card.accountType}/${card.accountId}"
                          >Diagnose</a>
                        </li>`,
                      )
                      .join("")}
                  </ul>`
                : `<div class="card-footer bg-white border-top d-flex justify-content-between align-items-center py-2">
                    <span class="small text-muted">No balance discrepancies detected.</span>
                    <a
                      class="btn btn-sm btn-outline-secondary"
                      href="/finance/repair/${card.accountType}/${card.accountId}"
                    >Inspect</a>
                  </div>`;

              return `<div class="col-12 col-lg-6">
                <div class="card shadow-sm h-100 ${hasIssues ? "border-warning" : "border-0"}">
                  <div class="card-body">
                    <div class="d-flex justify-content-between align-items-start gap-2 mb-2">
                      <div>
                        <div class="d-flex align-items-center gap-2 mb-1">
                          ${typeBadge}
                          <span class="small text-muted">${escapeHtml(card.institutionName)} &middot; &bull;&bull;&bull;&bull; ${escapeHtml(card.lastFour)}</span>
                        </div>
                        <h2 class="h5 mb-0">${escapeHtml(card.name)}</h2>
                      </div>
                      ${statusBadge}
                    </div>
                    <div class="row g-2 mt-2 pt-2 border-top small">
                      <div class="col-4">
                        <div class="text-muted">Latest Balance</div>
                        <div class="fw-semibold">${escapeHtml(formatCurrencyCents(card.latestStoredBalanceCents))}</div>
                      </div>
                      <div class="col-4">
                        <div class="text-muted">Computed Total</div>
                        <div class="fw-semibold">${escapeHtml(formatCurrencyCents(card.computedBalanceCents))}</div>
                      </div>
                      <div class="col-4">
                        <div class="text-muted">Delta</div>
                        <div class="fw-semibold ${card.deltaCents === 0 ? "text-success" : "text-danger"}">${escapeHtml(formatSignedCurrencyCents(card.deltaCents))}</div>
                      </div>
                    </div>
                  </div>
                  ${issuesListHtml}
                </div>
              </div>`;
            })
            .join("")}
        </div>`;

  const body = `
    <div class="d-flex flex-wrap justify-content-between align-items-center gap-3 mb-3">
      <div>
        <h1 class="h3 mb-1">Transaction Repair</h1>
        <p class="text-muted mb-0">
          ${
            totalIssues > 0
              ? `${totalIssues} issue${totalIssues === 1 ? "" : "s"} detected across ${accountsWithIssues.length} of ${params.cards.length} account${params.cards.length === 1 ? "" : "s"}.`
              : `All ${params.cards.length} account${params.cards.length === 1 ? "" : "s"} reconciled.`
          }
        </p>
      </div>
    </div>

    ${params.notice ? renderFinanceAlert("success", params.notice) : ""}
    ${cardsHtml}
  `;

  return renderLayout({
    title: "Transaction Repair",
    activeNav: "repair",
    user: params.user,
    body,
  });
};

export const renderDiagnoseWorkspace = (params: {
  readonly diagnosis: AccountDiagnosisResult;
  readonly notice?: string;
}): string => {
  const { card, discrepancyPairs } = params.diagnosis;
  const basePath = `/finance/repair/${card.accountType}/${card.accountId}`;

  const renderPairRow = (pair: BalanceDiscrepancyPair): string => {
    const gapDollars = (pair.gapCents / 100).toFixed(2);
    const defaultDate = pair.prev.isInitial ? pair.next.date : pair.prev.date;
    const insertQuery = new URLSearchParams({
      afterTxnId: String(pair.prev.transactionId),
      beforeTxnId: String(pair.next.transactionId),
      gapCents: String(pair.gapCents),
      defaultDate,
    }).toString();

    return `<tr>
      <td>
        <div class="d-flex align-items-center gap-2 mb-1">
          ${renderEntryKindBadge(pair.prev)}
          <span class="small text-muted">${escapeHtml(formatDisplayDateTime(pair.prev.date))}</span>
        </div>
        <div class="fw-medium">${escapeHtml(pair.prev.description || "—")}</div>
        <div class="small text-muted">
          Amt: ${escapeHtml(formatSignedCurrencyCents(pair.prev.amountCents))} &middot;
          Bal: <strong>${escapeHtml(formatCurrencyCents(pair.prev.balanceCents ?? 0))}</strong>
        </div>
      </td>
      <td>
        <div class="d-flex align-items-center gap-2 mb-1">
          ${renderEntryKindBadge(pair.next)}
          <span class="small text-muted">${escapeHtml(formatDisplayDateTime(pair.next.date))}</span>
        </div>
        <div class="fw-medium">${escapeHtml(pair.next.description || "—")}</div>
        <div class="small text-muted">
          Amt: ${escapeHtml(formatSignedCurrencyCents(pair.next.amountCents))} &middot;
          Expected: ${escapeHtml(formatCurrencyCents(pair.expectedNextBalanceCents))} &middot;
          Actual: <strong>${escapeHtml(formatCurrencyCents(pair.actualNextBalanceCents))}</strong>
        </div>
      </td>
      <td class="text-end text-nowrap">
        <div class="fw-bold ${pair.gapCents >= 0 ? "text-success" : "text-danger"}">${escapeHtml(formatSignedCurrencyCents(pair.gapCents))}</div>
        <div class="small text-muted" title="Difference between actual next balance and (previous balance + next amount)">Gap (${escapeHtml(gapDollars)})</div>
      </td>
      <td class="text-end text-nowrap">
        <div class="d-flex justify-content-end gap-1">
          ${
            pair.sameDate
              ? `<button
                  type="button"
                  class="btn btn-sm btn-outline-secondary"
                  title="Swap same-date sort order between these two transactions"
                  data-on:click="@post('${basePath}/swap-order?firstTxnId=${pair.prev.transactionId}&secondTxnId=${pair.next.transactionId}')"
                >Swap Order</button>`
              : ""
          }
          <button
            type="button"
            class="btn btn-sm btn-primary"
            title="Insert an adjustment, bank, or credit card transaction between these two records"
            data-on:click="@get('${basePath}/modal/insert?${insertQuery}')"
          >Insert Corrective</button>
        </div>
      </td>
    </tr>`;
  };

  return `<div id="repair-diagnose-workspace">
    ${params.notice ? renderFinanceAlert("success", params.notice) : ""}

    <div class="card shadow-sm border-0 mb-4">
      <div class="card-body">
        <div class="row g-3">
          <div class="col-6 col-md-3">
            <div class="small text-muted">Latest Stored Balance</div>
            <div class="fs-5 fw-bold">${escapeHtml(formatCurrencyCents(card.latestStoredBalanceCents))}</div>
          </div>
          <div class="col-6 col-md-3">
            <div class="small text-muted">Computed Total</div>
            <div class="fs-5 fw-bold">${escapeHtml(formatCurrencyCents(card.computedBalanceCents))}</div>
          </div>
          <div class="col-6 col-md-3">
            <div class="small text-muted">Net Delta</div>
            <div class="fs-5 fw-bold ${card.deltaCents === 0 ? "text-success" : "text-danger"}">${escapeHtml(formatSignedCurrencyCents(card.deltaCents))}</div>
          </div>
          <div class="col-6 col-md-3">
            <div class="small text-muted">Discontinuous Pairs</div>
            <div class="fs-5 fw-bold ${discrepancyPairs.length === 0 ? "text-success" : "text-warning-emphasis"}">${discrepancyPairs.length}</div>
          </div>
        </div>
      </div>
    </div>

    <div class="card shadow-sm border-0">
      <div class="card-header bg-white d-flex justify-content-between align-items-center py-3">
        <h2 class="h6 mb-0">Balance Discrepancy Pairs</h2>
      </div>
      ${
        discrepancyPairs.length === 0
          ? `<div class="card-body text-center py-5">
              <div class="fw-semibold text-success mb-1">All balances reconciled</div>
              <div class="small text-muted">Every adjacent transaction pair matches its expected running balance.</div>
            </div>`
          : `<div class="table-responsive">
              <table class="table align-middle mb-0">
                <thead class="table-light">
                  <tr>
                    <th>Previous Transaction</th>
                    <th>Next Transaction</th>
                    <th class="text-end">Gap</th>
                    <th class="text-end">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  ${discrepancyPairs.map(renderPairRow).join("")}
                </tbody>
              </table>
            </div>`
      }
    </div>
  </div>`;
};

export const renderDiagnoseAccountPage = (params: {
  readonly user: AuthenticatedPrincipal;
  readonly diagnosis: AccountDiagnosisResult;
  readonly notice?: string;
}): string => {
  const { card } = params.diagnosis;
  const accountLink =
    card.accountType === "bank"
      ? `/finance/accounts/${card.accountId}`
      : `/finance/credit-cards/${card.accountId}`;

  const body = `
    <div class="d-flex flex-wrap justify-content-between align-items-center gap-3 mb-3">
      <div>
        <div class="small text-muted mb-1">
          <a href="/finance/repair" class="text-decoration-none">&larr; Transaction Repair</a>
        </div>
        <h1 class="h3 mb-0">${escapeHtml(card.name)}</h1>
        <div class="small text-muted">${escapeHtml(card.institutionName)} &middot; &bull;&bull;&bull;&bull; ${escapeHtml(card.lastFour)}</div>
      </div>
      <a class="btn btn-outline-secondary btn-sm" href="${accountLink}">Open Account</a>
    </div>

    ${renderDiagnoseWorkspace({ diagnosis: params.diagnosis, notice: params.notice })}
    ${renderEmptyFinanceModal()}
  `;

  return renderLayout({
    title: `Diagnose — ${card.name}`,
    activeNav: "repair",
    user: params.user,
    body,
  });
};

export const renderInsertCorrectiveModal = (params: {
  readonly accountType: "bank" | "credit_card";
  readonly accountId: number;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly creditCards: ReadonlyArray<CreditCardSummary>;
  readonly categories: ReadonlyArray<string>;
  readonly afterTransactionId: number | null;
  readonly beforeTransactionId: number | null;
  readonly defaultDate: string;
  readonly defaultAmountDollars: string;
  readonly defaultDescription?: string;
  readonly error?: string;
}): string => {
  const postUrl = `/finance/repair/${params.accountType}/${params.accountId}/insert`;
  const defaultKind = "adjustment";
  const defaultBankId =
    params.accountType === "bank"
      ? params.accountId
      : (params.accounts[0]?.id ?? 0);
  const defaultCardId =
    params.accountType === "credit_card"
      ? params.accountId
      : (params.creditCards[0]?.id ?? 0);

  const initialSignals = JSON.stringify({
    repairKind: defaultKind,
    repairBankAccountId: String(defaultBankId),
    repairCreditCardId: String(defaultCardId),
    repairDate: params.defaultDate,
    repairAmount: params.defaultAmountDollars,
    repairDescription: params.defaultDescription ?? "Balance true-up",
    repairCategory: "",
    repairAfterTxnId:
      params.afterTransactionId !== null ? String(params.afterTransactionId) : "",
    repairBeforeTxnId:
      params.beforeTransactionId !== null ? String(params.beforeTransactionId) : "",
  });

  const bankOptions = params.accounts
    .map(
      (a) =>
        `<option value="${a.id}"${a.id === defaultBankId ? " selected" : ""}>${escapeHtml(a.institutionName)} — ${escapeHtml(a.name)} (•••• ${escapeHtml(a.lastFour)})</option>`,
    )
    .join("");
  const cardOptions = params.creditCards
    .map(
      (c) =>
        `<option value="${c.id}"${c.id === defaultCardId ? " selected" : ""}>${escapeHtml(c.issuer)} — ${escapeHtml(c.name)} (•••• ${escapeHtml(c.lastFourDigits)})</option>`,
    )
    .join("");

  const categoryDatalist = `<datalist id="repair-categories-list">
    ${params.categories.map((cat) => `<option value="${escapeHtml(cat)}"></option>`).join("")}
  </datalist>`;

  return `<div id="finance-modal" data-signals='${escapeHtml(initialSignals)}'>
    <div
      class="modal fade show d-block"
      tabindex="-1"
      role="dialog"
      aria-modal="true"
      style="background-color: rgba(0, 0, 0, 0.5);"
      data-on:click="if (evt.target === el) { @get('/finance/modal/close') }"
    >
      <div class="modal-dialog modal-dialog-centered">
        <div class="modal-content shadow">
          <div class="modal-header">
            <h5 class="modal-title">Insert Corrective Transaction</h5>
            <button type="button" class="btn-close" aria-label="Close" data-on:click="@get('/finance/modal/close')"></button>
          </div>
          <form data-on:submit__prevent="@post('${postUrl}')">
            <div class="modal-body">
              ${
                params.error
                  ? `<div class="alert alert-danger py-2 small" role="alert">${escapeHtml(params.error)}</div>`
                  : ""
              }
              ${categoryDatalist}

              <div class="mb-3">
                <label class="form-label small fw-semibold" for="repair-kind">Transaction Type</label>
                <select id="repair-kind" class="form-select" data-bind:repair-kind>
                  <option value="adjustment">Adjustment Transaction</option>
                  ${params.accounts.length > 0 ? `<option value="bank">Bank Transaction</option>` : ""}
                  ${params.creditCards.length > 0 ? `<option value="credit_card">Credit Card Transaction</option>` : ""}
                </select>
              </div>

              <div class="mb-3" data-show="$repairKind === 'bank'">
                <label class="form-label small fw-semibold" for="repair-bank-id">Bank Account</label>
                <select id="repair-bank-id" class="form-select" data-bind:repair-bank-account-id>
                  ${bankOptions}
                </select>
              </div>

              <div class="mb-3" data-show="$repairKind === 'credit_card'">
                <label class="form-label small fw-semibold" for="repair-card-id">Credit Card</label>
                <select id="repair-card-id" class="form-select" data-bind:repair-credit-card-id>
                  ${cardOptions}
                </select>
              </div>

              <div class="row g-3 mb-3">
                <div class="col-md-6">
                  <label class="form-label small fw-semibold" for="repair-date">Date</label>
                  <input id="repair-date" type="date" class="form-control" data-bind:repair-date required />
                </div>
                <div class="col-md-6">
                  <label class="form-label small fw-semibold" for="repair-amount" title="Signed amount matching the account's sign convention (e.g. -50.00 or 50.00)">Amount ($)</label>
                  <input id="repair-amount" type="text" class="form-control" data-bind:repair-amount placeholder="-50.00" required />
                </div>
              </div>

              <div class="mb-3">
                <label class="form-label small fw-semibold" for="repair-description">Description</label>
                <input id="repair-description" type="text" class="form-control" data-bind:repair-description required />
              </div>

              <div class="mb-2" data-show="$repairKind !== 'adjustment'">
                <label class="form-label small fw-semibold" for="repair-category">Expense Category (optional)</label>
                <input id="repair-category" type="text" class="form-control" list="repair-categories-list" data-bind:repair-category placeholder="Uncategorized" />
              </div>
            </div>
            <div class="modal-footer">
              <button type="button" class="btn btn-outline-secondary btn-sm" data-on:click="@get('/finance/modal/close')">Cancel</button>
              <button type="submit" class="btn btn-primary btn-sm">Insert Transaction</button>
            </div>
          </form>
        </div>
      </div>
    </div>
  </div>`;
};
