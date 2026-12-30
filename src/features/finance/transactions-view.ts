import type { AuthenticatedPrincipal } from "../../http/router.js";
import {
  escapeHtml,
  formatCurrencyCents,
  formatDisplayDateTime,
  formatSignedCurrencyCents,
} from "../../views/html.js";
import { renderLayout } from "../../views/layout.js";
import { renderCategoryDatalist } from "./credit-card-views.js";
import type {
  StagedAutoLinkReviewData,
  TransactionDetailModalData,
  UnifiedTransactionGridItem,
  UnifiedTransactionsGridData,
} from "./service.js";
import { renderEmptyFinanceModal, renderFinanceAlert } from "./views.js";

const renderTypeBadge = (
  item: Pick<UnifiedTransactionGridItem, "transactionType" | "sourceType">,
): string => {
  switch (item.transactionType) {
    case "credit":
      return `<span class="badge text-bg-success-subtle text-success-emphasis border border-success-subtle">Credit</span>`;
    case "self-transfer":
      return `<span class="badge text-bg-info-subtle text-info-emphasis border border-info-subtle">Self-Transfer</span>`;
    case "payment":
      return `<span class="badge text-bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">Payment</span>`;
    case "charge":
      return `<span class="badge text-bg-primary-subtle text-primary-emphasis border border-primary-subtle">Charge</span>`;
    case "adjustment":
      return `<span class="badge text-bg-warning-subtle text-warning-emphasis border border-warning-subtle">Adjustment</span>`;
  }
};

/**
 * Normalizes unified-view display amounts to cashflow perspective across both
 * bank accounts and credit cards:
 *   - Expenses / charges / outflows -> negative (red, `-$X.XX`)
 *   - Credits / deposits / payments -> positive (green, `+$X.XX`)
 */
const displaySignedAmountCents = (
  item: Pick<UnifiedTransactionGridItem, "sourceType" | "amountCents">,
): number =>
  item.sourceType === "credit_card" ? -item.amountCents : item.amountCents;

const amountColorClass = (
  item: Pick<UnifiedTransactionGridItem, "sourceType" | "amountCents">,
): string =>
  displaySignedAmountCents(item) >= 0 ? "text-success" : "text-danger";

const renderTypeBucketsCard = (
  items: ReadonlyArray<UnifiedTransactionGridItem>,
): string => {
  let paymentCents = 0;
  let paymentCount = 0;
  let chargeCents = 0;
  let chargeCount = 0;
  let selfTransferCents = 0;
  let selfTransferCount = 0;
  let creditCents = 0;
  let creditCount = 0;

  const categoryTotals = new Map<string, { totalCents: number; count: number }>();

  for (const item of items) {
    const abs = Math.abs(item.amountCents);
    switch (item.transactionType) {
      case "payment":
        paymentCents += abs;
        paymentCount += 1;
        break;
      case "charge":
        chargeCents += abs;
        chargeCount += 1;
        break;
      case "self-transfer":
        selfTransferCents += abs;
        selfTransferCount += 1;
        break;
      case "credit":
        creditCents += abs;
        creditCount += 1;
        break;
    }
    if (item.transactionType === "payment" || item.transactionType === "charge") {
      const label = item.category?.trim() || "Uncategorized";
      const existing = categoryTotals.get(label);
      if (existing) {
        existing.totalCents += abs;
        existing.count += 1;
      } else {
        categoryTotals.set(label, { totalCents: abs, count: 1 });
      }
    }
  }

  const totalExpenditureCents = paymentCents + chargeCents;
  const paymentPct =
    totalExpenditureCents > 0
      ? Math.round((paymentCents / totalExpenditureCents) * 1000) / 10
      : 0;
  const chargePct =
    totalExpenditureCents > 0
      ? Math.round((chargeCents / totalExpenditureCents) * 1000) / 10
      : 0;

  const topCategories = Array.from(categoryTotals.entries())
    .sort((a, b) => b[1].totalCents - a[1].totalCents)
    .slice(0, 8);

  return `<aside class="col-lg-3">
    <div id="txn-type-buckets" class="card shadow-sm mb-3">
      <div class="card-header bg-white fw-semibold">Expenditures by Type</div>
      <div class="card-body">
        <div class="mb-3">
          <div class="small text-muted text-uppercase fw-semibold">Total Expenditures</div>
          <div class="fs-4 fw-bold text-danger summary-value">${escapeHtml(formatCurrencyCents(totalExpenditureCents))}</div>
          <div class="small text-muted">${paymentCount + chargeCount} transaction(s)</div>
        </div>

        <div class="mb-3">
          <div class="d-flex justify-content-between small mb-1">
            <span class="fw-medium">Card Charges (${chargeCount})</span>
            <span class="fw-semibold text-danger">${escapeHtml(formatCurrencyCents(chargeCents))}</span>
          </div>
          <div class="progress mb-2" style="height: 6px;">
            <div class="progress-bar bg-primary" role="progressbar" style="width: ${Math.min(100, chargePct)}%"></div>
          </div>

          <div class="d-flex justify-content-between small mb-1">
            <span class="fw-medium">Bank Payments (${paymentCount})</span>
            <span class="fw-semibold text-danger">${escapeHtml(formatCurrencyCents(paymentCents))}</span>
          </div>
          <div class="progress" style="height: 6px;">
            <div class="progress-bar bg-secondary" role="progressbar" style="width: ${Math.min(100, paymentPct)}%"></div>
          </div>
        </div>

        <hr class="my-3" />

        <div class="small text-muted text-uppercase fw-semibold mb-2">Other Activity</div>
        <div class="d-flex justify-content-between small mb-1">
          <span>Credits (${creditCount})</span>
          <span class="fw-semibold text-success">${escapeHtml(formatCurrencyCents(creditCents))}</span>
        </div>
        <div class="d-flex justify-content-between small">
          <span>Self-Transfers (${selfTransferCount})</span>
          <span class="fw-semibold text-info-emphasis">${escapeHtml(formatCurrencyCents(selfTransferCents))}</span>
        </div>
      </div>
    </div>

    ${
      topCategories.length > 0
        ? `<div class="card shadow-sm">
            <div class="card-header bg-white fw-semibold">By Category</div>
            <ul class="list-group list-group-flush">
              ${topCategories
                .map(
                  ([label, stats]) => `<li class="list-group-item d-flex justify-content-between align-items-center py-2 small">
                    <span class="${label === "Uncategorized" ? "text-muted fst-italic" : "fw-medium"}">${escapeHtml(label)} <span class="text-muted">(${stats.count})</span></span>
                    <span class="fw-semibold">${escapeHtml(formatCurrencyCents(stats.totalCents))}</span>
                  </li>`,
                )
                .join("")}
            </ul>
          </div>`
        : ""
    }
  </aside>`;
};

export const renderTransactionsGridTable = (
  grid: UnifiedTransactionsGridData,
): string => {
  const { items } = grid;
  const mismatchAlert =
    grid.balanceDeltaCents !== 0
      ? `<div class="alert alert-warning py-2 small mb-3" role="alert" data-balance-delta="${grid.balanceDeltaCents}">
          <strong>Balance validation warning:</strong>
          Starting balance (${escapeHtml(formatCurrencyCents(grid.startingBalanceCents))}) + displayed transactions =
          <strong>${escapeHtml(formatCurrencyCents(grid.computedEndingBalanceCents))}</strong>,
          which differs from the post-range balance (<strong>${escapeHtml(formatCurrencyCents(grid.postRangeBalanceCents))}</strong>)
          by <strong>${escapeHtml(formatSignedCurrencyCents(grid.balanceDeltaCents))}</strong>.
        </div>`
      : "";

  return `<div id="transactions-grid">
  ${mismatchAlert}
  <div class="row g-4">
    ${renderTypeBucketsCard(items)}
    <div class="col-lg-9">
      <div class="card shadow-sm">
        <div class="card-header bg-white fw-semibold d-flex flex-wrap justify-content-between align-items-center gap-2">
          <span>All Transactions (${items.length})</span>
          <span class="small text-muted fw-normal">
            Start: <strong>${escapeHtml(formatCurrencyCents(grid.startingBalanceCents))}</strong>
            &rarr; End: <strong>${escapeHtml(formatCurrencyCents(grid.postRangeBalanceCents))}</strong>
          </span>
        </div>
        <div class="table-responsive">
          <table class="table table-hover txn-table mb-0">
            <thead class="table-light">
              <tr>
                <th style="width: 2.25rem;">
                  <input
                    id="txn-select-all"
                    type="checkbox"
                    class="form-check-input"
                    aria-label="Select all visible transactions"
                  />
                </th>
                <th>Date</th>
                <th>Account / Card</th>
                <th>Description</th>
                <th>Type</th>
                <th>Category</th>
                <th class="text-end">Amount</th>
                <th class="text-end">Balance</th>
              </tr>
            </thead>
            <tbody>
              ${
                items.length === 0
                  ? `<tr><td colspan="8" class="text-center text-muted py-4">No transactions found.</td></tr>`
                  : items
                      .map((item) => {
                        const sourceBadge =
                          item.sourceType === "bank"
                            ? `<span class="badge text-bg-primary-subtle text-primary-emphasis border border-primary-subtle me-1">Bank</span>`
                            : `<span class="badge text-bg-info-subtle text-info-emphasis border border-info-subtle me-1">Card</span>`;
                        return `<tr
                          style="cursor: pointer;"
                          data-transaction-id="${item.transactionId}"
                          data-on:click="@get('/finance/transactions/${item.transactionId}/modal')"
                        >
                          <td onclick="event.stopPropagation()">
                            <input
                              type="checkbox"
                              class="form-check-input txn-row-select"
                              value="${item.transactionId}"
                              aria-label="Select transaction"
                            />
                          </td>
                          <td class="text-nowrap">${escapeHtml(formatDisplayDateTime(item.date))}</td>
                          <td class="small">${sourceBadge}${escapeHtml(item.sourceName)}</td>
                          <td class="fw-medium">${escapeHtml(item.description || "—")}</td>
                          <td>${renderTypeBadge(item)}</td>
                          <td class="small">${
                            item.category
                              ? `<span class="badge text-bg-light border text-dark">${escapeHtml(item.category)}</span>`
                              : `<span class="text-muted">—</span>`
                          }</td>
                          <td class="text-end fw-semibold ${amountColorClass(item)}">${escapeHtml(formatSignedCurrencyCents(displaySignedAmountCents(item)))}</td>
                          <td class="text-end fw-semibold">${escapeHtml(formatCurrencyCents(item.runningBalanceCents))}</td>
                        </tr>`;
                      })
                      .join("")
              }
            </tbody>
          </table>
        </div>
      </div>
    </div>
  </div>
</div>`;
};

export const renderTransactionsPage = (params: {
  readonly grid: UnifiedTransactionsGridData;
  readonly search?: string;
  readonly from?: string;
  readonly to?: string;
  readonly alert?: {
    readonly kind: "success" | "danger" | "warning";
    readonly message: string;
  };
  readonly user: AuthenticatedPrincipal | null;
}): string => {
  const from = params.from ?? "";
  const to = params.to ?? "";
  const hasDateRange = from.length > 0 || to.length > 0;
  const initialSignals = JSON.stringify({
    txnGridSearch: params.search ?? "",
    txnGridFrom: from,
    txnGridTo: to,
    selectedTxnIds: "",
    bulkCategory: "",
    modalTxnType: "",
    modalTxnCategory: "",
    modalLinkedTxnId: "",
    modalTransferDesc: "",
  });

  return renderLayout({
    title: "Transactions",
    activeNav: "transactions",
    user: params.user,
    body: `<div id="transactions-page-root" data-signals='${escapeHtml(initialSignals)}'>
      <input type="hidden" id="selected-txn-ids-input" data-bind:selected-txn-ids />
      <div class="d-flex flex-wrap justify-content-between align-items-center gap-3 mb-3">
        <div>
          <h1 class="h3 mb-1">Transactions</h1>
          ${
            hasDateRange
              ? `<div class="d-flex flex-wrap align-items-center gap-2 small">
                  <span class="badge text-bg-primary-subtle text-primary-emphasis border border-primary-subtle">
                    Date range: ${from ? escapeHtml(formatDisplayDateTime(from)) : "Any"} &ndash; ${to ? escapeHtml(formatDisplayDateTime(to)) : "Any"}
                  </span>
                  <a class="text-decoration-none" href="/finance/transactions">Clear date filter</a>
                </div>`
              : `<p class="text-muted mb-0">Unified ledger across all bank accounts and credit cards.</p>`
          }
        </div>
        <div class="d-flex flex-wrap align-items-center gap-2">
          <div class="dropdown hw-dropdown">
            <button
              type="button"
              class="btn btn-outline-primary btn-sm dropdown-toggle"
              aria-haspopup="true"
              title="Apply an action to selected transactions"
            >Actions</button>
            <div class="dropdown-menu shadow-sm">
              <button
                type="button"
                class="dropdown-item"
                data-on:click="@get('/finance/transactions/modal/bulk-categorize')"
              >Categorize</button>
            </div>
          </div>
          <form method="POST" action="/finance/transactions/auto-link/stage" class="m-0">
            <button type="submit" class="btn btn-outline-info btn-sm">Auto-link self-transfers</button>
          </form>
          <button
            type="button"
            class="btn btn-outline-danger btn-sm"
            data-on:click="@get('/finance/transactions/modal/bulk-delete')"
          >Bulk Delete by File</button>
          <a class="btn btn-outline-secondary btn-sm" href="/finance">&larr; Back to Dashboard</a>
        </div>
      </div>

      ${
        params.alert
          ? renderFinanceAlert(params.alert.kind, params.alert.message)
          : renderFinanceAlert("none")
      }

      <div class="card shadow-sm mb-3">
        <div class="card-body py-3">
          <label class="form-label small fw-semibold mb-1" for="txn-grid-search">Filter Transactions</label>
          <input
            id="txn-grid-search"
            type="search"
            class="form-control form-control-sm"
            placeholder="Search by description, account/card, category, type, or transaction ID"
            data-bind:txn-grid-search
            data-on:input__debounce.250ms="@get('/finance/transactions/grid')"
          />
        </div>
      </div>

      ${renderTransactionsGridTable(params.grid)}
      ${renderEmptyFinanceModal()}
    </div>
    <script>
      (() => {
        const root = document.getElementById("transactions-page-root");
        const hiddenInput = document.getElementById("selected-txn-ids-input");
        if (!root || !hiddenInput || root.dataset.selectBound === "1") return;
        root.dataset.selectBound = "1";
        const syncSelection = () => {
          const checked = Array.from(root.querySelectorAll("input.txn-row-select:checked"))
            .map((el) => el.value)
            .filter(Boolean);
          hiddenInput.value = checked.join(",");
          hiddenInput.dispatchEvent(new Event("input", { bubbles: true }));
          const allBoxes = root.querySelectorAll("input.txn-row-select");
          const selectAll = root.querySelector("#txn-select-all");
          if (selectAll) {
            selectAll.checked = allBoxes.length > 0 && checked.length === allBoxes.length;
            selectAll.indeterminate = checked.length > 0 && checked.length < allBoxes.length;
          }
        };
        root.addEventListener("change", (e) => {
          const target = e.target;
          if (!target) return;
          if (target.id === "txn-select-all") {
            for (const cb of root.querySelectorAll("input.txn-row-select")) {
              cb.checked = target.checked;
            }
            syncSelection();
          } else if (target.classList && target.classList.contains("txn-row-select")) {
            syncSelection();
          }
        });
      })();
    </script>`,
  });
};

export const renderTransactionDetailModal = (params: {
  readonly detail: TransactionDetailModalData;
  readonly editMode: boolean;
  readonly savedNotice?: string;
}): string => {
  const { item, linkedTransfer, linkedCounterpart, candidates, categories } =
    params.detail;
  const { editMode } = params;

  const sourceHref =
    item.sourceType === "bank"
      ? `/finance/accounts/${item.sourceId}`
      : `/finance/credit-cards/${item.sourceId}`;

  // Merge current linkedCounterpart (if any) with candidate matches so it's always selectable in the dropdown
  const linkOptions = [...candidates];
  if (
    linkedCounterpart &&
    !linkOptions.some((c) => c.transactionId === linkedCounterpart.transactionId)
  ) {
    linkOptions.unshift(linkedCounterpart);
  }

  const canLinkCounter =
    item.sourceType === "bank" || item.amountCents < 0;

  return `<div id="finance-modal-container">
    <div class="hw-modal-backdrop" data-on:click="@get('/finance/modal/close')"></div>
    <div class="modal d-block hw-modal-dialog-wrap" tabindex="-1" role="dialog" aria-modal="true" data-edit-mode="${editMode ? "true" : "false"}">
      <div class="modal-dialog modal-dialog-centered modal-lg">
        <div class="modal-content shadow">
          <div class="modal-header">
            <div class="d-flex align-items-center gap-2">
              <h5 class="modal-title mb-0">Transaction #${item.transactionId}</h5>
              ${editMode ? `<span class="badge text-bg-warning text-dark">Edit Mode</span>` : `<span class="badge text-bg-light border text-secondary">Read-Only</span>`}
            </div>
            <button type="button" class="btn-close" aria-label="Close" data-on:click="@get('/finance/modal/close')"></button>
          </div>

          ${
            editMode
              ? `<form data-on:submit__prevent="@post('/finance/transactions/${item.transactionId}')">`
              : `<div>`
          }
            <div class="modal-body">
              ${
                params.savedNotice
                  ? `<div class="alert alert-success py-2 small" role="alert">${escapeHtml(params.savedNotice)}</div>`
                  : ""
              }
              ${renderCategoryDatalist(categories)}

              <div class="row g-3 mb-3">
                <div class="col-md-6">
                  <div class="small text-muted">Account / Credit Card</div>
                  <div class="fw-semibold">
                    <a class="text-decoration-none" href="${sourceHref}">${escapeHtml(item.sourceName)}</a>
                  </div>
                </div>
                <div class="col-md-3">
                  <div class="small text-muted">Date</div>
                  <div class="fw-semibold">${escapeHtml(formatDisplayDateTime(item.date))}</div>
                  ${
                    item.postedDate
                      ? `<div class="small text-muted">Posted: ${escapeHtml(formatDisplayDateTime(item.postedDate))}</div>`
                      : ""
                  }
                </div>
                <div class="col-md-3 text-md-end">
                  <div class="small text-muted">Amount</div>
                  <div class="fs-5 fw-bold ${amountColorClass(item)}">${escapeHtml(formatSignedCurrencyCents(displaySignedAmountCents(item)))}</div>
                </div>
              </div>

              <div class="mb-3">
                <div class="small text-muted">Description</div>
                <div class="fw-medium">${escapeHtml(item.description || "—")}</div>
                <div class="small text-muted mt-1">
                  Datasource: <span class="font-monospace">${escapeHtml(item.datasource)}</span>
                </div>
                ${
                  item.notes
                    ? `<div class="small text-muted mt-1">Notes: ${escapeHtml(item.notes)}</div>`
                    : ""
                }
              </div>

              <hr class="my-3" />

              <div class="row g-3 mb-3">
                <div class="col-md-6">
                  <label class="form-label small text-muted mb-1" for="modal-txn-type">Transaction Type</label>
                  ${
                    editMode && item.canEditType
                      ? item.amountCents > 0
                        ? `<select id="modal-txn-type" class="form-select form-select-sm" data-bind:modal-txn-type>
                            <option value="credit"${item.transactionType === "credit" ? " selected" : ""}>Credit</option>
                            <option value="self-transfer"${item.transactionType === "self-transfer" ? " selected" : ""}>Self-Transfer</option>
                          </select>`
                        : `<select id="modal-txn-type" class="form-select form-select-sm" data-bind:modal-txn-type>
                            <option value="payment"${item.transactionType === "payment" ? " selected" : ""}>Payment (Expense)</option>
                            <option value="self-transfer"${item.transactionType === "self-transfer" ? " selected" : ""}>Self-Transfer (Excluded from expenses)</option>
                          </select>`
                      : `<div>${renderTypeBadge(item)}</div>`
                  }
                </div>
                <div class="col-md-6">
                  <label class="form-label small text-muted mb-1" for="modal-txn-category">Expense Primary Category</label>
                  ${
                    editMode && item.canEditCategory
                      ? `<input
                          id="modal-txn-category"
                          class="form-control form-control-sm"
                          list="expense-categories-list"
                          data-bind:modal-txn-category
                          placeholder="Uncategorized"
                        />`
                      : `<div>${
                          item.category
                            ? `<span class="badge text-bg-light border text-dark">${escapeHtml(item.category)}</span>`
                            : `<span class="text-muted small">${item.canEditCategory ? "Uncategorized" : "— (Always null for credits)"}</span>`
                        }</div>`
                  }
                </div>
              </div>

              <div class="card bg-light border">
                <div class="card-body py-3">
                  <div class="small fw-semibold text-uppercase text-muted mb-2">Counter Transaction Link (<code>self_transfers</code>)</div>
                  ${
                    !editMode
                      ? linkedCounterpart
                        ? `<div class="d-flex flex-wrap justify-content-between align-items-center gap-2">
                            <div>
                              <span class="badge text-bg-info-subtle text-info-emphasis border border-info-subtle me-1">Linked</span>
                              <strong>#${linkedCounterpart.transactionId}</strong> &middot;
                              ${escapeHtml(linkedCounterpart.sourceName)} &middot;
                              ${escapeHtml(formatDisplayDateTime(linkedCounterpart.date))}
                              <div class="small text-muted mt-1">
                                ${escapeHtml(linkedCounterpart.description || "(No description)")} (${escapeHtml(formatSignedCurrencyCents(displaySignedAmountCents(linkedCounterpart)))}) ${
                                  linkedTransfer?.description
                                    ? `&middot; Transfer note: "${escapeHtml(linkedTransfer.description)}"`
                                    : ""
                                }
                              </div>
                            </div>
                          </div>`
                        : `<div class="small text-muted">
                            Not linked to a counter transaction.${
                              candidates.length > 0
                                ? ` <strong>${candidates.length}</strong> matching counter transaction(s) found — click <strong>Edit</strong> to link.`
                                : ""
                            }
                          </div>`
                      : canLinkCounter
                        ? `<div class="mb-2">
                            <label class="form-label small mb-1" for="modal-linked-txn">Link with Counter Transaction (matching amount within &plusmn;3 days)</label>
                            <select id="modal-linked-txn" class="form-select form-select-sm" data-bind:modal-linked-txn-id>
                              <option value="">— Not linked —</option>
                              ${linkOptions
                                .map(
                                  (c) =>
                                    `<option value="${c.transactionId}"${item.linkedTransactionId === c.transactionId ? " selected" : ""}>#${c.transactionId} · ${escapeHtml(c.date)} · ${escapeHtml(c.sourceName)} · ${escapeHtml(c.description || "(No description)")} (${escapeHtml(formatSignedCurrencyCents(displaySignedAmountCents(c)))})</option>`,
                                )
                                .join("")}
                            </select>
                            ${
                              linkOptions.length === 0
                                ? `<div class="form-text">No matching counter transactions found within &plusmn;3 days for this amount.</div>`
                                : ""
                            }
                          </div>
                          <div>
                            <label class="form-label small mb-1" for="modal-transfer-desc">Transfer Description <span class="text-muted">(defaults to "from" transaction description)</span></label>
                            <input
                              id="modal-transfer-desc"
                              class="form-control form-control-sm"
                              data-bind:modal-transfer-desc
                              placeholder="${escapeHtml(item.description || "Optional transfer description")}"
                            />
                          </div>`
                        : `<div class="small text-muted">Credit card charges cannot be linked as self-transfers (money can only be transferred to a credit card).</div>`
                  }
                </div>
              </div>
            </div>

            <div class="modal-footer">
              ${
                !editMode
                  ? `<button type="button" class="btn btn-outline-secondary" data-on:click="@get('/finance/modal/close')">Close</button>
                     <button type="button" class="btn btn-primary" data-on:click="@get('/finance/transactions/${item.transactionId}/modal?edit=true')">Edit</button>`
                  : `<button type="button" class="btn btn-outline-secondary" data-on:click="@get('/finance/transactions/${item.transactionId}/modal')">Cancel</button>
                     <button type="submit" class="btn btn-primary">Save Changes</button>`
              }
            </div>
          ${editMode ? `</form>` : `</div>`}
        </div>
      </div>
    </div>
  </div>`;
};

const renderAutoLinkStepModal = (
  review: StagedAutoLinkReviewData,
  stepIndex: number,
): string => {
  const pair = review.pairs[stepIndex];
  if (!pair) return "";
  const stageBase = `/finance/transactions/auto-link/stage/${encodeURIComponent(review.stagingId)}`;
  const total = review.pairs.length;
  const isLast = stepIndex >= total - 1;
  const diffLabel =
    pair.dateDiffDays === 0 ? "Same day" : `${pair.dateDiffDays} day(s) apart`;

  return `<div id="auto-link-step-modal" data-step-index="${stepIndex}">
    <div class="hw-modal-backdrop" data-on:click="@get('${stageBase}/step?summary=1')"></div>
    <div class="modal d-block hw-modal-dialog-wrap" tabindex="-1" role="dialog" aria-modal="true">
      <div class="modal-dialog modal-dialog-centered modal-lg">
        <div class="modal-content shadow">
          <div class="modal-header">
            <div class="d-flex flex-wrap align-items-center gap-2">
              <span class="badge text-bg-info text-dark">Suggested Self-Transfer ${stepIndex + 1} of ${total}</span>
              <span class="badge text-bg-light border text-secondary">${escapeHtml(diffLabel)}</span>
              ${
                pair.vetoed
                  ? `<span class="badge text-bg-secondary">Currently Vetoed</span>`
                  : `<span class="badge text-bg-success">Currently Approved</span>`
              }
            </div>
            <button type="button" class="btn-close" aria-label="Close to summary" data-on:click="@get('${stageBase}/step?summary=1')"></button>
          </div>
          <div class="modal-body">
            <div class="text-center mb-3">
              <div class="small text-muted text-uppercase fw-semibold">Transfer Amount</div>
              <div class="fs-3 fw-bold">${escapeHtml(formatSignedCurrencyCents(Math.abs(pair.from.amountCents)))}</div>
            </div>
            <div class="row g-3">
              <div class="col-md-6">
                <div class="border rounded p-3 h-100 bg-light">
                  <div class="small text-uppercase fw-semibold text-muted mb-2">From (Bank Debit)</div>
                  <div class="fw-semibold">${escapeHtml(pair.from.description || "(No description)")}</div>
                  <div class="small text-muted mt-1">${escapeHtml(pair.from.sourceName)}</div>
                  <div class="small text-muted">${escapeHtml(formatDisplayDateTime(pair.from.date))} &middot; <span class="font-monospace">#${pair.from.transactionId}</span></div>
                  <div class="fw-bold text-danger mt-2">${escapeHtml(formatSignedCurrencyCents(pair.from.amountCents))}</div>
                </div>
              </div>
              <div class="col-md-6">
                <div class="border rounded p-3 h-100 bg-light">
                  <div class="small text-uppercase fw-semibold text-muted mb-2">To (Credit / Card Payment)</div>
                  <div class="fw-semibold">${escapeHtml(pair.to.description || "(No description)")}</div>
                  <div class="small text-muted mt-1">${escapeHtml(pair.to.sourceName)}</div>
                  <div class="small text-muted">${escapeHtml(formatDisplayDateTime(pair.to.date))} &middot; <span class="font-monospace">#${pair.to.transactionId}</span></div>
                  <div class="fw-bold text-success mt-2">${escapeHtml(formatSignedCurrencyCents(displaySignedAmountCents(pair.to)))}</div>
                </div>
              </div>
            </div>
          </div>
          <div class="modal-footer d-flex flex-wrap justify-content-between gap-2">
            <div class="d-flex gap-2">
              <button
                type="button"
                class="btn btn-outline-secondary"
                ${stepIndex <= 0 ? "disabled" : ""}
                data-on:click="@get('${stageBase}/step?step=${Math.max(0, stepIndex - 1)}')"
              >&larr; Prev</button>
              <button
                type="button"
                class="btn btn-outline-secondary"
                data-on:click="@get('${stageBase}/step?summary=1')"
              >View Summary</button>
            </div>
            <div class="d-flex gap-2">
              <button
                type="button"
                class="btn btn-outline-danger"
                data-on:click="@post('${stageBase}/rows/${pair.id}/veto?vetoed=true&step=${stepIndex}&advance=1')"
              >${isLast ? "Veto &amp; Finish" : "Veto &amp; Next &rarr;"}</button>
              <button
                type="button"
                class="btn btn-success"
                data-on:click="@post('${stageBase}/rows/${pair.id}/veto?vetoed=false&step=${stepIndex}&advance=1')"
              >${isLast ? "Approve Link &amp; Finish" : "Approve Link &amp; Next &rarr;"}</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>`;
};

export const renderAutoLinkWorkspace = (
  review: StagedAutoLinkReviewData,
  activeStepIndex: number | null = null,
): string => {
  const stageBase = `/finance/transactions/auto-link/stage/${encodeURIComponent(review.stagingId)}`;

  return `<div id="auto-link-workspace">
    <div class="card shadow-sm mb-4">
      <div class="card-header bg-white d-flex flex-wrap justify-content-between align-items-center gap-2">
        <span class="fw-semibold">Candidate Self-Transfer Pairs (${review.pairs.length})</span>
        <div class="d-flex flex-wrap align-items-center gap-2">
          <span class="badge text-bg-success">${review.approvedCount} approved</span>
          ${
            review.vetoedCount > 0
              ? `<span class="badge text-bg-secondary">${review.vetoedCount} vetoed</span>`
              : ""
          }
          ${
            review.pairs.length > 0
              ? `<button type="button" class="btn btn-outline-primary btn-sm py-0 px-2" data-on:click="@get('${stageBase}/step?step=0')">Step Through (${review.pairs.length})</button>`
              : ""
          }
        </div>
      </div>
      <div class="table-responsive">
        <table class="table align-middle mb-0">
          <thead class="table-light">
            <tr>
              <th>From (Bank Debit)</th>
              <th>To (Credit / Card Payment)</th>
              <th>Date Diff</th>
              <th class="text-end">Amount</th>
              <th>Status</th>
              <th class="text-end">Action</th>
            </tr>
          </thead>
          <tbody>
            ${
              review.pairs.length === 0
                ? `<tr><td colspan="6" class="text-center text-muted py-4">No unlinked matching pairs found.</td></tr>`
                : review.pairs
                    .map((pair) => {
                      const rowClass = pair.vetoed
                        ? "table-secondary text-muted"
                        : "";
                      const diffLabel =
                        pair.dateDiffDays === 0
                          ? "Same day"
                          : `${pair.dateDiffDays}d apart`;
                      return `<tr class="${rowClass}" data-pair-id="${pair.id}" data-vetoed="${pair.vetoed ? "true" : "false"}">
                        <td>
                          <div class="fw-semibold small${pair.vetoed ? " text-decoration-line-through" : ""}">${escapeHtml(pair.from.description || "(No description)")}</div>
                          <div class="text-muted small">
                            <span class="font-monospace">#${pair.from.transactionId}</span> &middot;
                            ${escapeHtml(pair.from.sourceName)} &middot;
                            ${escapeHtml(formatDisplayDateTime(pair.from.date))}
                          </div>
                        </td>
                        <td>
                          <div class="fw-semibold small${pair.vetoed ? " text-decoration-line-through" : ""}">${escapeHtml(pair.to.description || "(No description)")}</div>
                          <div class="text-muted small">
                            <span class="font-monospace">#${pair.to.transactionId}</span> &middot;
                            ${escapeHtml(pair.to.sourceName)} &middot;
                            ${escapeHtml(formatDisplayDateTime(pair.to.date))}
                          </div>
                        </td>
                        <td class="text-nowrap small">${escapeHtml(diffLabel)}</td>
                        <td class="text-end fw-semibold text-nowrap">${escapeHtml(formatSignedCurrencyCents(Math.abs(pair.from.amountCents)))}</td>
                        <td>
                          ${
                            pair.vetoed
                              ? `<span class="badge text-bg-secondary">Vetoed</span>`
                              : `<span class="badge text-bg-success">Will Link</span>`
                          }
                        </td>
                        <td class="text-end">
                          ${
                            pair.vetoed
                              ? `<button
                                  type="button"
                                  class="btn btn-outline-success btn-sm py-0 px-2"
                                  data-on:click="@post('${stageBase}/rows/${pair.id}/veto?vetoed=false')"
                                >Restore</button>`
                              : `<button
                                  type="button"
                                  class="btn btn-outline-danger btn-sm py-0 px-2"
                                  data-on:click="@post('${stageBase}/rows/${pair.id}/veto?vetoed=true')"
                                >Veto</button>`
                          }
                        </td>
                      </tr>`;
                    })
                    .join("")
            }
          </tbody>
        </table>
      </div>
    </div>

    <div class="card shadow-sm">
      <div class="card-body d-flex flex-wrap justify-content-between align-items-center gap-3">
        <div class="small text-muted">
          Approving will link <strong>${review.approvedCount}</strong> pair(s) in <code>self_transfers</code> and mark each source bank debit as <code>self-transfer</code> (excluded from expenses).
        </div>
        <div class="d-flex gap-2">
          <form method="POST" action="${stageBase}/cancel" class="m-0">
            <button type="submit" class="btn btn-outline-secondary">Cancel</button>
          </form>
          <form method="POST" action="${stageBase}/commit" class="m-0">
            <button
              type="submit"
              class="btn btn-primary"
            >${
              review.approvedCount === 0
                ? `Finish (0 linked${review.vetoedCount > 0 ? `, ${review.vetoedCount} vetoed` : ""})`
                : `Confirm &amp; Link (${review.approvedCount} ${review.approvedCount === 1 ? "pair" : "pairs"})`
            }</button>
          </form>
        </div>
      </div>
    </div>
    ${
      activeStepIndex !== null &&
      activeStepIndex >= 0 &&
      activeStepIndex < review.pairs.length
        ? renderAutoLinkStepModal(review, activeStepIndex)
        : ""
    }
  </div>`;
};

export const renderAutoLinkReviewPage = (params: {
  readonly review: StagedAutoLinkReviewData;
  readonly user: AuthenticatedPrincipal | null;
  readonly activeStepIndex?: number | null;
  readonly alert?: {
    readonly kind: "success" | "danger" | "warning";
    readonly message: string;
  };
}): string =>
  renderLayout({
    title: "Review Auto-Link Self-Transfers",
    activeNav: "transactions",
    user: params.user,
    body: `<div>
      <div class="mb-3">
        <a class="text-decoration-none" href="/finance/transactions">&larr; Back to Transactions</a>
      </div>
      <div class="mb-3">
        <h1 class="h3 mb-1">Review Auto-Link Self-Transfers</h1>
        <p class="text-muted mb-0">
          Review unlinked transactions matched by exact amount within &plusmn;3 days. Veto any pair you do not want linked before confirming.
        </p>
      </div>
      ${
        params.alert
          ? renderFinanceAlert(params.alert.kind, params.alert.message)
          : renderFinanceAlert("none")
      }
      ${renderAutoLinkWorkspace(params.review, params.activeStepIndex ?? null)}
    </div>`,
  });

export const renderBulkDeleteByFileModal = (
  files: ReadonlyArray<{ readonly filename: string; readonly count: number }>,
): string => `<div id="finance-modal-container">
  <div class="hw-modal-backdrop" data-on:click="@get('/finance/modal/close')"></div>
  <div class="modal d-block hw-modal-dialog-wrap" tabindex="-1" role="dialog" aria-modal="true">
    <div class="modal-dialog modal-dialog-centered">
      <div class="modal-content shadow">
        <div class="modal-header">
          <h5 class="modal-title text-danger">Bulk Delete Transactions by File</h5>
          <button type="button" class="btn-close" aria-label="Close" data-on:click="@get('/finance/modal/close')"></button>
        </div>
        ${
          files.length === 0
            ? `<div class="modal-body">
                <p class="text-muted mb-0">No file-imported transactions found in the database.</p>
              </div>
              <div class="modal-footer">
                <button type="button" class="btn btn-outline-secondary" data-on:click="@get('/finance/modal/close')">Close</button>
              </div>`
            : `<form method="POST" action="/finance/transactions/bulk-delete-by-file">
                <div class="modal-body">
                  <div class="alert alert-danger py-2 small" role="alert">
                    <strong>Warning:</strong> This permanently deletes all bank and credit card transactions imported from the selected file across all accounts (and any associated self-transfer links).
                  </div>
                  <div class="mb-0">
                    <label class="form-label" for="bulk-delete-filename">Imported File <span class="text-danger">*</span></label>
                    <select id="bulk-delete-filename" name="filename" class="form-select" required>
                      <option value="" disabled selected>— Select a file —</option>
                      ${files
                        .map(
                          (f) =>
                            `<option value="${escapeHtml(f.filename)}">${escapeHtml(f.filename)} (${f.count} ${f.count === 1 ? "transaction" : "transactions"})</option>`,
                        )
                        .join("")}
                    </select>
                  </div>
                </div>
                <div class="modal-footer">
                  <button type="button" class="btn btn-outline-secondary" data-on:click="@get('/finance/modal/close')">Cancel</button>
                  <button type="submit" class="btn btn-danger">Delete All Transactions from File</button>
                </div>
              </form>`
        }
      </div>
    </div>
  </div>
</div>`;

export const renderBulkCategorizeModal = (params: {
  readonly selectedCount: number;
  readonly categories: ReadonlyArray<string>;
}): string => `<div id="finance-modal-container">
  <div class="hw-modal-backdrop" data-on:click="@get('/finance/modal/close')"></div>
  <div class="modal d-block hw-modal-dialog-wrap" tabindex="-1" role="dialog" aria-modal="true">
    <div class="modal-dialog modal-dialog-centered">
      <div class="modal-content shadow">
        <div class="modal-header">
          <h5 class="modal-title">Categorize ${params.selectedCount} ${params.selectedCount === 1 ? "Transaction" : "Transactions"}</h5>
          <button type="button" class="btn-close" aria-label="Close" data-on:click="@get('/finance/modal/close')"></button>
        </div>
        <form data-on:submit__prevent="@post('/finance/transactions/bulk-categorize')">
          <div class="modal-body">
            ${renderCategoryDatalist(params.categories)}
            <div class="mb-0">
              <label class="form-label" for="bulk-category-input" title="Credits always remain uncategorized; leave blank to clear category">
                Expense Primary Category
              </label>
              <input
                id="bulk-category-input"
                class="form-control"
                list="expense-categories-list"
                data-bind:bulk-category
                placeholder="e.g. Groceries, Travel, Dining (blank to clear)"
                autofocus
              />
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline-secondary" data-on:click="@get('/finance/modal/close')">Cancel</button>
            <button type="submit" class="btn btn-primary">Apply</button>
          </div>
        </form>
      </div>
    </div>
  </div>
</div>`;
