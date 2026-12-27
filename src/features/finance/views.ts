import type { AuthenticatedPrincipal } from "../../http/router.js";
import {
  escapeHtml,
  formatAgeDays,
  formatCurrencyCents,
  formatDisplayDateTime,
  formatSignedCurrencyCents,
  toDateTimeLocalValue,
} from "../../views/html.js";
import { renderLayout } from "../../views/layout.js";
import type {
  AccountSummary,
  AccountViewModel,
  BankCardGroup,
  DashboardSummary,
  StagedImportReviewData,
  TransactionImportRecord,
  TransactionWithRunningBalance,
} from "./domain.js";
import type { AccountDetailData } from "./service.js";
import {
  renderCategoryDatalist,
  renderIssuerCard,
} from "./credit-card-views.js";
import { renderExpensesVsBalanceCard } from "./expense-views.js";
import type { WeeklyExpensesVsBalanceSeries } from "./expenses.js";

export const renderFinanceAlert = (
  kind: "success" | "danger" | "warning" | "none",
  message?: string,
): string =>
  kind === "none" || !message
    ? `<div id="finance-alert"></div>`
    : `<div id="finance-alert" class="alert alert-${kind} d-flex justify-content-between align-items-center" role="alert">
        <span>${escapeHtml(message)}</span>
        <button type="button" class="btn-close" aria-label="Close" data-on:click="@get('/finance/alert/clear')"></button>
      </div>`;

export const renderEmptyFinanceModal = (): string =>
  `<div id="finance-modal-container"></div>`;

const renderAccountTypeBadge = (accountType: "checking" | "savings"): string =>
  accountType === "checking"
    ? `<span class="badge text-bg-primary-subtle text-primary-emphasis border border-primary-subtle">Checking</span>`
    : `<span class="badge text-bg-success-subtle text-success-emphasis border border-success-subtle">Savings</span>`;

const renderAccountRow = (account: AccountViewModel, now: Date): string => {
  const ageLabel = formatAgeDays(account.lastTransactionAt, now);
  const balanceClass =
    account.currentBalanceCents < 0 ? "text-danger" : "text-dark";

  const statusLine = account.lastTransactionAt
    ? `<span class="text-muted small">
         Balance as of ${escapeHtml(formatDisplayDateTime(account.lastTransactionAt))}${
           ageLabel ? ` (${escapeHtml(ageLabel)})` : ""
         }
       </span>`
    : `<span class="text-muted small">No transactions yet</span>`;

  const staleBadge = account.isStale
    ? `<span class="badge text-bg-warning text-dark ms-1" title="Last transaction is more than 7 days old">&#9888; Stale (${account.daysSinceLastTransaction}d)</span>`
    : "";

  return `<div class="account-row${account.isStale ? " is-stale" : ""}" data-account-id="${account.id}" data-stale="${account.isStale ? "true" : "false"}">
    <div class="d-flex justify-content-between align-items-start gap-2">
      <div class="min-w-0">
        <div class="d-flex flex-wrap align-items-center gap-2 mb-1">
          <a class="fw-semibold text-decoration-none link-dark" href="/finance/accounts/${account.id}">${escapeHtml(account.name)}</a>
          ${renderAccountTypeBadge(account.accountType)}
          <span class="text-muted small font-monospace">&bull;&bull;&bull;&bull; ${escapeHtml(account.lastFour)}</span>
          ${staleBadge}
        </div>
        <div>${statusLine}</div>
      </div>
      <div class="text-end flex-shrink-0">
        <div class="account-balance ${balanceClass}">${escapeHtml(formatCurrencyCents(account.currentBalanceCents))}</div>
        <div class="mt-1 d-flex justify-content-end gap-1">
          <button
            type="button"
            class="btn btn-outline-primary btn-sm py-0 px-2"
            data-on:click="@get('/finance/modal/transaction?accountId=${account.id}')"
          >+ Txn</button>
          <a
            class="btn btn-outline-secondary btn-sm py-0 px-2"
            href="/finance/accounts/${account.id}"
          >History</a>
        </div>
      </div>
    </div>
  </div>`;
};

const renderBankCard = (card: BankCardGroup, now: Date): string => {
  const hasStale = card.staleAccountCount > 0;
  const subtotalClass =
    card.totalBalanceCents < 0 ? "text-danger" : "text-dark";
  const latestLabel = card.latestBalanceAt
    ? `Updated ${formatDisplayDateTime(card.latestBalanceAt)}`
    : "No transactions yet";

  return `<div class="col-12 col-xl-6">
    <section class="card bank-card shadow-sm h-100${hasStale ? " has-stale" : ""}" data-bank-card="${escapeHtml(card.institutionName)}">
      <div class="card-header bg-white py-3 d-flex justify-content-between align-items-start gap-2">
        <div>
          <div class="d-flex flex-wrap align-items-center gap-2">
            <h2 class="h5 mb-0 fw-semibold">${escapeHtml(card.institutionName)}</h2>
            <span class="badge rounded-pill text-bg-light border text-secondary">${card.accounts.length} ${card.accounts.length === 1 ? "account" : "accounts"}</span>
            ${
              hasStale
                ? `<span class="badge text-bg-warning text-dark">&#9888; ${card.staleAccountCount} stale</span>`
                : ""
            }
          </div>
          <div class="text-muted small mt-1">${escapeHtml(latestLabel)}</div>
        </div>
        <div class="text-end flex-shrink-0">
          <div class="text-muted small">Bank Total</div>
          <div class="fs-5 fw-bold summary-value ${subtotalClass}">${escapeHtml(formatCurrencyCents(card.totalBalanceCents))}</div>
        </div>
      </div>
      <div class="card-body p-0">
        ${card.accounts.map((acc) => renderAccountRow(acc, now)).join("")}
      </div>
    </section>
  </div>`;
};

export const renderSummaryStrip = (summary: DashboardSummary): string => {
  const totalStale = summary.staleAccounts + summary.staleCreditCards;
  return `<div id="finance-summary-strip" class="row g-3 mb-4">
  <div class="col-6 col-lg-3">
    <div class="card shadow-sm h-100">
      <div class="card-body">
        <div class="text-muted small text-uppercase fw-semibold">Bank Balance</div>
        <div class="fs-4 summary-value mt-1${summary.totalBalanceCents < 0 ? " text-danger" : ""}">${escapeHtml(formatCurrencyCents(summary.totalBalanceCents))}</div>
        <div class="text-muted small">${summary.totalAccounts} ${summary.totalAccounts === 1 ? "account" : "accounts"} (${escapeHtml(formatCurrencyCents(summary.checkingBalanceCents))} chk / ${escapeHtml(formatCurrencyCents(summary.savingsBalanceCents))} sav)</div>
      </div>
    </div>
  </div>
  <div class="col-6 col-lg-3">
    <div class="card shadow-sm h-100">
      <div class="card-body">
        <div class="text-muted small text-uppercase fw-semibold">Credit Cards</div>
        <div class="fs-4 summary-value text-info-emphasis mt-1">${escapeHtml(formatCurrencyCents(summary.totalCreditCardBalanceCents))}</div>
        <div class="text-muted small">${summary.totalCreditCards} ${summary.totalCreditCards === 1 ? "card" : "cards"}</div>
      </div>
    </div>
  </div>
  <div class="col-6 col-lg-3">
    <div class="card shadow-sm h-100">
      <div class="card-body">
        <div class="text-muted small text-uppercase fw-semibold">Net Cash (Banks &minus; Cards)</div>
        <div class="fs-4 summary-value mt-1${summary.totalBalanceCents - summary.totalCreditCardBalanceCents < 0 ? " text-danger" : " text-success"}">${escapeHtml(formatCurrencyCents(summary.totalBalanceCents - summary.totalCreditCardBalanceCents))}</div>
      </div>
    </div>
  </div>
  <div class="col-6 col-lg-3">
    <div class="card shadow-sm h-100${totalStale > 0 ? " border-warning bg-warning-subtle" : ""}">
      <div class="card-body">
        <div class="text-muted small text-uppercase fw-semibold">Stale (&gt;7 Days)</div>
        <div class="fs-4 summary-value mt-1${totalStale > 0 ? " text-warning-emphasis" : " text-muted"}">${totalStale}</div>
        <div class="text-muted small">${totalStale > 0 ? "Needs balance/txn update" : "All active accounts fresh"}</div>
      </div>
    </div>
  </div>
</div>`;
};

export const renderBankCardsGrid = (
  summary: DashboardSummary,
  now: Date = new Date(),
): string => `<div id="finance-bank-cards">
  ${renderSummaryStrip(summary)}
  <h2 class="h5 fw-semibold mb-3">Bank Accounts</h2>
  ${
    summary.bankCards.length === 0
      ? `<div class="card shadow-sm mb-4">
          <div class="card-body text-center py-4">
            <p class="text-muted mb-3">No bank accounts match the current view.</p>
            <button
              type="button"
              class="btn btn-primary btn-sm"
              data-on:click="@get('/finance/modal/account')"
            >+ Add Bank Account</button>
          </div>
        </div>`
      : `<div class="row g-4 mb-4">
          ${summary.bankCards.map((card) => renderBankCard(card, now)).join("")}
        </div>`
  }
  <div class="d-flex justify-content-between align-items-center mb-3 mt-2">
    <h2 class="h5 fw-semibold mb-0">Credit Cards</h2>
  </div>
  ${
    summary.issuerCards.length === 0
      ? `<div class="card shadow-sm">
          <div class="card-body text-center py-4">
            <p class="text-muted mb-3">No credit cards match the current view.</p>
            <button
              type="button"
              class="btn btn-outline-primary btn-sm"
              data-on:click="@get('/finance/modal/credit-card')"
            >+ Add Credit Card</button>
          </div>
        </div>`
      : `<div class="row g-4">
          ${summary.issuerCards.map((group) => renderIssuerCard(group, now)).join("")}
        </div>`
  }
</div>`;

export const renderCreateAccountModal = (): string => `<div id="finance-modal-container">
  <div class="hw-modal-backdrop" data-on:click="@get('/finance/modal/close')"></div>
  <div class="modal d-block hw-modal-dialog-wrap" tabindex="-1" role="dialog" aria-modal="true">
    <div class="modal-dialog modal-dialog-centered">
      <div class="modal-content shadow">
        <div class="modal-header">
          <h5 class="modal-title">Add Bank Account</h5>
          <button type="button" class="btn-close" aria-label="Close" data-on:click="@get('/finance/modal/close')"></button>
        </div>
        <form data-on:submit__prevent="@post('/finance/accounts')">
          <div class="modal-body">
            <div class="mb-3">
              <label class="form-label" for="acct-name">Account Name <span class="text-danger">*</span></label>
              <input id="acct-name" class="form-control" data-bind:acct-name placeholder="e.g. Household Checking" required />
              <div class="form-text">Must be unique across all accounts.</div>
            </div>
            <div class="mb-3">
              <label class="form-label" for="acct-institution">Bank / Institution <span class="text-danger">*</span></label>
              <input id="acct-institution" class="form-control" data-bind:acct-institution placeholder="e.g. Chase, Ally Bank" required />
            </div>
            <div class="row">
              <div class="col-md-6 mb-3">
                <label class="form-label" for="acct-last-four">Last 4 Digits <span class="text-danger">*</span></label>
                <input id="acct-last-four" class="form-control font-monospace" maxlength="4" pattern="[0-9]{4}" data-bind:acct-last-four placeholder="1234" required />
                <div class="form-text">Unique per bank/institution.</div>
              </div>
              <div class="col-md-6 mb-3">
                <label class="form-label" for="acct-type">Account Type <span class="text-danger">*</span></label>
                <select id="acct-type" class="form-select" data-bind:acct-type>
                  <option value="checking">Checking</option>
                  <option value="savings">Savings</option>
                </select>
              </div>
            </div>
            <hr class="my-3" />
            <div class="row">
              <div class="col-md-6 mb-3">
                <label class="form-label" for="acct-opening-balance">Opening Balance ($)</label>
                <input id="acct-opening-balance" class="form-control" data-bind:acct-opening-balance placeholder="Optional, e.g. 2500.00" />
              </div>
              <div class="col-md-6 mb-3">
                <label class="form-label" for="acct-opening-at">As-Of Date/Time</label>
                <input id="acct-opening-at" type="datetime-local" class="form-control" data-bind:acct-opening-at />
              </div>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline-secondary" data-on:click="@get('/finance/modal/close')">Cancel</button>
            <button type="submit" class="btn btn-primary">Create Account</button>
          </div>
        </form>
      </div>
    </div>
  </div>
</div>`;

export const renderCreateTransactionModal = (params: {
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly categories?: ReadonlyArray<string>;
  readonly selectedAccountId?: number;
  readonly returnTo?: "dashboard" | "account";
}): string => {
  const targetUrl =
    params.returnTo === "account" && params.selectedAccountId
      ? `/finance/accounts/${params.selectedAccountId}/transactions`
      : "/finance/transactions";

  return `<div id="finance-modal-container">
    <div class="hw-modal-backdrop" data-on:click="@get('/finance/modal/close')"></div>
    <div class="modal d-block hw-modal-dialog-wrap" tabindex="-1" role="dialog" aria-modal="true">
      <div class="modal-dialog modal-dialog-centered">
        <div class="modal-content shadow">
          <div class="modal-header">
            <h5 class="modal-title">Record Transaction</h5>
            <button type="button" class="btn-close" aria-label="Close" data-on:click="@get('/finance/modal/close')"></button>
          </div>
          <form data-on:submit__prevent="@post('${targetUrl}')">
            <div class="modal-body">
              ${renderCategoryDatalist(params.categories ?? [])}
              <div class="mb-3">
                <label class="form-label" for="txn-account-id">Account <span class="text-danger">*</span></label>
                <select id="txn-account-id" class="form-select" data-bind:txn-account-id required>
                  ${params.accounts
                    .map(
                      (acc) =>
                        `<option value="${acc.id}"${acc.id === params.selectedAccountId ? " selected" : ""}>${escapeHtml(acc.institutionName)} — ${escapeHtml(acc.name)} (&bull;&bull;&bull;&bull; ${escapeHtml(acc.lastFour)})</option>`,
                    )
                    .join("")}
                </select>
              </div>
              <div class="row">
                <div class="col-md-5 mb-3">
                  <label class="form-label" for="txn-direction">Type</label>
                  <select id="txn-direction" class="form-select" data-bind:txn-direction>
                    <option value="debit">Withdrawal / Debit (-)</option>
                    <option value="credit">Deposit / Credit (+)</option>
                  </select>
                </div>
                <div class="col-md-7 mb-3">
                  <label class="form-label" for="txn-amount">Amount ($) <span class="text-danger">*</span></label>
                  <input id="txn-amount" class="form-control" data-bind:txn-amount placeholder="e.g. 125.50" required />
                </div>
              </div>
              <div class="mb-3">
                <label class="form-label" for="txn-occurred-at">Date &amp; Time <span class="text-danger">*</span></label>
                <input id="txn-occurred-at" type="datetime-local" class="form-control" data-bind:txn-occurred-at required />
              </div>
              <div class="mb-3">
                <label class="form-label" for="txn-description">Description</label>
                <input id="txn-description" class="form-control" data-bind:txn-description placeholder="e.g. Direct Deposit, Groceries, Rent" />
              </div>
              <div class="mb-3">
                <label class="form-label" for="txn-category">Expense Primary Category</label>
                <input
                  id="txn-category"
                  class="form-control"
                  list="expense-categories-list"
                  data-bind:txn-category
                  placeholder="Optional for debits (always blank for credits)"
                />
                <div class="form-text">User-defined category for expenses; ignored for credits/deposits.</div>
              </div>
              <div class="mb-0">
                <label class="form-label" for="txn-notes">Notes</label>
                <textarea id="txn-notes" rows="2" class="form-control" data-bind:txn-notes placeholder="Optional notes"></textarea>
              </div>
            </div>
            <div class="modal-footer">
              <button type="button" class="btn btn-outline-secondary" data-on:click="@get('/finance/modal/close')">Cancel</button>
              <button type="submit" class="btn btn-primary">Save Transaction</button>
            </div>
          </form>
        </div>
      </div>
    </div>
  </div>`;
};

export const renderFinanceDashboardPage = (params: {
  readonly summary: DashboardSummary;
  readonly weeklyChart?: WeeklyExpensesVsBalanceSeries;
  readonly user: AuthenticatedPrincipal | null;
  readonly search?: string;
  readonly staleOnly?: boolean;
  readonly now?: Date;
}): string => {
  const now = params.now ?? new Date();
  const initialSignals = JSON.stringify({
    financeSearch: params.search ?? "",
    financeStaleOnly: params.staleOnly === true,
    acctName: "",
    acctInstitution: "",
    acctLastFour: "",
    acctType: "checking",
    acctOpeningBalance: "",
    acctOpeningAt: toDateTimeLocalValue(now),
    txnAccountId: "",
    txnDirection: "debit",
    txnAmount: "",
    txnOccurredAt: toDateTimeLocalValue(now),
    txnDescription: "",
    txnCategory: "",
    txnNotes: "",
    ccName: "",
    ccIssuer: "",
    ccLastFour: "",
    ccTxnCardId: "",
    ccTxnDirection: "debit",
    ccTxnAmount: "",
    ccTxnDate: "",
    ccTxnPostedDate: "",
    ccTxnDescription: "",
    ccTxnCategory: "",
  });

  return renderLayout({
    title: "Dashboard",
    activeNav: "dashboard",
    user: params.user,
    body: `<div data-signals='${escapeHtml(initialSignals)}'>
      <div class="d-flex flex-wrap justify-content-between align-items-center gap-3 mb-3">
        <div>
          <h1 class="h3 mb-1">Finance Tracker</h1>
          <p class="text-muted mb-0">Bank accounts &amp; credit cards grouped by institution, current balances, and stale-activity flags (&gt;7 days).</p>
        </div>
        <div class="d-flex flex-wrap gap-2">
          ${
            params.summary.totalAccounts > 0
              ? `<button type="button" class="btn btn-outline-primary" data-on:click="@get('/finance/modal/transaction')">+ Record Bank Txn</button>`
              : ""
          }
          <button type="button" class="btn btn-outline-primary" data-on:click="@get('/finance/modal/credit-card')">+ Add Credit Card</button>
          <button type="button" class="btn btn-primary" data-on:click="@get('/finance/modal/account')">+ Add Bank Account</button>
        </div>
      </div>

      ${renderFinanceAlert("none")}

      ${params.weeklyChart ? renderExpensesVsBalanceCard(params.weeklyChart) : ""}

      <div class="card shadow-sm mb-4">
        <div class="card-body py-3">
          <div class="row g-3 align-items-center">
            <div class="col-md-8">
              <label class="form-label small fw-semibold mb-1" for="finance-search">Filter Accounts</label>
              <input
                id="finance-search"
                type="search"
                class="form-control form-control-sm"
                placeholder="Search by bank, account name, type, or last 4 digits"
                data-bind:finance-search
                data-on:input__debounce.250ms="@get('/finance/cards')"
              />
            </div>
            <div class="col-md-4 pt-md-4">
              <div class="form-check form-switch">
                <input
                  id="finance-stale-only"
                  class="form-check-input"
                  type="checkbox"
                  data-bind:finance-stale-only
                  data-on:change="@get('/finance/cards')"
                />
                <label class="form-check-label small fw-semibold" for="finance-stale-only">
                  Show stale accounts only (&gt;7 days)
                </label>
              </div>
            </div>
          </div>
        </div>
      </div>

      ${renderBankCardsGrid(params.summary, now)}
      ${renderEmptyFinanceModal()}
    </div>`,
  });
};

export const renderAccountHeaderCard = (
  account: AccountViewModel,
  now: Date = new Date(),
): string => {
  const ageLabel = formatAgeDays(account.lastTransactionAt, now);
  return `<div id="account-header-card" class="card shadow-sm mb-4${account.isStale ? " border-warning" : ""}">
    <div class="card-body d-flex flex-wrap justify-content-between align-items-start gap-3">
      <div>
        <div class="d-flex flex-wrap align-items-center gap-2 mb-1">
          <h1 class="h3 mb-0">${escapeHtml(account.name)}</h1>
          ${renderAccountTypeBadge(account.accountType)}
          <span class="badge text-bg-light border text-dark font-monospace">&bull;&bull;&bull;&bull; ${escapeHtml(account.lastFour)}</span>
          ${
            account.isStale
              ? `<span class="badge text-bg-warning text-dark">&#9888; Stale: last transaction ${account.daysSinceLastTransaction}d ago</span>`
              : ""
          }
        </div>
        <div class="text-muted">${escapeHtml(account.institutionName)}</div>
        <div class="text-muted small mt-1">
          ${
            account.lastTransactionAt
              ? `Current balance as of ${escapeHtml(formatDisplayDateTime(account.lastTransactionAt))}${ageLabel ? ` (${escapeHtml(ageLabel)})` : ""}`
              : "No transactions recorded yet"
          }
        </div>
      </div>
      <div class="text-end">
        <div class="text-muted small text-uppercase fw-semibold">Current Balance</div>
        <div class="fs-2 summary-value${account.currentBalanceCents < 0 ? " text-danger" : ""}">${escapeHtml(formatCurrencyCents(account.currentBalanceCents))}</div>
        <div class="mt-2 d-flex justify-content-end gap-2">
          <button
            type="button"
            class="btn btn-primary btn-sm"
            data-on:click="@get('/finance/modal/transaction?accountId=${account.id}&returnTo=account')"
          >+ Record Transaction</button>
        </div>
      </div>
    </div>
  </div>`;
};

export const renderTransactionsTable = (
  accountId: number,
  transactions: ReadonlyArray<TransactionWithRunningBalance>,
  categories: ReadonlyArray<string> = [],
): string => `<div id="account-transactions-card" class="card shadow-sm">
  ${renderCategoryDatalist(categories)}
  <div class="card-header bg-white fw-semibold d-flex justify-content-between align-items-center">
    <span>Transaction History (${transactions.length})</span>
  </div>
  <div class="table-responsive">
    <table class="table table-hover txn-table mb-0">
      <thead class="table-light">
        <tr>
          <th>Date &amp; Time</th>
          <th>Description</th>
          <th>Category</th>
          <th>Notes</th>
          <th class="text-end">Amount</th>
          <th class="text-end">Running Balance</th>
          <th class="text-end">Actions</th>
        </tr>
      </thead>
      <tbody>
        ${
          transactions.length === 0
            ? `<tr><td colspan="7" class="text-center text-muted py-4">No transactions recorded for this account yet.</td></tr>`
            : transactions
                .map(
                  (txn) => `<tr>
                    <td class="text-nowrap">${escapeHtml(formatDisplayDateTime(txn.occurredAt))}</td>
                    <td class="fw-medium">${escapeHtml(txn.description || "—")}</td>
                    <td>
                      ${
                        txn.amountCents <= 0
                          ? `<form method="POST" action="/finance/accounts/${accountId}/transactions/${txn.id}/category" class="d-flex gap-1 m-0">
                              <input
                                name="category"
                                list="expense-categories-list"
                                class="form-control form-control-sm"
                                style="min-width: 115px; max-width: 155px;"
                                value="${escapeHtml(txn.expensePrimaryCategory ?? "")}"
                                placeholder="Uncategorized"
                              />
                              <button type="submit" class="btn btn-outline-secondary btn-sm py-0 px-2" title="Save category">Save</button>
                            </form>`
                          : `<span class="text-muted small">—</span>`
                      }
                    </td>
                    <td class="text-muted small">${escapeHtml(txn.notes || "—")}</td>
                    <td class="text-end fw-semibold ${txn.amountCents >= 0 ? "text-success" : "text-danger"}">${escapeHtml(formatSignedCurrencyCents(txn.amountCents))}</td>
                    <td class="text-end fw-semibold">${escapeHtml(formatCurrencyCents(txn.runningBalanceCents))}</td>
                    <td class="text-end">
                      <button
                        type="button"
                        class="btn btn-outline-danger btn-sm py-0 px-2"
                        data-on:click="@delete('/finance/accounts/${accountId}/transactions/${txn.id}')"
                      >Delete</button>
                    </td>
                  </tr>`,
                )
                .join("")
        }
      </tbody>
    </table>
  </div>
</div>`;

export const renderRecentImportsCard = (
  accountId: number,
  imports: ReadonlyArray<TransactionImportRecord>,
): string => `<div id="account-imports-card" class="card shadow-sm mb-3">
  <div class="card-header bg-white fw-semibold d-flex justify-content-between align-items-center">
    <span>Recent CSV Imports (${imports.length})</span>
  </div>
  ${
    imports.length === 0
      ? `<div class="card-body py-3 text-muted small">No CSV imports recorded for this account yet.</div>`
      : `<ul class="list-group list-group-flush">
          ${imports
            .map(
              (imp) => `<li class="list-group-item d-flex justify-content-between align-items-start gap-2">
                <div class="min-w-0">
                  <div class="fw-medium small text-truncate" title="${escapeHtml(imp.filename || imp.importId)}">${escapeHtml(imp.filename || "CSV Upload")}</div>
                  <div class="text-muted" style="font-size: 0.78rem;">
                    ${escapeHtml(formatDisplayDateTime(imp.importedAt))} &middot; ${imp.transactionCount} ${imp.transactionCount === 1 ? "row" : "rows"}
                  </div>
                  <div class="text-muted font-monospace" style="font-size: 0.72rem;" title="${escapeHtml(imp.importId)}">${escapeHtml(imp.importId.slice(0, 8))}&hellip;</div>
                </div>
                <button
                  type="button"
                  class="btn btn-outline-danger btn-sm py-0 px-2 flex-shrink-0"
                  data-on:click="@delete('/finance/accounts/${accountId}/imports/${encodeURIComponent(imp.importId)}')"
                >Undo</button>
              </li>`,
            )
            .join("")}
        </ul>`
  }
</div>`;

export const renderAccountDetailPage = (params: {
  readonly detail: AccountDetailData;
  readonly user: AuthenticatedPrincipal | null;
  readonly alert?: {
    readonly kind: "success" | "danger" | "warning";
    readonly message: string;
  };
  readonly now?: Date;
}): string => {
  const now = params.now ?? new Date();
  const { account, transactions, imports, categories } = params.detail;

  const initialSignals = JSON.stringify({
    editAcctName: account.name,
    editAcctInstitution: account.institutionName,
    editAcctLastFour: account.lastFour,
    editAcctType: account.accountType,
    txnAccountId: String(account.id),
    txnDirection: "debit",
    txnAmount: "",
    txnOccurredAt: toDateTimeLocalValue(now),
    txnDescription: "",
    txnCategory: "",
    txnNotes: "",
  });

  return renderLayout({
    title: `${account.name} (${account.institutionName})`,
    activeNav: "dashboard",
    user: params.user,
    body: `<div data-signals='${escapeHtml(initialSignals)}'>
      <div class="mb-3">
        <a class="text-decoration-none" href="/finance">&larr; Back to Dashboard</a>
      </div>

      ${
        params.alert
          ? renderFinanceAlert(params.alert.kind, params.alert.message)
          : renderFinanceAlert("none")
      }
      ${renderAccountHeaderCard(account, now)}

      <div class="row g-4">
        <div class="col-lg-8">
          ${renderTransactionsTable(account.id, transactions, categories)}
        </div>
        <div class="col-lg-4">
          <div class="card shadow-sm mb-3">
            <div class="card-header bg-white fw-semibold">Import Transactions CSV</div>
            <form
              class="card-body"
              method="POST"
              action="/finance/accounts/${account.id}/import-csv"
              enctype="multipart/form-data"
            >
              <div class="mb-3">
                <label class="form-label" for="csv-file">CSV File</label>
                <input
                  id="csv-file"
                  name="file"
                  type="file"
                  accept=".csv,text/csv"
                  class="form-control form-control-sm"
                  required
                />
                <div class="form-text">
                  Expected header: <code>Date,Description,Type,Amount,Current balance,Status</code>
                </div>
              </div>
              <div class="form-check mb-2">
                <input
                  id="csv-seed-opening"
                  name="seedOpeningBalance"
                  type="checkbox"
                  value="true"
                  class="form-check-input"
                  checked
                />
                <label class="form-check-label small" for="csv-seed-opening">
                  Seed opening balance from CSV if account has no transactions
                </label>
              </div>
              <div class="form-check mb-3">
                <input
                  id="csv-include-pending"
                  name="includePending"
                  type="checkbox"
                  value="true"
                  class="form-check-input"
                />
                <label class="form-check-label small" for="csv-include-pending">
                  Include Pending transactions
                </label>
              </div>
              <button type="submit" class="btn btn-outline-primary w-100">Validate &amp; Review CSV</button>
            </form>
          </div>
          ${renderRecentImportsCard(account.id, imports)}
          <div class="card shadow-sm mb-3">
            <div class="card-header bg-white fw-semibold">Edit Account Details</div>
            <form class="card-body" data-on:submit__prevent="@post('/finance/accounts/${account.id}')">
              <div class="mb-3">
                <label class="form-label" for="edit-acct-name">Account Name</label>
                <input id="edit-acct-name" class="form-control" data-bind:edit-acct-name required />
              </div>
              <div class="mb-3">
                <label class="form-label" for="edit-acct-institution">Bank / Institution</label>
                <input id="edit-acct-institution" class="form-control" data-bind:edit-acct-institution required />
              </div>
              <div class="row">
                <div class="col-6 mb-3">
                  <label class="form-label" for="edit-acct-last-four">Last 4 Digits</label>
                  <input id="edit-acct-last-four" class="form-control font-monospace" maxlength="4" pattern="[0-9]{4}" data-bind:edit-acct-last-four required />
                </div>
                <div class="col-6 mb-3">
                  <label class="form-label" for="edit-acct-type">Type</label>
                  <select id="edit-acct-type" class="form-select" data-bind:edit-acct-type>
                    <option value="checking"${account.accountType === "checking" ? " selected" : ""}>Checking</option>
                    <option value="savings"${account.accountType === "savings" ? " selected" : ""}>Savings</option>
                  </select>
                </div>
              </div>
              <button type="submit" class="btn btn-primary w-100">Save Account</button>
            </form>
          </div>
          <div class="card border-danger-subtle shadow-sm">
            <div class="card-body">
              <h2 class="h6 text-danger fw-semibold">Danger Zone</h2>
              <p class="small text-muted mb-3">Deleting this account permanently removes all of its transaction history.</p>
              <form method="POST" action="/finance/accounts/${account.id}/delete">
                <button type="submit" class="btn btn-outline-danger btn-sm w-100">Delete Account</button>
              </form>
            </div>
          </div>
        </div>
      </div>

      ${renderEmptyFinanceModal()}
    </div>`,
  });
};

export const renderStagedImportWorkspace = (
  review: StagedImportReviewData,
  activeDuplicateIndex?: number,
): string => {
  const {
    staging,
    account,
    rows,
    duplicates,
    pendingDuplicateCount,
    keptRowCount,
    droppedRowCount,
    balanceValidation: bv,
  } = review;

  const firstPendingIdx = duplicates.findIndex(
    (d) => d.row.decision === "pending",
  );
  const resolvedIndex =
    duplicates.length === 0
      ? -1
      : activeDuplicateIndex !== undefined &&
          activeDuplicateIndex >= 0 &&
          activeDuplicateIndex < duplicates.length
        ? activeDuplicateIndex
        : firstPendingIdx >= 0
          ? firstPendingIdx
          : 0;
  const currentDup =
    resolvedIndex >= 0 ? duplicates[resolvedIndex] : undefined;

  const stageBase = `/finance/accounts/${account.id}/imports/stage/${encodeURIComponent(staging.stagingId)}`;

  const balanceStatusBadge =
    bv.expectedCsvBalanceCents === null
      ? `<span class="badge text-bg-secondary">No CSV Current Balance Column Values</span>`
      : bv.isBalanced
        ? `<span class="badge text-bg-success">&#10003; Balance Verified</span>`
        : `<span class="badge text-bg-danger">&#9888; Balance Mismatch (${escapeHtml(formatSignedCurrencyCents(bv.discrepancyCents ?? 0))})</span>`;

  const duplicateSection =
    duplicates.length === 0
      ? `<div class="card shadow-sm mb-4 border-success-subtle">
          <div class="card-body d-flex align-items-center gap-2 text-success-emphasis">
            <span class="badge text-bg-success">&#10003;</span>
            <span>No suspected duplicates found against existing account transactions.</span>
          </div>
        </div>`
      : `<div class="card shadow-sm mb-4${pendingDuplicateCount > 0 ? " border-warning" : " border-success-subtle"}">
          <div class="card-header bg-white d-flex flex-wrap justify-content-between align-items-center gap-2">
            <div class="fw-semibold">
              Suspected Duplicates (${duplicates.length - pendingDuplicateCount} of ${duplicates.length} reviewed)
            </div>
            ${
              pendingDuplicateCount > 0
                ? `<span class="badge text-bg-warning text-dark">${pendingDuplicateCount} pending decision</span>`
                : `<span class="badge text-bg-success">All duplicates reviewed</span>`
            }
          </div>
          <div class="card-body">
            ${
              currentDup
                ? `<div class="d-flex justify-content-between align-items-center mb-3">
                    <span class="small fw-semibold text-muted">
                      Reviewing Duplicate ${resolvedIndex + 1} of ${duplicates.length} (CSV Row #${currentDup.row.csvRowNumber})
                    </span>
                    <div class="btn-group btn-group-sm">
                      <button
                        type="button"
                        class="btn btn-outline-secondary"
                        ${resolvedIndex <= 0 ? "disabled" : ""}
                        data-on:click="@get('${stageBase}/step?index=${Math.max(0, resolvedIndex - 1)}')"
                      >&larr; Prev</button>
                      <button
                        type="button"
                        class="btn btn-outline-secondary"
                        ${resolvedIndex >= duplicates.length - 1 ? "disabled" : ""}
                        data-on:click="@get('${stageBase}/step?index=${Math.min(duplicates.length - 1, resolvedIndex + 1)}')"
                      >Next &rarr;</button>
                    </div>
                  </div>
                  <div class="row g-3 mb-3">
                    <div class="col-md-6">
                      <div class="border rounded p-3 h-100 bg-warning-subtle border-warning">
                        <div class="small text-uppercase fw-semibold text-warning-emphasis mb-2">Incoming CSV Row</div>
                        <div class="fw-semibold">${escapeHtml(currentDup.row.description || "(No description)")}</div>
                        <div class="small text-muted mb-2">${escapeHtml(formatDisplayDateTime(currentDup.row.occurredAt))}${currentDup.row.notes ? ` &middot; ${escapeHtml(currentDup.row.notes)}` : ""}</div>
                        <div class="fs-5 fw-bold ${currentDup.row.amountCents >= 0 ? "text-success" : "text-danger"}">${escapeHtml(formatSignedCurrencyCents(currentDup.row.amountCents))}</div>
                        ${
                          currentDup.row.currentBalanceCents !== null
                            ? `<div class="small text-muted mt-1">CSV Current balance: ${escapeHtml(formatCurrencyCents(currentDup.row.currentBalanceCents))}</div>`
                            : ""
                        }
                      </div>
                    </div>
                    <div class="col-md-6">
                      <div class="border rounded p-3 h-100 bg-light">
                        <div class="small text-uppercase fw-semibold text-muted mb-2">Matching Existing Record(s) (${currentDup.matchingExisting.length})</div>
                        ${currentDup.matchingExisting
                          .map(
                            (ex) => `<div class="mb-2 pb-2 border-bottom">
                              <div class="fw-semibold">${escapeHtml(ex.description || "(No description)")}</div>
                              <div class="small text-muted">${escapeHtml(formatDisplayDateTime(ex.occurredAt))}${ex.notes ? ` &middot; ${escapeHtml(ex.notes)}` : ""}</div>
                              <div class="fw-semibold ${ex.amountCents >= 0 ? "text-success" : "text-danger"}">${escapeHtml(formatSignedCurrencyCents(ex.amountCents))}</div>
                            </div>`,
                          )
                          .join("")}
                      </div>
                    </div>
                  </div>
                  <div class="d-flex flex-wrap align-items-center gap-2 mb-3">
                    <button
                      type="button"
                      class="btn ${currentDup.row.decision === "drop" ? "btn-danger" : "btn-outline-danger"}"
                      data-on:click="@post('${stageBase}/rows/${currentDup.row.id}/decision?decision=drop&index=${resolvedIndex}')"
                    >Drop Duplicate</button>
                    <button
                      type="button"
                      class="btn ${currentDup.row.decision === "keep" ? "btn-success" : "btn-outline-success"}"
                      data-on:click="@post('${stageBase}/rows/${currentDup.row.id}/decision?decision=keep&index=${resolvedIndex}')"
                    >Keep Anyway</button>
                    <span class="small text-muted ms-2">
                      Current choice: <strong>${escapeHtml(currentDup.row.decision.toUpperCase())}</strong>
                    </span>
                  </div>`
                : ""
            }
            <div class="table-responsive">
              <table class="table table-sm align-middle mb-0">
                <thead class="table-light">
                  <tr>
                    <th>CSV Row</th>
                    <th>Date</th>
                    <th>Description</th>
                    <th class="text-end">Amount</th>
                    <th>Decision</th>
                    <th class="text-end">Action</th>
                  </tr>
                </thead>
                <tbody>
                  ${duplicates
                    .map((dup, idx) => {
                      const badge =
                        dup.row.decision === "keep"
                          ? `<span class="badge text-bg-success">Keep</span>`
                          : dup.row.decision === "drop"
                            ? `<span class="badge text-bg-secondary">Drop</span>`
                            : `<span class="badge text-bg-warning text-dark">Pending</span>`;
                      return `<tr${idx === resolvedIndex ? ' class="table-active"' : ""}>
                        <td class="text-muted small">#${dup.row.csvRowNumber}</td>
                        <td class="text-nowrap small">${escapeHtml(formatDisplayDateTime(dup.row.occurredAt))}</td>
                        <td class="small">${escapeHtml(dup.row.description || "—")}</td>
                        <td class="text-end small fw-semibold ${dup.row.amountCents >= 0 ? "text-success" : "text-danger"}">${escapeHtml(formatSignedCurrencyCents(dup.row.amountCents))}</td>
                        <td>${badge}</td>
                        <td class="text-end">
                          <button
                            type="button"
                            class="btn btn-link btn-sm p-0 text-decoration-none"
                            data-on:click="@get('${stageBase}/step?index=${idx}')"
                          >Review</button>
                        </td>
                      </tr>`;
                    })
                    .join("")}
                </tbody>
              </table>
            </div>
          </div>
        </div>`;

  const hasValidationErrors = pendingDuplicateCount > 0 || !bv.isBalanced;

  return `<div id="staging-review-workspace">
    <div class="card shadow-sm mb-4${bv.isBalanced && !bv.existingBalanceWarning ? " border-success-subtle" : !bv.isBalanced ? " border-danger" : " border-warning"}">
      <div class="card-header bg-white d-flex flex-wrap justify-content-between align-items-center gap-2">
        <span class="fw-semibold">Balance Validation</span>
        ${balanceStatusBadge}
      </div>
      <div class="card-body">
        <div class="row g-3 text-center text-md-start">
          <div class="col-6 col-md-3">
            <div class="small text-muted">Existing Balance</div>
            <div class="fs-5 fw-bold">${escapeHtml(formatCurrencyCents(bv.existingBalanceCents))}</div>
          </div>
          <div class="col-6 col-md-3">
            <div class="small text-muted">Kept CSV Rows (${keptRowCount})</div>
            <div class="fs-5 fw-bold">${escapeHtml(formatSignedCurrencyCents(bv.keptCsvSumCents))}</div>
            ${
              bv.seededOpeningBalanceCents !== null
                ? `<div class="small text-muted">+ ${escapeHtml(formatCurrencyCents(bv.seededOpeningBalanceCents))} opening seed</div>`
                : ""
            }
          </div>
          <div class="col-6 col-md-3">
            <div class="small text-muted">Projected Balance</div>
            <div class="fs-5 fw-bold ${bv.isBalanced ? "text-success" : "text-danger"}">${escapeHtml(formatCurrencyCents(bv.projectedBalanceCents))}</div>
          </div>
          <div class="col-6 col-md-3">
            <div class="small text-muted">CSV Current Balance</div>
            <div class="fs-5 fw-bold">${bv.expectedCsvBalanceCents !== null ? escapeHtml(formatCurrencyCents(bv.expectedCsvBalanceCents)) : "—"}</div>
            ${
              bv.expectedCsvBalanceAt
                ? `<div class="small text-muted">as of ${escapeHtml(formatDisplayDateTime(bv.expectedCsvBalanceAt))}</div>`
                : ""
            }
          </div>
        </div>
        ${
          bv.existingBalanceWarning
            ? `<div class="alert alert-warning mt-3 mb-0 py-2 small" role="alert">
                <strong>Existing records warning:</strong> ${escapeHtml(bv.existingBalanceWarning.message)}
              </div>`
            : ""
        }
        ${
          !bv.isBalanced
            ? `<div class="alert alert-danger mt-3 mb-0 py-2 small" role="alert">
                Projected balance (${escapeHtml(formatCurrencyCents(bv.projectedBalanceCents))}) does not agree with the CSV Current balance (${escapeHtml(formatCurrencyCents(bv.expectedCsvBalanceCents ?? 0))}); difference: <strong>${escapeHtml(formatSignedCurrencyCents(bv.discrepancyCents ?? 0))}</strong>.
                ${pendingDuplicateCount > 0 ? " Resolving the suspected duplicate(s) below may resolve this discrepancy." : ""}
              </div>`
            : ""
        }
        ${
          bv.oldestMisalignedTransaction
            ? `<div class="alert alert-info mt-3 mb-0 py-2 small" role="alert">
                <strong>Oldest misaligned transaction:</strong>
                CSV Row #${bv.oldestMisalignedTransaction.csvRowNumber} on
                <strong>${escapeHtml(formatDisplayDateTime(bv.oldestMisalignedTransaction.occurredAt))}</strong>
                — ${escapeHtml(bv.oldestMisalignedTransaction.description || "(No description)")}
                (${escapeHtml(formatSignedCurrencyCents(bv.oldestMisalignedTransaction.amountCents))}):
                computed running balance is <strong>${escapeHtml(formatCurrencyCents(bv.oldestMisalignedTransaction.computedBalanceCents))}</strong>
                vs CSV Current balance <strong>${escapeHtml(formatCurrencyCents(bv.oldestMisalignedTransaction.csvCurrentBalanceCents))}</strong>
                (difference: <strong>${escapeHtml(formatSignedCurrencyCents(bv.oldestMisalignedTransaction.discrepancyCents))}</strong>).
              </div>`
            : ""
        }
        ${
          bv.internalBalanceMismatches.length > 0
            ? `<div class="alert alert-warning mt-3 mb-0 py-2 small" role="alert">
                <strong>CSV internal running balance warning:</strong> ${bv.internalBalanceMismatches.length} row(s) in the CSV do not reconcile with the previous row's Current balance (first at CSV row #${bv.internalBalanceMismatches[0]!.csvRowNumber}).
              </div>`
            : ""
        }
      </div>
    </div>

    ${duplicateSection}

    <div class="card shadow-sm">
      <div class="card-body d-flex flex-wrap justify-content-between align-items-center gap-3">
        <div class="small text-muted">
          <strong>${rows.length}</strong> staged row(s):
          <strong>${keptRowCount}</strong> to import,
          <strong>${droppedRowCount}</strong> dropped${
            staging.skippedPendingCount > 0
              ? `, ${staging.skippedPendingCount} pending skipped`
              : ""
          }.
        </div>
        <div class="d-flex flex-wrap align-items-center gap-2">
          <form method="POST" action="${stageBase}/cancel" class="m-0">
            <button type="submit" class="btn btn-outline-secondary">Cancel Import</button>
          </form>
          ${
            !hasValidationErrors
              ? `<form method="POST" action="${stageBase}/commit" class="m-0">
                  <button type="submit" class="btn btn-primary">Confirm &amp; Import (${keptRowCount} ${keptRowCount === 1 ? "row" : "rows"})</button>
                </form>`
              : `<form method="POST" action="${stageBase}/commit" class="d-flex flex-wrap align-items-center gap-2 m-0">
                  <div class="form-check me-2">
                    <input
                      id="force-upload-csv"
                      name="forceUpload"
                      type="checkbox"
                      value="true"
                      class="form-check-input"
                      required
                    />
                    <label class="form-check-label small text-danger fw-semibold" for="force-upload-csv">
                      Force upload file as-is despite validation errors
                    </label>
                  </div>
                  <button type="submit" class="btn btn-warning">Force Import As-Is</button>
                </form>`
          }
        </div>
      </div>
    </div>
  </div>`;
};

export const renderStagedImportReviewPage = (params: {
  readonly review: StagedImportReviewData;
  readonly user: AuthenticatedPrincipal | null;
  readonly alert?: {
    readonly kind: "success" | "danger" | "warning";
    readonly message: string;
  };
}): string => {
  const { account, staging } = params.review;
  return renderLayout({
    title: `Review CSV Import — ${account.name}`,
    activeNav: "dashboard",
    user: params.user,
    body: `<div>
      <div class="mb-3">
        <a class="text-decoration-none" href="/finance/accounts/${account.id}">&larr; Back to ${escapeHtml(account.name)}</a>
      </div>
      <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div>
          <h1 class="h3 mb-1">Review CSV Import</h1>
          <p class="text-muted mb-0">
            <strong>${escapeHtml(staging.filename || "Uploaded CSV")}</strong> &rarr; ${escapeHtml(account.institutionName)} — ${escapeHtml(account.name)} (&bull;&bull;&bull;&bull; ${escapeHtml(account.lastFour)})
          </p>
        </div>
      </div>
      ${
        params.alert
          ? renderFinanceAlert(params.alert.kind, params.alert.message)
          : renderFinanceAlert("none")
      }
      ${renderStagedImportWorkspace(params.review)}
    </div>`,
  });
};
