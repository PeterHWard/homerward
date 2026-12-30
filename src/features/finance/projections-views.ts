import type { AuthenticatedPrincipal } from "../../http/router.js";
import {
  escapeHtml,
  formatCurrencyCents,
  formatSignedCurrencyCents,
} from "../../views/html.js";
import { renderLayout } from "../../views/layout.js";
import {
  generateQuarterKeys,
  type ProjectedQuarterBucket,
  type ProjectionConfig,
  type ProjectionResult,
  type SavedProjectionRecord,
  VALID_HORIZON_YEARS,
  VALID_LOOKBACK_MONTHS,
} from "./projections.js";
import { renderEmptyFinanceModal, renderFinanceAlert } from "./views.js";

const centsToInputDollars = (cents: number): string => (cents / 100).toFixed(2);

const formatCompactDollars = (cents: number): string => {
  const abs = Math.abs(cents) / 100;
  const sign = cents < 0 ? "-" : "";
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(1)}k`;
  return `${sign}$${abs.toFixed(0)}`;
};

const renderQuarterlyProjectionChart = (
  quarters: ReadonlyArray<ProjectedQuarterBucket>,
): string => {
  if (quarters.length === 0) return "";

  const width = 760;
  const height = 270;
  const padL = 62;
  const padR = 62;
  const padT = 22;
  const padB = 40;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxBarCents = Math.max(
    100,
    ...quarters.map((q) => Math.max(q.totalIncomeCents, q.totalExpenseCents)),
  );
  const balances = quarters.map((q) => q.projectedNetBalanceCents);
  const minBal = Math.min(...balances);
  const maxBal = Math.max(...balances);
  const balSpan = Math.max(100, maxBal - minBal);

  const groupW = plotW / quarters.length;
  const barW = Math.max(3, Math.min(18, groupW * 0.34));

  const yBar = (cents: number): number =>
    padT + plotH - (Math.max(0, cents) / maxBarCents) * plotH;
  const yBal = (cents: number): number =>
    padT + plotH - ((cents - minBal) / balSpan) * plotH;

  const gridLines = [0, 0.25, 0.5, 0.75, 1]
    .map((frac) => {
      const y = padT + plotH * (1 - frac);
      const val = Math.round(maxBarCents * frac);
      const balVal = Math.round(minBal + balSpan * frac);
      return `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}" stroke="#e9ecef" stroke-width="1" />
        <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#6c757d">${escapeHtml(formatCompactDollars(val))}</text>
        <text x="${width - padR + 8}" y="${(y + 4).toFixed(1)}" text-anchor="start" font-size="10" fill="#0d6efd">${escapeHtml(formatCompactDollars(balVal))}</text>
      `;
    })
    .join("");

  const labelStep =
    quarters.length <= 8 ? 1 : quarters.length <= 20 ? 2 : 4;

  const barsSvg = quarters
    .map((q, idx) => {
      const cx = padL + idx * groupW + groupW / 2;
      const incY = yBar(q.totalIncomeCents);
      const incH = Math.max(0, padT + plotH - incY);
      const expY = yBar(q.totalExpenseCents);
      const expH = Math.max(0, padT + plotH - expY);
      const showLabel = idx % labelStep === 0 || idx === quarters.length - 1;
      const tooltip = `${q.label} | Income: ${formatCurrencyCents(q.totalIncomeCents)} | Expenses: ${formatCurrencyCents(q.totalExpenseCents)} | Savings: ${formatSignedCurrencyCents(q.netSavingsCents)} | Net Balance: ${formatCurrencyCents(q.projectedNetBalanceCents)}`;

      return `
        <g>
          <title>${escapeHtml(tooltip)}</title>
          <rect x="${(cx - barW - 1).toFixed(1)}" y="${incY.toFixed(1)}" width="${barW.toFixed(1)}" height="${incH.toFixed(1)}" fill="#198754" opacity="0.82" rx="2" />
          <rect x="${(cx + 1).toFixed(1)}" y="${expY.toFixed(1)}" width="${barW.toFixed(1)}" height="${expH.toFixed(1)}" fill="#dc3545" opacity="0.78" rx="2" />
          ${
            showLabel
              ? `<text x="${cx.toFixed(1)}" y="${height - 14}" text-anchor="middle" font-size="10" fill="#495057">${escapeHtml(q.label)}</text>`
              : ""
          }
        </g>
      `;
    })
    .join("");

  const linePoints = quarters
    .map((q, idx) => {
      const cx = padL + idx * groupW + groupW / 2;
      return `${cx.toFixed(1)},${yBal(q.projectedNetBalanceCents).toFixed(1)}`;
    })
    .join(" ");

  const dotsSvg =
    quarters.length <= 20
      ? quarters
          .map((q, idx) => {
            const cx = padL + idx * groupW + groupW / 2;
            const cy = yBal(q.projectedNetBalanceCents);
            return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="3" fill="#0d6efd" />`;
          })
          .join("")
      : "";

  return `<div class="card shadow-sm border-0 mb-4">
    <div class="card-header bg-white d-flex flex-wrap justify-content-between align-items-center gap-2 py-2">
      <span class="fw-semibold small">Quarterly Income vs. Expenses &amp; Projected Net Balance</span>
      <div class="d-flex align-items-center gap-3 small text-muted">
        <span><span class="d-inline-block rounded-1 me-1" style="width:10px;height:10px;background:#198754;"></span>Income</span>
        <span><span class="d-inline-block rounded-1 me-1" style="width:10px;height:10px;background:#dc3545;"></span>Expenses</span>
        <span><span class="d-inline-block rounded-pill me-1" style="width:12px;height:3px;background:#0d6efd;vertical-align:middle;"></span>Net Balance</span>
      </div>
    </div>
    <div class="card-body py-2">
      <svg viewBox="0 0 ${width} ${height}" class="w-100" style="max-height: 280px;" role="img" aria-label="Quarterly financial projection chart">
        ${gridLines}
        ${barsSvg}
        <polyline fill="none" stroke="#0d6efd" stroke-width="2.25" points="${linePoints}" />
        ${dotsSvg}
      </svg>
    </div>
  </div>`;
};

export const renderProjectionsWorkspace = (params: {
  readonly result: ProjectionResult;
  readonly savedProjections: ReadonlyArray<SavedProjectionRecord>;
  readonly notice?: string;
  readonly error?: string;
}): string => {
  const { result, savedProjections } = params;
  const { config, baseline, quarters } = result;
  const horizonQuarterOptions = generateQuarterKeys(config.horizonYears);

  // Group income sources by user
  const sourcesByUser = new Map<
    number,
    {
      readonly userLabel: string;
      readonly items: Array<{
        readonly index: number;
        readonly source: ProjectionConfig["incomeSources"][number];
      }>;
    }
  >();
  config.incomeSources.forEach((src, index) => {
    const group = sourcesByUser.get(src.userId) ?? {
      userLabel: src.userLabel,
      items: [],
    };
    group.items.push({ index, source: src });
    sourcesByUser.set(src.userId, group);
  });

  const incomeSourcesHtml = Array.from(sourcesByUser.entries())
    .map(
      ([, group]) => `<div class="border rounded p-2 mb-2 bg-light-subtle">
        <div class="small fw-semibold text-muted mb-2">${escapeHtml(group.userLabel)}</div>
        ${group.items
          .map(({ index, source }) => {
            return `<div class="mb-2">
              <input type="hidden" name="source_${index}_id" value="${escapeHtml(source.id)}" />
              <input type="hidden" name="source_${index}_userId" value="${source.userId}" />
              <input type="hidden" name="source_${index}_userLabel" value="${escapeHtml(source.userLabel)}" />
              <input type="hidden" name="source_${index}_sourceType" value="${escapeHtml(source.sourceType)}" />
              <input type="hidden" name="source_${index}_label" value="${escapeHtml(source.label)}" />
              <div class="form-check mb-1">
                <input
                  class="form-check-input"
                  type="checkbox"
                  id="source-${index}-selected"
                  name="source_${index}_selected"
                  value="1"
                  ${source.selected ? "checked" : ""}
                />
                <label class="form-check-label small fw-medium" for="source-${index}-selected" title="Combined takes all non-self-transfer deposits over the look-back period">
                  ${escapeHtml(source.label)}
                </label>
              </div>
              <div class="row g-2">
                <div class="col-7">
                  <label class="form-label small text-muted mb-0" for="source-${index}-income">Quarterly ($)</label>
                  <input
                    id="source-${index}-income"
                    name="source_${index}_income"
                    type="number"
                    step="0.01"
                    min="0"
                    class="form-control form-control-sm"
                    value="${escapeHtml(centsToInputDollars(source.quarterlyIncomeCents))}"
                  />
                </div>
                <div class="col-5">
                  <label class="form-label small text-muted mb-0" for="source-${index}-increase" title="Annual income increase percentage for this source">Increase %</label>
                  <input
                    id="source-${index}-increase"
                    name="source_${index}_increase"
                    type="number"
                    step="0.1"
                    class="form-control form-control-sm"
                    value="${escapeHtml(String(source.annualIncreasePercent))}"
                  />
                </div>
              </div>
            </div>`;
          })
          .join("")}
      </div>`,
    )
    .join("");

  const oneOffsHtml =
    config.oneOffs.length === 0
      ? `<div class="small text-muted mb-2">No one-off expenses or windfalls added.</div>`
      : config.oneOffs
          .map((oo, idx) => {
            const quarterOpts = horizonQuarterOptions
              .map(
                (q) =>
                  `<option value="${escapeHtml(q.quarterKey)}"${q.quarterKey === oo.quarterKey ? " selected" : ""}>${escapeHtml(q.label)}</option>`,
              )
              .join("");
            return `<div class="border rounded p-2 mb-2 bg-light-subtle">
              <input type="hidden" name="oneoff_${idx}_id" value="${escapeHtml(oo.id)}" />
              <div class="d-flex justify-content-between align-items-center gap-2 mb-1">
                <input
                  name="oneoff_${idx}_label"
                  type="text"
                  class="form-control form-control-sm"
                  placeholder="Description (e.g. Bonus, Car)"
                  value="${escapeHtml(oo.label)}"
                />
                <button
                  type="button"
                  class="btn btn-outline-danger btn-sm py-0 px-2"
                  title="Remove one-off"
                  data-on:click="@post('/finance/projections/calculate?removeOneOff=${idx}', { contentType: 'form' })"
                >&times;</button>
              </div>
              <div class="row g-2">
                <div class="col-4">
                  <select name="oneoff_${idx}_kind" class="form-select form-select-sm" aria-label="One-off type">
                    <option value="expense"${oo.kind === "expense" ? " selected" : ""}>Expense</option>
                    <option value="windfall"${oo.kind === "windfall" ? " selected" : ""}>Windfall</option>
                  </select>
                </div>
                <div class="col-4">
                  <select name="oneoff_${idx}_quarter" class="form-select form-select-sm" aria-label="Target quarter">
                    ${quarterOpts}
                  </select>
                </div>
                <div class="col-4">
                  <input
                    name="oneoff_${idx}_amount"
                    type="number"
                    step="0.01"
                    min="0"
                    class="form-control form-control-sm"
                    placeholder="0.00"
                    value="${escapeHtml(centsToInputDollars(oo.amountCents))}"
                  />
                </div>
              </div>
            </div>`;
          })
          .join("");

  const savedOptionsHtml = [
    `<option value=""${config.savedProjectionId === null ? " selected" : ""}>New Projection (Unsaved)</option>`,
    ...savedProjections.map(
      (sp) =>
        `<option value="${sp.id}"${sp.id === config.savedProjectionId ? " selected" : ""}>${escapeHtml(sp.name)} (${sp.horizonYears}Y)</option>`,
    ),
  ].join("");

  return `<div id="projections-workspace">
    ${params.notice ? renderFinanceAlert("success", params.notice) : ""}
    ${params.error ? renderFinanceAlert("danger", params.error) : ""}

    <form
      id="projections-form"
      data-on:submit__prevent="@post('/finance/projections/calculate', { contentType: 'form' })"
    >
      <input type="hidden" name="savedProjectionId" value="${config.savedProjectionId ?? ""}" />
      <input type="hidden" name="savedProjectionName" value="${escapeHtml(config.savedProjectionName ?? "")}" />
      <input type="hidden" name="horizonYears" value="${config.horizonYears}" />
      <input type="hidden" name="sourceCount" value="${config.incomeSources.length}" />
      <input type="hidden" name="oneOffCount" value="${config.oneOffs.length}" />

      <div class="d-flex flex-wrap justify-content-between align-items-center gap-3 mb-3">
        <div>
          <h1 class="h3 mb-0">Projections</h1>
          <div class="small text-muted">
            ${
              config.savedProjectionName
                ? `Loaded: <strong>${escapeHtml(config.savedProjectionName)}</strong> &middot; `
                : ""
            }
            Look-back ${escapeHtml(baseline.fromDate)} &ndash; ${escapeHtml(baseline.toDate)}
          </div>
        </div>
        <div class="d-flex flex-wrap align-items-center gap-2">
          <select
            class="form-select form-select-sm"
            style="width: auto; min-width: 190px;"
            aria-label="Load saved projection"
            onchange="window.location.href = this.value ? '/finance/projections?id=' + encodeURIComponent(this.value) : '/finance/projections'"
          >
            ${savedOptionsHtml}
          </select>

          <div class="btn-group btn-group-sm" role="group" aria-label="Projection horizon">
            ${VALID_HORIZON_YEARS.map(
              (yr) => `<button
                type="button"
                class="btn ${config.horizonYears === yr ? "btn-primary" : "btn-outline-primary"}"
                data-on:click="@post('/finance/projections/calculate?setHorizon=${yr}', { contentType: 'form' })"
              >${yr} Year${yr === 1 ? "" : "s"}</button>`,
            ).join("")}
          </div>

          <button
            type="button"
            class="btn btn-outline-success btn-sm"
            data-on:click="@post('/finance/projections/modal/save', { contentType: 'form' })"
          >Save Projection</button>

          ${
            config.savedProjectionId !== null
              ? `<button
                  type="button"
                  class="btn btn-outline-danger btn-sm"
                  title="Delete this saved projection"
                  data-on:click="if (confirm('Delete saved projection?')) { @post('/finance/projections/${config.savedProjectionId}/delete') }"
                >Delete</button>`
              : ""
          }
        </div>
      </div>

      <div class="row g-4">
        <div class="col-12 col-xl-4">
          <div class="card shadow-sm border-0 mb-3">
            <div class="card-header bg-white py-2 d-flex justify-content-between align-items-center">
              <span class="fw-semibold small">Parameters</span>
              <button type="submit" class="btn btn-primary btn-sm py-0 px-2">Recalculate</button>
            </div>
            <div class="card-body">
              <div class="row g-2 mb-3">
                <div class="col-6">
                  <label class="form-label small fw-semibold mb-1" for="proj-lookback">Look-Back</label>
                  <select
                    id="proj-lookback"
                    name="lookbackMonths"
                    class="form-select form-select-sm"
                    data-on:change="@post('/finance/projections/calculate?refreshBaseline=1', { contentType: 'form' })"
                  >
                    ${VALID_LOOKBACK_MONTHS.map(
                      (m) =>
                        `<option value="${m}"${config.lookbackMonths === m ? " selected" : ""}>${m === 12 ? "1 Year" : m === 24 ? "2 Years" : `${m} Months`}</option>`,
                    ).join("")}
                  </select>
                </div>
                <div class="col-6">
                  <label class="form-label small fw-semibold mb-1" for="proj-inflation" title="Annual inflation applied to base quarterly expenses">Inflation (%)</label>
                  <input
                    id="proj-inflation"
                    name="inflationPercent"
                    type="number"
                    step="0.1"
                    class="form-control form-control-sm"
                    value="${escapeHtml(String(config.inflationPercent))}"
                  />
                </div>
              </div>

              <div class="mb-3">
                <div class="d-flex justify-content-between align-items-baseline">
                  <label class="form-label small fw-semibold mb-1" for="proj-expense">Quarterly Expenses ($)</label>
                  <span class="small text-muted" title="Derived from look-back historic expenses">Derived: ${escapeHtml(formatCurrencyCents(baseline.derivedQuarterlyExpenseCents))}</span>
                </div>
                <input
                  id="proj-expense"
                  name="quarterlyExpenseDollars"
                  type="number"
                  step="0.01"
                  min="0"
                  class="form-control form-control-sm"
                  value="${escapeHtml(centsToInputDollars(config.quarterlyExpenseCents))}"
                />
              </div>

              <div class="mb-3">
                <div class="d-flex justify-content-between align-items-baseline mb-1">
                  <span class="small fw-semibold">Income Sources</span>
                  <span class="small text-muted" title="Derived from non-self-transfer deposits over look-back">Derived: ${escapeHtml(formatCurrencyCents(baseline.derivedQuarterlyIncomeCents))}/qtr</span>
                </div>
                ${incomeSourcesHtml}
              </div>

              <div>
                <div class="d-flex justify-content-between align-items-center mb-2">
                  <span class="small fw-semibold" title="Discrete expenses or one-time windfalls excluded from inflation and income-increase percentages">One-Offs</span>
                  <button
                    type="button"
                    class="btn btn-outline-secondary btn-sm py-0 px-2"
                    data-on:click="@post('/finance/projections/calculate?addOneOff=1', { contentType: 'form' })"
                  >+ Add One-Off</button>
                </div>
                ${oneOffsHtml}
              </div>
            </div>
          </div>
        </div>

        <div class="col-12 col-xl-8">
          <div class="row g-3 mb-4">
            <div class="col-6 col-md-3">
              <div class="card shadow-sm border-0 h-100">
                <div class="card-body py-3">
                  <div class="small text-muted">Projected Income</div>
                  <div class="fs-5 fw-bold text-success">${escapeHtml(formatCurrencyCents(result.totalIncomeCents))}</div>
                </div>
              </div>
            </div>
            <div class="col-6 col-md-3">
              <div class="card shadow-sm border-0 h-100">
                <div class="card-body py-3">
                  <div class="small text-muted">Projected Expenses</div>
                  <div class="fs-5 fw-bold text-danger">${escapeHtml(formatCurrencyCents(result.totalExpenseCents))}</div>
                </div>
              </div>
            </div>
            <div class="col-6 col-md-3">
              <div class="card shadow-sm border-0 h-100">
                <div class="card-body py-3">
                  <div class="small text-muted">Projected Savings</div>
                  <div class="fs-5 fw-bold ${result.totalSavingsCents >= 0 ? "text-success" : "text-danger"}">${escapeHtml(formatSignedCurrencyCents(result.totalSavingsCents))}</div>
                </div>
              </div>
            </div>
            <div class="col-6 col-md-3">
              <div class="card shadow-sm border-0 h-100">
                <div class="card-body py-3">
                  <div class="small text-muted" title="Starting net balance (${escapeHtml(formatCurrencyCents(result.startingNetBalanceCents))}) + projected savings">Ending Net Balance</div>
                  <div class="fs-5 fw-bold text-primary">${escapeHtml(formatCurrencyCents(result.endingNetBalanceCents))}</div>
                </div>
              </div>
            </div>
          </div>

          ${renderQuarterlyProjectionChart(quarters)}

          <div class="card shadow-sm border-0">
            <div class="card-header bg-white py-2">
              <span class="fw-semibold small">Quarterly Breakdown (${quarters.length} Quarters)</span>
            </div>
            <div class="table-responsive">
              <table class="table table-sm align-middle mb-0">
                <thead class="table-light">
                  <tr>
                    <th>Quarter</th>
                    <th class="text-end">Income</th>
                    <th class="text-end">One-Off Windfalls</th>
                    <th class="text-end">Expenses</th>
                    <th class="text-end">One-Off Expenses</th>
                    <th class="text-end">Net Savings</th>
                    <th class="text-end">Net Balance</th>
                  </tr>
                </thead>
                <tbody>
                  ${quarters
                    .map(
                      (q) => `<tr>
                        <td class="fw-medium text-nowrap">${escapeHtml(q.label)}</td>
                        <td class="text-end text-success">${escapeHtml(formatCurrencyCents(q.baseIncomeCents))}</td>
                        <td class="text-end ${q.windfallCents > 0 ? "text-success fw-semibold" : "text-muted"}">${q.windfallCents > 0 ? escapeHtml(formatSignedCurrencyCents(q.windfallCents)) : "—"}</td>
                        <td class="text-end text-danger">${escapeHtml(formatCurrencyCents(q.baseExpenseCents))}</td>
                        <td class="text-end ${q.oneOffExpenseCents > 0 ? "text-danger fw-semibold" : "text-muted"}">${q.oneOffExpenseCents > 0 ? escapeHtml(formatSignedCurrencyCents(-q.oneOffExpenseCents)) : "—"}</td>
                        <td class="text-end fw-semibold ${q.netSavingsCents >= 0 ? "text-success" : "text-danger"}">${escapeHtml(formatSignedCurrencyCents(q.netSavingsCents))}</td>
                        <td class="text-end fw-semibold">${escapeHtml(formatCurrencyCents(q.projectedNetBalanceCents))}</td>
                      </tr>`,
                    )
                    .join("")}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </form>
  </div>`;
};

export const renderProjectionsPage = (params: {
  readonly user: AuthenticatedPrincipal;
  readonly result: ProjectionResult;
  readonly savedProjections: ReadonlyArray<SavedProjectionRecord>;
  readonly notice?: string;
}): string => {
  const body = `
    ${renderProjectionsWorkspace({
      result: params.result,
      savedProjections: params.savedProjections,
      notice: params.notice,
    })}
    ${renderEmptyFinanceModal()}
  `;

  return renderLayout({
    title: "Projections",
    activeNav: "projections",
    user: params.user,
    body,
  });
};

export const renderSaveProjectionModal = (params: {
  readonly config: ProjectionConfig;
  readonly error?: string;
}): string => {
  const { config } = params;
  const isExisting = config.savedProjectionId !== null;
  const defaultName = config.savedProjectionName ?? "";

  const initialSignals = JSON.stringify({
    saveProjMode: isExisting ? "update" : "create",
    saveProjName: defaultName,
  });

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
            <h5 class="modal-title">${isExisting ? "Save Projection Changes" : "Save Projection"}</h5>
            <button type="button" class="btn-close" aria-label="Close" data-on:click="@get('/finance/modal/close')"></button>
          </div>
          <form data-on:submit__prevent="@post('/finance/projections/save', { contentType: 'form' })">
            <div class="modal-body">
              ${
                params.error
                  ? `<div class="alert alert-danger py-2 small" role="alert">${escapeHtml(params.error)}</div>`
                  : ""
              }
              <input type="hidden" name="existingId" value="${config.savedProjectionId ?? ""}" />
              <input type="hidden" name="configJson" value="${escapeHtml(JSON.stringify(config))}" />

              ${
                isExisting
                  ? `<div class="mb-3">
                      <div class="form-label small fw-semibold">Save Option</div>
                      <div class="form-check">
                        <input
                          class="form-check-input"
                          type="radio"
                          name="saveMode"
                          id="save-mode-update"
                          value="update"
                          data-bind:save-proj-mode
                          checked
                        />
                        <label class="form-check-label small" for="save-mode-update">
                          Update existing (<strong>${escapeHtml(config.savedProjectionName ?? "")}</strong>)
                        </label>
                      </div>
                      <div class="form-check">
                        <input
                          class="form-check-input"
                          type="radio"
                          name="saveMode"
                          id="save-mode-create"
                          value="create"
                          data-bind:save-proj-mode
                        />
                        <label class="form-check-label small" for="save-mode-create">
                          Save as a new projection
                        </label>
                      </div>
                    </div>`
                  : `<input type="hidden" name="saveMode" value="create" />`
              }

              <div class="mb-2">
                <label class="form-label small fw-semibold" for="save-proj-name">Projection Name</label>
                <input
                  id="save-proj-name"
                  name="name"
                  type="text"
                  class="form-control"
                  data-bind:save-proj-name
                  placeholder="e.g. Base 5-Year Plan"
                  required
                />
              </div>
            </div>
            <div class="modal-footer">
              <button type="button" class="btn btn-outline-secondary btn-sm" data-on:click="@get('/finance/modal/close')">Cancel</button>
              <button type="submit" class="btn btn-primary btn-sm">Save</button>
            </div>
          </form>
        </div>
      </div>
    </div>
  </div>`;
};
