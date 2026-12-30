import type { AuthenticatedPrincipal } from "../../http/router.js";
import { escapeHtml } from "../../views/html.js";
import { renderLayout } from "../../views/layout.js";
import type { InstitutionSummary } from "./domain.js";
import { renderFinanceAlert } from "./views.js";

export const renderAdminPage = (params: {
  readonly institutions: ReadonlyArray<InstitutionSummary>;
  readonly user: AuthenticatedPrincipal | null;
  readonly alert?: {
    readonly kind: "success" | "danger" | "warning";
    readonly message: string;
  };
}): string =>
  renderLayout({
    title: "Admin",
    activeNav: "admin",
    user: params.user,
    body: `<div>
      <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div>
          <h1 class="h3 mb-1">Admin</h1>
          <p class="text-muted mb-0">Manage financial institutions shared across bank accounts, credit cards, and transactions.</p>
        </div>
        <a class="btn btn-outline-secondary btn-sm" href="/finance">&larr; Back to Dashboard</a>
      </div>

      ${
        params.alert
          ? renderFinanceAlert(params.alert.kind, params.alert.message)
          : renderFinanceAlert("none")
      }

      <div class="row g-4">
        <div class="col-lg-8">
          <div class="card shadow-sm">
            <div class="card-header bg-white fw-semibold d-flex justify-content-between align-items-center">
              <span>Institutions (${params.institutions.length})</span>
            </div>
            <div class="table-responsive">
              <table class="table align-middle mb-0">
                <thead class="table-light">
                  <tr>
                    <th>ID</th>
                    <th>Name &amp; Login URL</th>
                    <th class="text-nowrap">Linked</th>
                    <th class="text-end">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  ${
                    params.institutions.length === 0
                      ? `<tr><td colspan="4" class="text-center text-muted py-4">No institutions yet. Add one on the right.</td></tr>`
                      : params.institutions
                          .map((inst) => {
                            const totalRefs =
                              inst.accountCount + inst.creditCardCount;
                            return `<tr>
                              <td class="text-muted small font-monospace">#${inst.id}</td>
                              <td>
                                <form method="POST" action="/admin/institutions/${inst.id}" class="row g-2 align-items-center m-0">
                                  <div class="col-md-5">
                                    <input
                                      name="name"
                                      class="form-control form-control-sm"
                                      value="${escapeHtml(inst.name)}"
                                      aria-label="Institution name"
                                      required
                                    />
                                  </div>
                                  <div class="col-md-5">
                                    <input
                                      name="loginUrl"
                                      type="url"
                                      class="form-control form-control-sm"
                                      value="${escapeHtml(inst.loginUrl)}"
                                      placeholder="https://..."
                                      aria-label="Login URL"
                                    />
                                  </div>
                                  <div class="col-md-2">
                                    <button type="submit" class="btn btn-outline-primary btn-sm w-100">Save</button>
                                  </div>
                                </form>
                                ${
                                  inst.loginUrl
                                    ? `<div class="small mt-1"><a href="${escapeHtml(inst.loginUrl)}" target="_blank" rel="noopener noreferrer" class="text-decoration-none">${escapeHtml(inst.loginUrl)} &#8599;</a></div>`
                                    : ""
                                }
                              </td>
                              <td class="small text-muted text-nowrap">
                                ${inst.accountCount} bank / ${inst.creditCardCount} card
                              </td>
                              <td class="text-end">
                                <form method="POST" action="/admin/institutions/${inst.id}/delete" class="m-0">
                                  <button
                                    type="submit"
                                    class="btn btn-outline-danger btn-sm"
                                    ${totalRefs > 0 ? 'disabled title="In use by accounts or credit cards"' : ""}
                                  >Delete</button>
                                </form>
                              </td>
                            </tr>`;
                          })
                          .join("")
                  }
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div class="col-lg-4">
          <div class="card shadow-sm">
            <div class="card-header bg-white fw-semibold">Add Institution</div>
            <form class="card-body" method="POST" action="/admin/institutions">
              <div class="mb-3">
                <label class="form-label" for="inst-name">Institution Name <span class="text-danger">*</span></label>
                <input
                  id="inst-name"
                  name="name"
                  class="form-control"
                  placeholder="e.g. SoFi, Chase, Capital One"
                  required
                />
              </div>
              <div class="mb-3">
                <label class="form-label" for="inst-login-url">Login URL</label>
                <input
                  id="inst-login-url"
                  name="loginUrl"
                  type="url"
                  class="form-control"
                  placeholder="https://www.sofi.com/login"
                />
                <div class="form-text">Optional direct sign-in link shown on dashboard cards.</div>
              </div>
              <button type="submit" class="btn btn-primary w-100">+ Add Institution</button>
            </form>
          </div>
        </div>
      </div>
    </div>`,
  });
