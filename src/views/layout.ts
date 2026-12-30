import type { AuthenticatedPrincipal } from "../http/router.js";
import { escapeHtml } from "./html.js";

export type NavKey =
  | "dashboard"
  | "transactions"
  | "expenses"
  | "projections"
  | "repair"
  | "admin";

export interface PageLayoutOptions {
  readonly title: string;
  readonly activeNav: NavKey;
  readonly user: AuthenticatedPrincipal | null;
  readonly body: string;
}

const formatUserLabel = (user: AuthenticatedPrincipal): string => {
  const fullName = `${user.firstName} ${user.lastName}`.trim();
  return fullName || user.email;
};

export const renderLayout = ({
  title,
  activeNav,
  user,
  body,
}: PageLayoutOptions): string => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(title)} — Finance Tracker</title>
    <link
      href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css"
      rel="stylesheet"
      integrity="sha384-QWTKZyjpPEjISv5WaRU9OFeRpok6YctnYmDr5pNlyT2bRjXh0JMhjY6hW+ALEwIH"
      crossorigin="anonymous"
    />
    <link href="/static/styles.css" rel="stylesheet" />
    <script
      type="module"
      src="https://cdn.jsdelivr.net/gh/starfederation/datastar@v1.0.0/bundles/datastar.js"
    ></script>
  </head>
  <body class="bg-light">
    <nav class="navbar navbar-expand navbar-dark bg-dark shadow-sm mb-4">
      <div class="container-fluid px-4">
        <a class="navbar-brand fw-semibold" href="/finance">Finance Tracker</a>
        <div class="navbar-nav me-auto">
          <a
            class="nav-link${activeNav === "dashboard" ? " active fw-semibold" : ""}"
            href="/finance"
          >Dashboard</a>
          <a
            class="nav-link${activeNav === "transactions" ? " active fw-semibold" : ""}"
            href="/finance/transactions"
          >Transactions</a>
          <a
            class="nav-link${activeNav === "expenses" ? " active fw-semibold" : ""}"
            href="/finance/expenses"
          >Expenses Report</a>
          <a
            class="nav-link${activeNav === "projections" ? " active fw-semibold" : ""}"
            href="/finance/projections"
          >Projections</a>
          <a
            class="nav-link${activeNav === "repair" ? " active fw-semibold" : ""}"
            href="/finance/repair"
          >Transaction Repair</a>
          ${
            !user || user.roles.includes("ADMIN")
              ? `<a
                  class="nav-link${activeNav === "admin" ? " active fw-semibold" : ""}"
                  href="/admin"
                >Admin</a>`
              : ""
          }
        </div>
        ${
          user
            ? `<div class="d-flex align-items-center gap-3">
                <span class="navbar-text small text-light-emphasis">${escapeHtml(formatUserLabel(user))}</span>
                <form method="POST" action="/logout" class="m-0">
                  <button type="submit" class="btn btn-outline-light btn-sm">Sign Out</button>
                </form>
              </div>`
            : ""
        }
      </div>
    </nav>
    <main class="container-fluid px-4 pb-5">
      ${body}
    </main>
  </body>
</html>`;
