import type { AuthenticatedPrincipal } from "../../http/router.js";
import {
  escapeHtml,
  formatCurrencyCents,
  formatDisplayDateTime,
} from "../../views/html.js";
import { renderLayout } from "../../views/layout.js";
import {
  buildExpensesReportUrl,
  type ExpensesReportData,
  PRICE_BUCKETS,
  UNCATEGORIZED_FILTER_VALUE,
  type WeeklyExpensesVsBalanceSeries,
} from "./expenses.js";

const formatCompactDollars = (cents: number): string => {
  const dollars = cents / 100;
  const abs = Math.abs(dollars);
  const sign = dollars < 0 ? "-" : "";
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 10_000) return `${sign}$${Math.round(abs / 1_000)}k`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(1)}k`;
  return `${sign}$${Math.round(abs)}`;
};

const formatShortAxisDate = (ymd: string): string => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!match) return ymd;
  const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
  }).format(d);
};

export const renderExpensesVsBalanceCard = (
  series: WeeklyExpensesVsBalanceSeries,
): string => {
  const width = 920;
  const height = 270;
  const padLeft = 64;
  const padRight = 68;
  const padTop = 18;
  const padBottom = 38;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const count = series.points.length;
  const expMax = Math.max(series.maxExpenseCents, 10000); // at least $100 scale
  const balMinRaw = Math.min(series.minBankBalanceCents, 0);
  const balMaxRaw = Math.max(series.maxBankBalanceCents, 10000);
  const balSpan = Math.max(balMaxRaw - balMinRaw, 10000);
  const balMin = balMinRaw;
  const balMax = balMinRaw + balSpan;

  const stepX = count > 0 ? plotW / count : plotW;
  const barW = Math.max(3, Math.min(14, stepX * 0.62));

  const yForExpense = (cents: number): number =>
    padTop + plotH - (Math.max(0, cents) / expMax) * plotH;
  const yForBalance = (cents: number): number =>
    padTop + plotH - ((cents - balMin) / (balMax - balMin)) * plotH;
  const xCenter = (idx: number): number => padLeft + (idx + 0.5) * stepX;

  const gridRatios = [0, 0.25, 0.5, 0.75, 1];
  const gridLines = gridRatios
    .map((r) => {
      const y = padTop + plotH * (1 - r);
      const expLabel = formatCompactDollars(Math.round(expMax * r));
      const balLabel = formatCompactDollars(
        Math.round(balMin + (balMax - balMin) * r),
      );
      return `<line x1="${padLeft}" y1="${y.toFixed(1)}" x2="${width - padRight}" y2="${y.toFixed(1)}" stroke="#e9ecef" stroke-width="1" />
        <text x="${padLeft - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#c92a2a">${escapeHtml(expLabel)}</text>
        <text x="${width - padRight + 8}" y="${(y + 4).toFixed(1)}" text-anchor="start" font-size="11" fill="#1864ab">${escapeHtml(balLabel)}</text>`;
    })
    .join("");

  const bars = series.points
    .map((pt, idx) => {
      const cx = xCenter(idx);
      const y = yForExpense(pt.expenseCents);
      const h = Math.max(0, padTop + plotH - y);
      const tooltip = `Week ${pt.weekStart} to ${pt.weekEnd}\nExpenses: ${formatCurrencyCents(pt.expenseCents)}\nBank Balance: ${formatCurrencyCents(pt.bankBalanceCents)}`;
      return `<rect x="${(cx - barW / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="2" fill="#fa5252" fill-opacity="0.72">
        <title>${escapeHtml(tooltip)}</title>
      </rect>`;
    })
    .join("");

  const lineCoords = series.points
    .map((pt, idx) => `${xCenter(idx).toFixed(1)},${yForBalance(pt.bankBalanceCents).toFixed(1)}`)
    .join(" ");

  const balanceDots = series.points
    .map((pt, idx) => {
      const cx = xCenter(idx);
      const cy = yForBalance(pt.bankBalanceCents);
      const tooltip = `As of ${pt.weekEnd}\nBank Balance: ${formatCurrencyCents(pt.bankBalanceCents)}\nWeekly Expenses: ${formatCurrencyCents(pt.expenseCents)}`;
      return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="2.6" fill="#1971c2">
        <title>${escapeHtml(tooltip)}</title>
      </circle>`;
    })
    .join("");

  // Show ~6 evenly spaced X-axis date labels
  const tickIndices = new Set<number>();
  if (count > 0) {
    tickIndices.add(0);
    tickIndices.add(count - 1);
    const desiredTicks = 6;
    for (let t = 1; t < desiredTicks - 1; t += 1) {
      tickIndices.add(Math.round((t * (count - 1)) / (desiredTicks - 1)));
    }
  }
  const xTicks = Array.from(tickIndices)
    .sort((a, b) => a - b)
    .map((idx) => {
      const pt = series.points[idx]!;
      const cx = xCenter(idx);
      return `<text x="${cx.toFixed(1)}" y="${height - 12}" text-anchor="middle" font-size="11" fill="#6c757d">${escapeHtml(formatShortAxisDate(pt.weekEnd))}</text>`;
    })
    .join("");

  const hoverZones = series.points
    .map((pt, idx) => {
      const x = padLeft + idx * stepX;
      const href = `/finance/transactions?from=${encodeURIComponent(pt.weekStart)}&to=${encodeURIComponent(pt.weekEnd)}`;
      const rangeLabel = `${formatShortAxisDate(pt.weekStart)} – ${formatDisplayDateTime(pt.weekEnd)}`;
      const expStr = formatCurrencyCents(pt.expenseCents);
      const balStr = formatCurrencyCents(pt.bankBalanceCents);
      const tooltip = `Week ${pt.weekStart} to ${pt.weekEnd}\nExpenses: ${expStr}\nBank Balance: ${balStr}\nClick to view transactions`;
      return `<a href="${escapeHtml(href)}" class="hw-chart-week-link" data-week-range="${escapeHtml(rangeLabel)}" data-week-expense="${escapeHtml(expStr)}" data-week-balance="${escapeHtml(balStr)}" data-week-href="${escapeHtml(href)}">
        <rect x="${x.toFixed(1)}" y="${padTop}" width="${stepX.toFixed(1)}" height="${plotH}" fill="#1971c2" fill-opacity="0" class="hw-chart-hit">
          <title>${escapeHtml(tooltip)}</title>
        </rect>
      </a>`;
    })
    .join("");

  const latestPt = series.points[series.points.length - 1];
  const initialRange = latestPt
    ? `${formatShortAxisDate(latestPt.weekStart)} – ${formatDisplayDateTime(latestPt.weekEnd)}`
    : "—";
  const initialExpense = latestPt
    ? formatCurrencyCents(latestPt.expenseCents)
    : "$0.00";
  const initialBalance = latestPt
    ? formatCurrencyCents(latestPt.bankBalanceCents)
    : "$0.00";
  const initialHref = latestPt
    ? `/finance/transactions?from=${encodeURIComponent(latestPt.weekStart)}&to=${encodeURIComponent(latestPt.weekEnd)}`
    : "/finance/transactions";

  return `<section id="expenses-vs-balance-card" class="card shadow-sm mb-4">
    <div class="card-header bg-white py-3 d-flex flex-wrap justify-content-between align-items-center gap-2">
      <div>
        <h2 class="h5 mb-0 fw-semibold">Weekly Expenses vs. Bank Balance</h2>
        <div class="text-muted small">Last ${series.weeks} weeks &middot; Hover or click any week to inspect and open transactions</div>
      </div>
      <div class="d-flex flex-wrap align-items-center gap-3">
        <span class="small d-inline-flex align-items-center gap-1">
          <span style="display:inline-block;width:12px;height:12px;border-radius:2px;background:#fa5252;opacity:0.75;"></span>
          Weekly Expenses
        </span>
        <span class="small d-inline-flex align-items-center gap-1">
          <span style="display:inline-block;width:14px;height:3px;background:#1971c2;"></span>
          Bank Balance
        </span>
        <a class="btn btn-outline-primary btn-sm" href="/finance/expenses">Expenses Report &rarr;</a>
      </div>
    </div>
    <div class="card-body">
      <div class="row g-3 mb-3">
        <div class="col-6 col-md-4">
          <div class="small text-muted">${series.weeks}-Week Total Expenses</div>
          <div class="fs-5 fw-bold text-danger summary-value">${escapeHtml(formatCurrencyCents(series.totalExpenseCents))}</div>
        </div>
        <div class="col-6 col-md-4">
          <div class="small text-muted">Avg Weekly Expense</div>
          <div class="fs-5 fw-bold summary-value">${escapeHtml(formatCurrencyCents(series.averageWeeklyExpenseCents))}</div>
        </div>
        <div class="col-12 col-md-4">
          <div class="small text-muted">Latest Total Bank Balance</div>
          <div class="fs-5 fw-bold text-primary summary-value">${escapeHtml(formatCurrencyCents(series.latestBankBalanceCents))}</div>
        </div>
      </div>
      <div id="chart-week-inspector" class="d-flex flex-wrap justify-content-between align-items-center gap-2 px-3 py-2 mb-2 bg-light border rounded small">
        <div class="d-flex flex-wrap align-items-center gap-3">
          <span><strong>Week:</strong> <span data-inspector-range>${escapeHtml(initialRange)}</span></span>
          <span><strong>Expenses:</strong> <span class="text-danger fw-semibold" data-inspector-expense>${escapeHtml(initialExpense)}</span></span>
          <span><strong>Bank Balance:</strong> <span class="text-primary fw-semibold" data-inspector-balance>${escapeHtml(initialBalance)}</span></span>
        </div>
        <a class="text-decoration-none fw-semibold" data-inspector-link href="${escapeHtml(initialHref)}">View transactions &rarr;</a>
      </div>
      <div class="w-100 overflow-x-auto">
        <svg
          id="expenses-vs-balance-svg"
          viewBox="0 0 ${width} ${height}"
          class="w-100"
          style="min-width: 560px; height: auto; max-height: 290px;"
          role="img"
          aria-label="Weekly expenses versus total bank balance over the last ${series.weeks} weeks"
        >
          ${gridLines}
          ${bars}
          ${
            lineCoords
              ? `<polyline fill="none" stroke="#1971c2" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" points="${lineCoords}" />`
              : ""
          }
          ${balanceDots}
          ${hoverZones}
          ${xTicks}
        </svg>
      </div>
    </div>
    <script>
      (() => {
        const card = document.getElementById("expenses-vs-balance-card");
        if (!card || card.dataset.bound === "1") return;
        card.dataset.bound = "1";
        const rangeEl = card.querySelector("[data-inspector-range]");
        const expEl = card.querySelector("[data-inspector-expense]");
        const balEl = card.querySelector("[data-inspector-balance]");
        const linkEl = card.querySelector("[data-inspector-link]");
        let activeRect = null;
        const activate = (anchor) => {
          if (activeRect) activeRect.setAttribute("fill-opacity", "0");
          const rect = anchor.querySelector("rect.hw-chart-hit");
          if (rect) {
            rect.setAttribute("fill-opacity", "0.10");
            activeRect = rect;
          }
          if (rangeEl) rangeEl.textContent = anchor.dataset.weekRange || "";
          if (expEl) expEl.textContent = anchor.dataset.weekExpense || "";
          if (balEl) balEl.textContent = anchor.dataset.weekBalance || "";
          if (linkEl && anchor.dataset.weekHref) {
            linkEl.setAttribute("href", anchor.dataset.weekHref);
          }
        };
        card.addEventListener("mouseover", (e) => {
          const anchor = e.target && e.target.closest ? e.target.closest("a.hw-chart-week-link") : null;
          if (anchor) activate(anchor);
        });
        card.addEventListener("focusin", (e) => {
          const anchor = e.target && e.target.closest ? e.target.closest("a.hw-chart-week-link") : null;
          if (anchor) activate(anchor);
        });
      })();
    </script>
  </section>`;
};

export const renderExpensesReportPage = (params: {
  readonly report: ExpensesReportData;
  readonly user: AuthenticatedPrincipal | null;
}): string => {
  const { report, user } = params;
  const { filter, defaultFrom, defaultTo } = report;

  const hasActiveFilters =
    filter.search.length > 0 ||
    filter.isCustomDateRange ||
    filter.priceBuckets.length > 0 ||
    filter.categories.length > 0 ||
    filter.sort !== "date" ||
    filter.dir !== "desc";

  const dateSortUrl = buildExpensesReportUrl(filter, defaultFrom, defaultTo, {
    sort: "date",
    dir: filter.sort === "date" && filter.dir === "desc" ? "asc" : "desc",
  });
  const amountSortUrl = buildExpensesReportUrl(filter, defaultFrom, defaultTo, {
    sort: "amount",
    dir: filter.sort === "amount" && filter.dir === "desc" ? "asc" : "desc",
  });

  const dateArrow =
    filter.sort === "date" ? (filter.dir === "asc" ? " &#9650;" : " &#9660;") : "";
  const amountArrow =
    filter.sort === "amount"
      ? filter.dir === "asc"
        ? " &#9650;"
        : " &#9660;"
      : "";

  const selectedPriceSet = new Set(filter.priceBuckets);
  const selectedCategoryLowerSet = new Set(
    filter.categories.map((c) => c.toLowerCase()),
  );

  const bankSharePct =
    report.totalExpenseCents > 0
      ? Math.round((report.bankExpenseCents / report.totalExpenseCents) * 1000) /
        10
      : 0;
  const ccSharePct =
    report.totalExpenseCents > 0
      ? Math.round(
          (report.creditCardExpenseCents / report.totalExpenseCents) * 1000,
        ) / 10
      : 0;

  return renderLayout({
    title: "Expenses Report",
    activeNav: "expenses",
    user,
    body: `<div>
      <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div>
          <h1 class="h3 mb-1">Expenses Report</h1>
          <p class="text-muted mb-0">
            Combined bank debits &amp; credit card charges (excluding credit card payments) from
            <strong>${escapeHtml(formatDisplayDateTime(filter.from))}</strong> to
            <strong>${escapeHtml(formatDisplayDateTime(filter.to))}</strong>.
          </p>
        </div>
        <a class="btn btn-outline-secondary btn-sm" href="/finance">&larr; Back to Dashboard</a>
      </div>

      <div class="row g-4">
        <aside class="col-lg-3">
          <div class="card shadow-sm">
            <div class="card-header bg-white fw-semibold d-flex justify-content-between align-items-center">
              <span>Filters</span>
              ${
                hasActiveFilters
                  ? `<a class="small text-decoration-none" href="/finance/expenses">Reset</a>`
                  : ""
              }
            </div>
            <form id="expenses-filter-form" class="card-body" method="GET" action="/finance/expenses">
              ${filter.sort !== "date" ? `<input type="hidden" name="sort" value="${escapeHtml(filter.sort)}" />` : ""}
              ${filter.dir !== "desc" ? `<input type="hidden" name="dir" value="${escapeHtml(filter.dir)}" />` : ""}

              <div class="mb-3">
                <label class="form-label small fw-semibold" for="exp-search">Search Description</label>
                <input
                  id="exp-search"
                  name="q"
                  type="search"
                  class="form-control form-control-sm"
                  value="${escapeHtml(filter.search)}"
                  placeholder="e.g. MTA, Coffee, Rent"
                />
              </div>

              <div class="mb-3">
                <div class="form-label small fw-semibold mb-1">Date Range</div>
                <div class="mb-2">
                  <label class="form-label small text-muted mb-0" for="exp-from">From</label>
                  <input
                    id="exp-from"
                    name="from"
                    type="date"
                    class="form-control form-control-sm"
                    value="${escapeHtml(filter.from)}"
                    data-default="${escapeHtml(defaultFrom)}"
                  />
                </div>
                <div>
                  <label class="form-label small text-muted mb-0" for="exp-to">To</label>
                  <input
                    id="exp-to"
                    name="to"
                    type="date"
                    class="form-control form-control-sm"
                    value="${escapeHtml(filter.to)}"
                    data-default="${escapeHtml(defaultTo)}"
                  />
                </div>
              </div>

              <div class="mb-3">
                <div class="form-label small fw-semibold mb-1">Price Range</div>
                ${PRICE_BUCKETS.map(
                  (b) => `<div class="form-check">
                    <input
                      id="price-${escapeHtml(b.id)}"
                      name="price"
                      type="checkbox"
                      value="${escapeHtml(b.id)}"
                      class="form-check-input"
                      ${selectedPriceSet.has(b.id) ? "checked" : ""}
                    />
                    <label class="form-check-label small" for="price-${escapeHtml(b.id)}">${escapeHtml(b.label)}</label>
                  </div>`,
                ).join("")}
              </div>

              <div class="mb-3">
                <div class="form-label small fw-semibold mb-1">Expense Category</div>
                <div class="form-check">
                  <input
                    id="cat-uncategorized"
                    name="category"
                    type="checkbox"
                    value="${UNCATEGORIZED_FILTER_VALUE}"
                    class="form-check-input"
                    ${selectedCategoryLowerSet.has(UNCATEGORIZED_FILTER_VALUE) ? "checked" : ""}
                  />
                  <label class="form-check-label small fst-italic" for="cat-uncategorized">Uncategorized</label>
                </div>
                ${report.availableCategories
                  .map((cat, idx) => {
                    const checked = selectedCategoryLowerSet.has(
                      cat.toLowerCase(),
                    );
                    return `<div class="form-check">
                      <input
                        id="cat-${idx}"
                        name="category"
                        type="checkbox"
                        value="${escapeHtml(cat)}"
                        class="form-check-input"
                        ${checked ? "checked" : ""}
                      />
                      <label class="form-check-label small" for="cat-${idx}">${escapeHtml(cat)}</label>
                    </div>`;
                  })
                  .join("")}
              </div>

              <button type="submit" class="btn btn-primary btn-sm w-100">Apply Filters</button>
            </form>
          </div>
        </aside>

        <div class="col-lg-9">
          <div class="row g-3 mb-4">
            <div class="col-6 col-md-3">
              <div class="card shadow-sm h-100">
                <div class="card-body">
                  <div class="text-muted small text-uppercase fw-semibold">Total Expenses</div>
                  <div class="fs-4 summary-value text-danger mt-1">${escapeHtml(formatCurrencyCents(report.totalExpenseCents))}</div>
                </div>
              </div>
            </div>
            <div class="col-6 col-md-3">
              <div class="card shadow-sm h-100">
                <div class="card-body">
                  <div class="text-muted small text-uppercase fw-semibold">Transactions</div>
                  <div class="fs-4 summary-value mt-1">${report.items.length}</div>
                  <div class="text-muted small">Avg ${escapeHtml(formatCurrencyCents(report.averageExpenseCents))}</div>
                </div>
              </div>
            </div>
            <div class="col-6 col-md-3">
              <div class="card shadow-sm h-100">
                <div class="card-body">
                  <div class="text-muted small text-uppercase fw-semibold">Bank Debits</div>
                  <div class="fs-5 summary-value mt-1">${escapeHtml(formatCurrencyCents(report.bankExpenseCents))}</div>
                  <div class="text-muted small">${bankSharePct}% of total</div>
                </div>
              </div>
            </div>
            <div class="col-6 col-md-3">
              <div class="card shadow-sm h-100">
                <div class="card-body">
                  <div class="text-muted small text-uppercase fw-semibold">Credit Cards</div>
                  <div class="fs-5 summary-value mt-1">${escapeHtml(formatCurrencyCents(report.creditCardExpenseCents))}</div>
                  <div class="text-muted small">${ccSharePct}% of total</div>
                </div>
              </div>
            </div>
          </div>

          ${
            report.categoryBreakdown.length > 0
              ? `<div class="card shadow-sm mb-4">
                  <div class="card-header bg-white fw-semibold">Breakdown by Category</div>
                  <div class="card-body">
                    <div class="row g-2">
                      ${report.categoryBreakdown
                        .slice(0, 8)
                        .map((item) => {
                          const catValue =
                            item.category ?? UNCATEGORIZED_FILTER_VALUE;
                          const catUrl = buildExpensesReportUrl(
                            filter,
                            defaultFrom,
                            defaultTo,
                            { categories: [catValue] },
                          );
                          return `<div class="col-md-6">
                            <div class="d-flex justify-content-between small mb-1">
                              <a class="text-decoration-none fw-medium" href="${escapeHtml(catUrl)}">${escapeHtml(item.label)}</a>
                              <span class="text-muted">${escapeHtml(formatCurrencyCents(item.totalCents))} (${item.percent}% &middot; ${item.count})</span>
                            </div>
                            <div class="progress" style="height: 6px;">
                              <div class="progress-bar bg-danger" role="progressbar" style="width: ${Math.min(100, item.percent)}%"></div>
                            </div>
                          </div>`;
                        })
                        .join("")}
                    </div>
                  </div>
                </div>`
              : ""
          }

          <div class="card shadow-sm">
            <div class="card-header bg-white fw-semibold d-flex justify-content-between align-items-center">
              <span>Expenses (${report.items.length})</span>
              <span class="small text-muted fw-normal">Sorted by ${filter.sort === "amount" ? "Amount" : "Date"} (${filter.dir.toUpperCase()})</span>
            </div>
            <div class="table-responsive">
              <table class="table table-hover txn-table mb-0">
                <thead class="table-light">
                  <tr>
                    <th>
                      <a class="text-decoration-none link-dark" href="${escapeHtml(dateSortUrl)}">Date${dateArrow}</a>
                    </th>
                    <th>Txn ID</th>
                    <th>Description</th>
                    <th>Category</th>
                    <th>Account / Card</th>
                    <th class="text-end">
                      <a class="text-decoration-none link-dark" href="${escapeHtml(amountSortUrl)}">Amount${amountArrow}</a>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  ${
                    report.items.length === 0
                      ? `<tr><td colspan="6" class="text-center text-muted py-4">No expenses match the selected filters.</td></tr>`
                      : report.items
                          .map((item) => {
                            const sourceHref =
                              item.sourceType === "bank"
                                ? `/finance/accounts/${item.sourceId}`
                                : `/finance/credit-cards/${item.sourceId}`;
                            const sourceBadge =
                              item.sourceType === "bank"
                                ? `<span class="badge text-bg-primary-subtle text-primary-emphasis border border-primary-subtle me-1">Bank</span>`
                                : `<span class="badge text-bg-info-subtle text-info-emphasis border border-info-subtle me-1">Card</span>`;
                            return `<tr>
                              <td class="text-nowrap">${escapeHtml(formatDisplayDateTime(item.date))}</td>
                              <td class="text-muted small font-monospace">#${item.transactionId}</td>
                              <td class="fw-medium">${escapeHtml(item.description || "—")}</td>
                              <td>${
                                item.category
                                  ? `<span class="badge text-bg-light border text-dark">${escapeHtml(item.category)}</span>`
                                  : `<span class="text-muted small fst-italic">Uncategorized</span>`
                              }</td>
                              <td class="small">${sourceBadge}<a class="text-decoration-none" href="${sourceHref}">${escapeHtml(item.sourceName)}</a></td>
                              <td class="text-end fw-semibold text-danger">${escapeHtml(formatCurrencyCents(item.amountCents))}</td>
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
    </div>
    <script>
      (() => {
        const form = document.getElementById("expenses-filter-form");
        if (!form) return;
        form.addEventListener("submit", (e) => {
          e.preventDefault();
          const params = new URLSearchParams();
          const q = (form.querySelector('[name="q"]')?.value || "").trim();
          if (q) params.set("q", q);
          const fromEl = form.querySelector('[name="from"]');
          const toEl = form.querySelector('[name="to"]');
          const fromVal = (fromEl?.value || "").trim();
          const toVal = (toEl?.value || "").trim();
          const defFrom = fromEl?.dataset.default || "";
          const defTo = toEl?.dataset.default || "";
          if (fromVal && fromVal !== defFrom) params.set("from", fromVal);
          if (toVal && toVal !== defTo) params.set("to", toVal);
          for (const el of form.querySelectorAll('input[name="price"]:checked')) {
            params.append("price", el.value);
          }
          for (const el of form.querySelectorAll('input[name="category"]:checked')) {
            params.append("category", el.value);
          }
          const sortEl = form.querySelector('input[name="sort"]');
          if (sortEl && sortEl.value && sortEl.value !== "date") params.set("sort", sortEl.value);
          const dirEl = form.querySelector('input[name="dir"]');
          if (dirEl && dirEl.value && dirEl.value !== "desc") params.set("dir", dirEl.value);
          const qs = params.toString();
          window.location.href = qs ? "/finance/expenses?" + qs : "/finance/expenses";
        });
      })();
    </script>`,
  });
};
