import type { AuthenticatedPrincipal } from "../../http/router.js";
import {
  escapeHtml,
  formatAgeDays,
  formatCurrencyCents,
  formatDisplayDateTime,
  formatSignedCurrencyCents,
} from "../../views/html.js";
import { renderLayout } from "../../views/layout.js";
import type {
  CreditCardImportRecord,
  CreditCardSummary,
  CreditCardTransactionWithRunningBalance,
  CreditCardViewModel,
  InstitutionSummary,
  IssuerCardGroup,
  StagedCreditCardImportReviewData,
} from "./domain.js";
import type { CreditCardDetailData } from "./service.js";
import {
  renderEmptyFinanceModal,
  renderFinanceAlert,
} from "./views.js";

const toDateInputToday = (now: Date = new Date()): string => {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

export const renderCategoryDatalist = (
  categories: ReadonlyArray<string>,
): string => `<datalist id="expense-categories-list">
  ${categories.map((cat) => `<option value="${escapeHtml(cat)}"></option>`).join("")}
</datalist>`;

const renderCreditCardRow = (card: CreditCardViewModel, now: Date): string => {
  const effectiveTs = card.lastSyncedAt ?? card.lastTransactionAt;
  const ageLabel = formatAgeDays(effectiveTs, now);
  const balanceClass =
    card.currentBalanceCents > 0 ? "text-dark" : "text-success";

  const statusLine = card.lastSyncedAt
    ? `<span class="text-muted small">
         Synced ${escapeHtml(formatDisplayDateTime(card.lastSyncedAt))}${
           ageLabel ? ` (${escapeHtml(ageLabel)})` : ""
         }
       </span>`
    : card.lastTransactionAt
      ? `<span class="text-muted small">
           Balance as of ${escapeHtml(formatDisplayDateTime(card.lastTransactionAt))}${
             ageLabel ? ` (${escapeHtml(ageLabel)})` : ""
           }
         </span>`
      : `<span class="text-muted small">Not synced yet</span>`;

  const staleBadge = card.isStale
    ? `<span class="badge text-bg-warning text-dark ms-1" title="Last sync is more than 7 days old">&#9888; Stale (${card.daysSinceLastTransaction}d)</span>`
    : "";

  return `<div class="account-row${card.isStale ? " is-stale" : ""}" data-credit-card-id="${card.id}" data-stale="${card.isStale ? "true" : "false"}">
    <div class="d-flex justify-content-between align-items-start gap-2">
      <div class="min-w-0">
        <div class="d-flex flex-wrap align-items-center gap-2 mb-1">
          <a class="fw-semibold text-decoration-none link-dark" href="/finance/credit-cards/${card.id}">${escapeHtml(card.name)}</a>
          <span class="badge text-bg-info-subtle text-info-emphasis border border-info-subtle">Credit Card</span>
          <span class="text-muted small font-monospace">&bull;&bull;&bull;&bull; ${escapeHtml(card.lastFourDigits)}</span>
          ${staleBadge}
        </div>
        <div>${statusLine}</div>
      </div>
      <div class="text-end flex-shrink-0">
        <div class="account-balance ${balanceClass}">${escapeHtml(formatCurrencyCents(card.currentBalanceCents))}</div>
        <div class="mt-1 d-flex justify-content-end gap-1">
          <button
            type="button"
            class="btn btn-outline-primary btn-sm py-0 px-2"
            data-on:click="@get('/finance/modal/credit-card-upload?creditCardId=${card.id}')"
          >Upload CSV</button>
          <a
            class="btn btn-outline-secondary btn-sm py-0 px-2"
            href="/finance/credit-cards/${card.id}"
          >History</a>
        </div>
      </div>
    </div>
  </div>`;
};

export const renderIssuerCard = (
  group: IssuerCardGroup,
  now: Date,
): string => {
  const hasStale = group.staleCardCount > 0;
  const latestLabel = group.latestBalanceAt
    ? `Updated ${formatDisplayDateTime(group.latestBalanceAt)}`
    : "No transactions yet";

  return `<div class="col-12 col-xl-6">
    <section class="card bank-card shadow-sm h-100${hasStale ? " has-stale" : ""}" data-issuer-card="${escapeHtml(group.issuer)}">
      <div class="card-header bg-white py-3 d-flex justify-content-between align-items-start gap-2">
        <div>
          <div class="d-flex flex-wrap align-items-center gap-2">
            <h3 class="h5 mb-0 fw-semibold">${escapeHtml(group.issuer)}</h3>
            ${
              group.loginUrl
                ? `<a href="${escapeHtml(group.loginUrl)}" target="_blank" rel="noopener noreferrer" class="small text-decoration-none">Login &#8599;</a>`
                : ""
            }
            <span class="badge rounded-pill text-bg-light border text-secondary">${group.cards.length} ${group.cards.length === 1 ? "card" : "cards"}</span>
            ${
              hasStale
                ? `<span class="badge text-bg-warning text-dark">&#9888; ${group.staleCardCount} stale</span>`
                : ""
            }
          </div>
          <div class="text-muted small mt-1">${escapeHtml(latestLabel)}</div>
        </div>
        <div class="text-end flex-shrink-0">
          <div class="text-muted small">Issuer Total</div>
          <div class="fs-5 fw-bold summary-value">${escapeHtml(formatCurrencyCents(group.totalBalanceCents))}</div>
        </div>
      </div>
      <div class="card-body p-0">
        ${group.cards.map((card) => renderCreditCardRow(card, now)).join("")}
      </div>
    </section>
  </div>`;
};

export const renderCreateCreditCardModal = (
  institutions: ReadonlyArray<InstitutionSummary>,
): string => `<div id="finance-modal-container">
  <div class="hw-modal-backdrop" data-on:click="@get('/finance/modal/close')"></div>
  <div class="modal d-block hw-modal-dialog-wrap" tabindex="-1" role="dialog" aria-modal="true">
    <div class="modal-dialog modal-dialog-centered">
      <div class="modal-content shadow">
        <div class="modal-header">
          <h5 class="modal-title">Add Credit Card</h5>
          <button type="button" class="btn-close" aria-label="Close" data-on:click="@get('/finance/modal/close')"></button>
        </div>
        <form data-on:submit__prevent="@post('/finance/credit-cards')">
          <div class="modal-body">
            <div class="mb-3">
              <label class="form-label" for="cc-name">Card Name <span class="text-danger">*</span></label>
              <input id="cc-name" class="form-control" data-bind:cc-name placeholder="e.g. Venture X, Sapphire Preferred" required />
              <div class="form-text">Must be unique across all credit cards.</div>
            </div>
            <div class="mb-3">
              <label class="form-label" for="cc-institution-id">Issuer / Institution <span class="text-danger">*</span></label>
              <select id="cc-institution-id" class="form-select" data-bind:cc-institution-id required>
                <option value="" disabled>— Select an institution —</option>
                ${institutions
                  .map(
                    (inst) =>
                      `<option value="${inst.id}">${escapeHtml(inst.name)}</option>`,
                  )
                  .join("")}
              </select>
              <div class="form-text">
                Need to add a new issuer? <a href="/admin">Manage institutions &rarr;</a>
              </div>
            </div>
            <div class="mb-0">
              <label class="form-label" for="cc-last-four">Last 4 Digits <span class="text-danger">*</span></label>
              <input id="cc-last-four" class="form-control font-monospace" maxlength="4" pattern="[0-9]{4}" data-bind:cc-last-four placeholder="2699" required />
              <div class="form-text">Unique per issuer.</div>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline-secondary" data-on:click="@get('/finance/modal/close')">Cancel</button>
            <button type="submit" class="btn btn-primary"${institutions.length === 0 ? " disabled" : ""}>Create Credit Card</button>
          </div>
        </form>
      </div>
    </div>
  </div>
</div>`;

export const renderCreateCreditCardTransactionModal = (params: {
  readonly cards: ReadonlyArray<CreditCardSummary>;
  readonly categories: ReadonlyArray<string>;
  readonly selectedCardId?: number;
  readonly returnTo?: "dashboard" | "card";
}): string => {
  const targetUrl =
    params.returnTo === "card" && params.selectedCardId
      ? `/finance/credit-cards/${params.selectedCardId}/transactions`
      : "/finance/credit-card-transactions";

  return `<div id="finance-modal-container">
    <div class="hw-modal-backdrop" data-on:click="@get('/finance/modal/close')"></div>
    <div class="modal d-block hw-modal-dialog-wrap" tabindex="-1" role="dialog" aria-modal="true">
      <div class="modal-dialog modal-dialog-centered">
        <div class="modal-content shadow">
          <div class="modal-header">
            <h5 class="modal-title">Record Credit Card Transaction</h5>
            <button type="button" class="btn-close" aria-label="Close" data-on:click="@get('/finance/modal/close')"></button>
          </div>
          <form data-on:submit__prevent="@post('${targetUrl}')">
            <div class="modal-body">
              ${renderCategoryDatalist(params.categories)}
              <div class="mb-3">
                <label class="form-label" for="cc-txn-card-id">Credit Card <span class="text-danger">*</span></label>
                <select id="cc-txn-card-id" class="form-select" data-bind:cc-txn-card-id required>
                  ${params.cards
                    .map(
                      (c) =>
                        `<option value="${c.id}"${c.id === params.selectedCardId ? " selected" : ""}>${escapeHtml(c.issuer)} — ${escapeHtml(c.name)} (&bull;&bull;&bull;&bull; ${escapeHtml(c.lastFourDigits)})</option>`,
                    )
                    .join("")}
                </select>
              </div>
              <div class="row">
                <div class="col-md-5 mb-3">
                  <label class="form-label" for="cc-txn-direction">Type</label>
                  <select id="cc-txn-direction" class="form-select" data-bind:cc-txn-direction>
                    <option value="debit">Charge / Debit (+)</option>
                    <option value="credit">Payment / Credit (-)</option>
                  </select>
                </div>
                <div class="col-md-7 mb-3">
                  <label class="form-label" for="cc-txn-amount">Amount ($) <span class="text-danger">*</span></label>
                  <input id="cc-txn-amount" class="form-control" data-bind:cc-txn-amount placeholder="e.g. 24.50" required />
                </div>
              </div>
              <div class="row">
                <div class="col-md-6 mb-3">
                  <label class="form-label" for="cc-txn-date">Transaction Date <span class="text-danger">*</span></label>
                  <input id="cc-txn-date" type="date" class="form-control" data-bind:cc-txn-date required />
                </div>
                <div class="col-md-6 mb-3">
                  <label class="form-label" for="cc-txn-posted-date">Posted Date</label>
                  <input id="cc-txn-posted-date" type="date" class="form-control" data-bind:cc-txn-posted-date />
                </div>
              </div>
              <div class="mb-3">
                <label class="form-label" for="cc-txn-description">Description</label>
                <input id="cc-txn-description" class="form-control" data-bind:cc-txn-description placeholder="e.g. MTA*NYCT PAYGO, Payment" />
              </div>
              <div class="mb-0">
                <label class="form-label" for="cc-txn-category">Expense Primary Category</label>
                <input
                  id="cc-txn-category"
                  class="form-control"
                  list="expense-categories-list"
                  data-bind:cc-txn-category
                  placeholder="Optional for charges (always blank for credits)"
                />
                <div class="form-text">User-defined category for expenses; ignored for credits/payments.</div>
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

export const renderCreditCardHeaderCard = (
  card: CreditCardViewModel,
  now: Date = new Date(),
): string => {
  const syncAge = formatAgeDays(card.lastSyncedAt, now);
  const txnAge = formatAgeDays(card.lastTransactionAt, now);
  return `<div id="credit-card-header-card" class="card shadow-sm mb-4${card.isStale ? " border-warning" : ""}">
    <div class="card-body d-flex flex-wrap justify-content-between align-items-start gap-3">
      <div>
        <div class="d-flex flex-wrap align-items-center gap-2 mb-1">
          <h1 class="h3 mb-0">${escapeHtml(card.name)}</h1>
          <span class="badge text-bg-info-subtle text-info-emphasis border border-info-subtle">Credit Card</span>
          <span class="badge text-bg-light border text-dark font-monospace">&bull;&bull;&bull;&bull; ${escapeHtml(card.lastFourDigits)}</span>
          ${
            card.isStale
              ? `<span class="badge text-bg-warning text-dark">&#9888; Stale (${card.daysSinceLastTransaction}d)</span>`
              : ""
          }
        </div>
        <div class="text-muted">${escapeHtml(card.issuer)}</div>
        <div class="text-muted small mt-1">
          ${
            card.lastSyncedAt
              ? `Last synced ${escapeHtml(formatDisplayDateTime(card.lastSyncedAt))}${syncAge ? ` (${escapeHtml(syncAge)})` : ""}`
              : "Not synced yet"
          }${
            card.lastTransactionAt
              ? ` &middot; Last transaction ${escapeHtml(formatDisplayDateTime(card.lastTransactionAt))}${txnAge ? ` (${escapeHtml(txnAge)})` : ""}`
              : ""
          }
        </div>
      </div>
      <div class="text-end">
        <div class="text-muted small text-uppercase fw-semibold">Current Balance</div>
        <div class="fs-2 summary-value">${escapeHtml(formatCurrencyCents(card.currentBalanceCents))}</div>
        <div class="mt-2 d-flex flex-wrap justify-content-end gap-2">
          <button
            type="button"
            class="btn btn-outline-success btn-sm"
            data-on:click="@post('/finance/credit-cards/${card.id}/sync')"
          >&#10003; Mark Current</button>
          <button
            type="button"
            class="btn btn-outline-primary btn-sm"
            data-on:click="@get('/finance/modal/credit-card-upload?creditCardId=${card.id}')"
          >Upload CSV</button>
          <button
            type="button"
            class="btn btn-primary btn-sm"
            data-on:click="@get('/finance/modal/credit-card-transaction?creditCardId=${card.id}&returnTo=card')"
          >+ Add Transaction</button>
          <button
            type="button"
            class="btn btn-outline-secondary btn-sm"
            data-on:click="@get('/finance/modal/credit-card-settings?creditCardId=${card.id}')"
          >Settings</button>
        </div>
      </div>
    </div>
  </div>`;
};

export const renderCreditCardTransactionsTable = (
  creditCardId: number,
  transactions: ReadonlyArray<CreditCardTransactionWithRunningBalance>,
  categories: ReadonlyArray<string>,
  linkedTransactionIds: ReadonlySet<number> = new Set(),
): string => `<div id="credit-card-transactions-card" class="card shadow-sm">
  ${renderCategoryDatalist(categories)}
  <div class="card-header bg-white fw-semibold d-flex justify-content-between align-items-center">
    <span>Transaction History (${transactions.length})</span>
  </div>
  <div class="table-responsive">
    <table class="table table-hover txn-table mb-0">
      <thead class="table-light">
        <tr>
          <th>Date</th>
          <th>Posted</th>
          <th>Description</th>
          <th>Category</th>
          <th class="text-end">Amount</th>
          <th class="text-end">Running Balance</th>
          <th class="text-end">Actions</th>
        </tr>
      </thead>
      <tbody>
        ${
          transactions.length === 0
            ? `<tr><td colspan="7" class="text-center text-muted py-4">No transactions recorded for this credit card yet.</td></tr>`
            : transactions
                .map(
                  (txn) => `<tr>
                    <td class="text-nowrap">${escapeHtml(formatDisplayDateTime(txn.date))}</td>
                    <td class="text-nowrap text-muted small">${txn.postedDate ? escapeHtml(formatDisplayDateTime(txn.postedDate)) : "—"}</td>
                    <td class="fw-medium">${escapeHtml(txn.description || "—")}${
                      linkedTransactionIds.has(txn.transactionId)
                        ? ` <span class="badge text-bg-info-subtle text-info-emphasis border border-info-subtle ms-1" title="Linked in self_transfers">Linked Transfer</span>`
                        : ""
                    }</td>
                    <td>
                      ${
                        txn.amountCents > 0
                          ? `<form method="POST" action="/finance/credit-cards/${creditCardId}/transactions/${txn.id}/category" class="d-flex gap-1 m-0">
                              <input
                                name="category"
                                list="expense-categories-list"
                                class="form-control form-control-sm"
                                style="min-width: 120px; max-width: 165px;"
                                value="${escapeHtml(txn.expensePrimaryCategory ?? "")}"
                                placeholder="Uncategorized"
                              />
                              <button type="submit" class="btn btn-outline-secondary btn-sm py-0 px-2" title="Save category">Save</button>
                            </form>`
                          : `<span class="text-muted small">—</span>`
                      }
                    </td>
                    <td class="text-end fw-semibold ${txn.amountCents > 0 ? "text-danger" : "text-success"}">${escapeHtml(formatSignedCurrencyCents(txn.amountCents))}</td>
                    <td class="text-end fw-semibold">${escapeHtml(formatCurrencyCents(txn.runningBalanceCents))}</td>
                    <td class="text-end">
                      <button
                        type="button"
                        class="btn btn-outline-danger btn-sm py-0 px-2"
                        data-on:click="@delete('/finance/credit-cards/${creditCardId}/transactions/${txn.id}')"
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

export const renderCreditCardRecentImportsCard = (
  creditCardId: number,
  imports: ReadonlyArray<CreditCardImportRecord>,
): string => `<div id="credit-card-imports-card" class="card shadow-sm mb-3">
  <div class="card-header bg-white fw-semibold d-flex justify-content-between align-items-center">
    <span>Recent CSV Imports (${imports.length})</span>
  </div>
  ${
    imports.length === 0
      ? `<div class="card-body py-3 text-muted small">No CSV imports recorded for this credit card yet.</div>`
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
                  data-on:click="@delete('/finance/credit-cards/${creditCardId}/imports/${encodeURIComponent(imp.importId)}')"
                >Undo</button>
              </li>`,
            )
            .join("")}
        </ul>`
  }
</div>`;

export const renderCreditCardUploadModal = (
  card: CreditCardSummary,
): string => `<div id="finance-modal-container">
  <div class="hw-modal-backdrop" data-on:click="@get('/finance/modal/close')"></div>
  <div class="modal d-block hw-modal-dialog-wrap" tabindex="-1" role="dialog" aria-modal="true">
    <div class="modal-dialog modal-dialog-centered">
      <div class="modal-content shadow">
        <div class="modal-header">
          <div>
            <h5 class="modal-title mb-0">Upload Credit Card CSV</h5>
            <div class="small text-muted">${escapeHtml(card.issuer)} — ${escapeHtml(card.name)} (&bull;&bull;&bull;&bull; ${escapeHtml(card.lastFourDigits)})</div>
          </div>
          <button type="button" class="btn-close" aria-label="Close" data-on:click="@get('/finance/modal/close')"></button>
        </div>
        <form
          method="POST"
          action="/finance/credit-cards/${card.id}/import-csv"
          enctype="multipart/form-data"
        >
          <div class="modal-body">
            <div class="mb-3">
              <label class="form-label" for="modal-cc-csv-file">CSV File <span class="text-danger">*</span></label>
              <input
                id="modal-cc-csv-file"
                name="file"
                type="file"
                accept=".csv,text/csv"
                class="form-control"
                required
              />
              <div class="form-text">
                Expected header: <code>Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit</code>
              </div>
            </div>
            <div class="mb-3">
              <label class="form-label" for="modal-cc-expected-balance">Current Balance ($) <span class="text-muted small">(optional, for validation)</span></label>
              <input
                id="modal-cc-expected-balance"
                name="expectedBalance"
                class="form-control"
                placeholder="e.g. 245.50"
              />
              <div class="form-text">If provided, verifies that existing + imported transactions sum to this balance.</div>
            </div>
            <div class="form-check mb-0">
              <input type="hidden" name="isCurrentPresent" value="1" />
              <input
                id="modal-cc-csv-is-current"
                name="isCurrent"
                type="checkbox"
                value="true"
                class="form-check-input"
                checked
              />
              <label class="form-check-label small" for="modal-cc-csv-is-current">
                File is current (update credit card sync timestamp)
              </label>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline-secondary" data-on:click="@get('/finance/modal/close')">Cancel</button>
            <button type="submit" class="btn btn-primary">Validate &amp; Review CSV</button>
          </div>
        </form>
      </div>
    </div>
  </div>
</div>`;

export const renderCreditCardSettingsModal = (
  detail: CreditCardDetailData,
): string => {
  const { card, imports, institutions } = detail;
  return `<div id="finance-modal-container">
    <div class="hw-modal-backdrop" data-on:click="@get('/finance/modal/close')"></div>
    <div class="modal d-block hw-modal-dialog-wrap" tabindex="-1" role="dialog" aria-modal="true">
      <div class="modal-dialog modal-dialog-centered modal-lg">
        <div class="modal-content shadow">
          <div class="modal-header">
            <h5 class="modal-title">Credit Card Settings — ${escapeHtml(card.name)}</h5>
            <button type="button" class="btn-close" aria-label="Close" data-on:click="@get('/finance/modal/close')"></button>
          </div>
          <div class="modal-body">
            <div class="card shadow-sm mb-3">
              <div class="card-header bg-white fw-semibold">Set Current Balance</div>
              <form
                class="card-body"
                method="POST"
                action="/finance/credit-cards/${card.id}/reconcile-balance"
              >
                <label class="form-label small" for="reconcile-cc-balance">Actual Current Balance ($)</label>
                <div class="input-group input-group-sm">
                  <input
                    id="reconcile-cc-balance"
                    name="currentBalance"
                    class="form-control"
                    placeholder="e.g. 245.50"
                    required
                  />
                  <button type="submit" class="btn btn-outline-primary">Update</button>
                </div>
                <div class="form-text">
                  De facto balance before first transaction: <strong>${escapeHtml(formatCurrencyCents(card.openingBalanceCents))}</strong>
                </div>
              </form>
            </div>

            <div class="card shadow-sm mb-3">
              <div class="card-header bg-white fw-semibold">Edit Credit Card Details</div>
              <form class="card-body" data-on:submit__prevent="@post('/finance/credit-cards/${card.id}')">
                <div class="row g-3">
                  <div class="col-md-5">
                    <label class="form-label" for="edit-cc-name">Card Name</label>
                    <input id="edit-cc-name" class="form-control form-control-sm" data-bind:edit-cc-name required />
                  </div>
                  <div class="col-md-4">
                    <label class="form-label" for="edit-cc-institution-id">Issuer / Institution</label>
                    <select id="edit-cc-institution-id" class="form-select form-select-sm" data-bind:edit-cc-institution-id required>
                      ${institutions
                        .map(
                          (inst) =>
                            `<option value="${inst.id}"${inst.id === card.institutionId ? " selected" : ""}>${escapeHtml(inst.name)}</option>`,
                        )
                        .join("")}
                    </select>
                  </div>
                  <div class="col-md-3">
                    <label class="form-label" for="edit-cc-last-four">Last 4 Digits</label>
                    <input id="edit-cc-last-four" class="form-control form-control-sm font-monospace" maxlength="4" pattern="[0-9]{4}" data-bind:edit-cc-last-four required />
                  </div>
                </div>
                <div class="mt-3 text-end">
                  <button type="submit" class="btn btn-primary btn-sm">Save Credit Card</button>
                </div>
              </form>
            </div>

            ${renderCreditCardRecentImportsCard(card.id, imports)}

            <div class="card border-danger-subtle shadow-sm">
              <div class="card-body d-flex flex-wrap justify-content-between align-items-center gap-2">
                <div>
                  <h2 class="h6 text-danger fw-semibold mb-0">Delete Credit Card</h2>
                  <div class="small text-muted">Permanently removes this credit card and all of its transaction history.</div>
                </div>
                <form method="POST" action="/finance/credit-cards/${card.id}/delete" class="m-0">
                  <button type="submit" class="btn btn-outline-danger btn-sm">Delete Credit Card</button>
                </form>
              </div>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline-secondary" data-on:click="@get('/finance/modal/close')">Close</button>
          </div>
        </div>
      </div>
    </div>
  </div>`;
};

export const renderCreditCardDetailPage = (params: {
  readonly detail: CreditCardDetailData;
  readonly user: AuthenticatedPrincipal | null;
  readonly alert?: {
    readonly kind: "success" | "danger" | "warning";
    readonly message: string;
  };
  readonly now?: Date;
}): string => {
  const now = params.now ?? new Date();
  const { card, transactions, categories, linkedTransactionIds } =
    params.detail;

  const initialSignals = JSON.stringify({
    editCcName: card.name,
    editCcInstitutionId:
      card.institutionId !== null ? String(card.institutionId) : "",
    editCcLastFour: card.lastFourDigits,
    ccTxnCardId: String(card.id),
    ccTxnDirection: "debit",
    ccTxnAmount: "",
    ccTxnDate: toDateInputToday(now),
    ccTxnPostedDate: "",
    ccTxnDescription: "",
    ccTxnCategory: "",
  });

  return renderLayout({
    title: `${card.name} (${card.issuer})`,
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
      ${renderCreditCardHeaderCard(card, now)}
      ${renderCreditCardTransactionsTable(card.id, transactions, categories, linkedTransactionIds)}
      ${renderEmptyFinanceModal()}
    </div>`,
  });
};

export const renderStagedCreditCardImportWorkspace = (
  review: StagedCreditCardImportReviewData,
  activeDuplicateIndex?: number,
): string => {
  const {
    staging,
    card,
    rows,
    duplicates,
    selfTransfers,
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

  const stageBase = `/finance/credit-cards/${card.id}/imports/stage/${encodeURIComponent(staging.stagingId)}`;

  const balanceStatusBadge =
    bv.expectedBalanceCents === null
      ? `<span class="badge text-bg-secondary">No Expected Balance Provided</span>`
      : bv.isBalanced
        ? `<span class="badge text-bg-success">&#10003; Balance Verified</span>`
        : `<span class="badge text-bg-danger">&#9888; Balance Mismatch (${escapeHtml(formatSignedCurrencyCents(bv.discrepancyCents ?? 0))})</span>`;

  const duplicateSection =
    duplicates.length === 0
      ? `<div class="card shadow-sm mb-4 border-success-subtle">
          <div class="card-body d-flex align-items-center gap-2 text-success-emphasis">
            <span class="badge text-bg-success">&#10003;</span>
            <span>No suspected duplicates found against existing credit card transactions.</span>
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
                        <div class="small text-muted mb-2">${escapeHtml(formatDisplayDateTime(currentDup.row.date))}${currentDup.row.expensePrimaryCategory ? ` &middot; ${escapeHtml(currentDup.row.expensePrimaryCategory)}` : ""}</div>
                        <div class="fs-5 fw-bold ${currentDup.row.amountCents > 0 ? "text-danger" : "text-success"}">${escapeHtml(formatSignedCurrencyCents(currentDup.row.amountCents))}</div>
                      </div>
                    </div>
                    <div class="col-md-6">
                      <div class="border rounded p-3 h-100 bg-light">
                        <div class="small text-uppercase fw-semibold text-muted mb-2">Matching Existing Record(s) (${currentDup.matchingExisting.length})</div>
                        ${currentDup.matchingExisting
                          .map(
                            (ex) => `<div class="mb-2 pb-2 border-bottom">
                              <div class="fw-semibold">${escapeHtml(ex.description || "(No description)")}</div>
                              <div class="small text-muted">${escapeHtml(formatDisplayDateTime(ex.date))}${ex.expensePrimaryCategory ? ` &middot; ${escapeHtml(ex.expensePrimaryCategory)}` : ""}</div>
                              <div class="fw-semibold ${ex.amountCents > 0 ? "text-danger" : "text-success"}">${escapeHtml(formatSignedCurrencyCents(ex.amountCents))}</div>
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
                    <th>Category</th>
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
                        <td class="text-nowrap small">${escapeHtml(formatDisplayDateTime(dup.row.date))}</td>
                        <td class="small">${escapeHtml(dup.row.description || "—")}</td>
                        <td class="small text-muted">${escapeHtml(dup.row.expensePrimaryCategory ?? "—")}</td>
                        <td class="text-end small fw-semibold ${dup.row.amountCents > 0 ? "text-danger" : "text-success"}">${escapeHtml(formatSignedCurrencyCents(dup.row.amountCents))}</td>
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

  const activeSelfTransfers = selfTransfers.filter(
    (item) => item.row.decision !== "drop",
  );
  const selfTransferSection =
    activeSelfTransfers.length === 0
      ? ""
      : `<div class="card shadow-sm mb-4 border-info-subtle">
          <div class="card-header bg-white d-flex flex-wrap justify-content-between align-items-center gap-2">
            <span class="fw-semibold">Matching Bank Transfers (${activeSelfTransfers.length})</span>
            <span class="badge text-bg-info-subtle text-info-emphasis border border-info-subtle">Auto-link via self_transfers</span>
          </div>
          <div class="table-responsive">
            <table class="table table-sm align-middle mb-0">
              <thead class="table-light">
                <tr>
                  <th>CSV Row</th>
                  <th>Date</th>
                  <th>Description</th>
                  <th class="text-end">Amount</th>
                  <th>Matching Bank Debit</th>
                </tr>
              </thead>
              <tbody>
                ${activeSelfTransfers
                  .map(({ row, candidates }) => {
                    const linkCell =
                      candidates.length === 0
                        ? `<span class="text-muted small">No matching bank debit found</span>`
                        : candidates
                            .map((cand) => {
                              const isLinked =
                                row.linkedTransactionId === cand.transactionId;
                              return `<div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-1">
                                <span class="small">
                                  <strong>${escapeHtml(cand.sourceName)}</strong>: ${escapeHtml(cand.description || "(No description)")}
                                  <span class="text-muted font-monospace">(#${cand.transactionId})</span>
                                </span>
                                ${
                                  isLinked
                                    ? `<button
                                        type="button"
                                        class="btn btn-outline-secondary btn-sm py-0 px-2"
                                        data-on:click="@post('${stageBase}/rows/${row.id}/self-transfer')"
                                      >Unlink</button>`
                                    : `<button
                                        type="button"
                                        class="btn btn-outline-info btn-sm py-0 px-2"
                                        data-on:click="@post('${stageBase}/rows/${row.id}/self-transfer?linkedTransactionId=${cand.transactionId}')"
                                      >Link</button>`
                                }
                              </div>`;
                            })
                            .join("");
                    return `<tr>
                      <td class="text-muted small">#${row.csvRowNumber}</td>
                      <td class="text-nowrap small">${escapeHtml(formatDisplayDateTime(row.date))}</td>
                      <td class="small fw-medium">${escapeHtml(row.description || "—")}</td>
                      <td class="text-end small fw-semibold text-success">${escapeHtml(formatSignedCurrencyCents(row.amountCents))}</td>
                      <td>${linkCell}</td>
                    </tr>`;
                  })
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>`;

  const hasValidationErrors = pendingDuplicateCount > 0 || !bv.isBalanced;

  return `<div id="staging-review-workspace">
    <div class="card shadow-sm mb-4${bv.isBalanced ? " border-success-subtle" : " border-danger"}">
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
          </div>
          <div class="col-6 col-md-3">
            <div class="small text-muted">Projected Balance</div>
            <div class="fs-5 fw-bold ${bv.isBalanced ? "text-success" : "text-danger"}">${escapeHtml(formatCurrencyCents(bv.projectedBalanceCents))}</div>
          </div>
          <div class="col-6 col-md-3">
            <div class="small text-muted">Expected Current Balance</div>
            <div class="fs-5 fw-bold">${bv.expectedBalanceCents !== null ? escapeHtml(formatCurrencyCents(bv.expectedBalanceCents)) : "—"}</div>
          </div>
        </div>
        ${
          !bv.isBalanced
            ? `<div class="alert alert-danger mt-3 mb-0 py-2 small" role="alert">
                Projected balance (${escapeHtml(formatCurrencyCents(bv.projectedBalanceCents))}) does not agree with expected Current balance (${escapeHtml(formatCurrencyCents(bv.expectedBalanceCents ?? 0))}); difference: <strong>${escapeHtml(formatSignedCurrencyCents(bv.discrepancyCents ?? 0))}</strong>.
              </div>`
            : ""
        }
        ${
          bv.mismatchedCardNoCount > 0
            ? `<div class="alert alert-warning mt-3 mb-0 py-2 small" role="alert">
                <strong>Card number warning:</strong> ${bv.mismatchedCardNoCount} row(s) have a Card No. that does not match &bull;&bull;&bull;&bull; ${escapeHtml(card.lastFourDigits)}.
              </div>`
            : ""
        }
      </div>
    </div>

    ${duplicateSection}
    ${selfTransferSection}

    <div class="card shadow-sm">
      <div class="card-body d-flex flex-wrap justify-content-between align-items-center gap-3">
        <div class="small text-muted">
          <strong>${rows.length}</strong> staged row(s):
          <strong>${keptRowCount}</strong> to import,
          <strong>${droppedRowCount}</strong> dropped.
        </div>
        <div class="d-flex flex-wrap align-items-center gap-2">
          <form method="POST" action="${stageBase}/cancel" class="m-0">
            <button type="submit" class="btn btn-outline-secondary">Cancel Import</button>
          </form>
          ${
            !hasValidationErrors
              ? `<form method="POST" action="${stageBase}/commit" class="d-flex flex-wrap align-items-center gap-3 m-0">
                  <div class="form-check m-0">
                    <input type="hidden" name="isCurrentPresent" value="1" />
                    <input
                      id="cc-stage-is-current"
                      name="isCurrent"
                      type="checkbox"
                      value="true"
                      class="form-check-input"
                      ${staging.isCurrent ? "checked" : ""}
                    />
                    <label class="form-check-label small" for="cc-stage-is-current">
                      Is current (update sync timestamp)
                    </label>
                  </div>
                  <button type="submit" class="btn btn-primary">Confirm &amp; Import (${keptRowCount} ${keptRowCount === 1 ? "row" : "rows"})</button>
                </form>`
              : `<form method="POST" action="${stageBase}/commit" class="d-flex flex-wrap align-items-center gap-2 m-0">
                  <div class="form-check me-2">
                    <input type="hidden" name="isCurrentPresent" value="1" />
                    <input
                      id="cc-stage-force-is-current"
                      name="isCurrent"
                      type="checkbox"
                      value="true"
                      class="form-check-input"
                      ${staging.isCurrent ? "checked" : ""}
                    />
                    <label class="form-check-label small" for="cc-stage-force-is-current">
                      Is current
                    </label>
                  </div>
                  <div class="form-check me-2">
                    <input
                      id="cc-force-upload"
                      name="forceUpload"
                      type="checkbox"
                      value="true"
                      class="form-check-input"
                      required
                    />
                    <label class="form-check-label small text-danger fw-semibold" for="cc-force-upload">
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

export const renderStagedCreditCardImportReviewPage = (params: {
  readonly review: StagedCreditCardImportReviewData;
  readonly user: AuthenticatedPrincipal | null;
  readonly alert?: {
    readonly kind: "success" | "danger" | "warning";
    readonly message: string;
  };
}): string => {
  const { card, staging } = params.review;
  return renderLayout({
    title: `Review Credit Card CSV Import — ${card.name}`,
    activeNav: "dashboard",
    user: params.user,
    body: `<div>
      <div class="mb-3">
        <a class="text-decoration-none" href="/finance/credit-cards/${card.id}">&larr; Back to ${escapeHtml(card.name)}</a>
      </div>
      <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div>
          <h1 class="h3 mb-1">Review Credit Card CSV Import</h1>
          <p class="text-muted mb-0">
            <strong>${escapeHtml(staging.filename || "Uploaded CSV")}</strong> &rarr; ${escapeHtml(card.issuer)} — ${escapeHtml(card.name)} (&bull;&bull;&bull;&bull; ${escapeHtml(card.lastFourDigits)})
          </p>
        </div>
      </div>
      ${
        params.alert
          ? renderFinanceAlert(params.alert.kind, params.alert.message)
          : renderFinanceAlert("none")
      }
      ${renderStagedCreditCardImportWorkspace(params.review)}
    </div>`,
  });
};
