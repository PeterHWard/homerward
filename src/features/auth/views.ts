import { escapeHtml } from "../../views/html.js";

export const renderLoginPage = (params: {
  readonly error?: string;
  readonly email?: string;
  readonly next: string;
}): string => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Sign In — Finance Tracker</title>
    <link
      href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css"
      rel="stylesheet"
      integrity="sha384-QWTKZyjpPEjISv5WaRU9OFeRpok6YctnYmDr5pNlyT2bRjXh0JMhjY6hW+ALEwIH"
      crossorigin="anonymous"
    />
    <link href="/static/styles.css" rel="stylesheet" />
  </head>
  <body class="bg-light d-flex align-items-center min-vh-100">
    <main class="container" style="max-width: 420px;">
      <div class="card shadow-sm">
        <div class="card-body p-4">
          <h1 class="h4 fw-semibold mb-1">Finance Tracker</h1>
          <p class="text-muted small mb-4">Sign in with your authorized account.</p>
          ${
            params.error
              ? `<div class="alert alert-danger py-2 small" role="alert">${escapeHtml(params.error)}</div>`
              : ""
          }
          <form method="POST" action="/login">
            <input type="hidden" name="next" value="${escapeHtml(params.next)}" />
            <div class="mb-3">
              <label class="form-label" for="login-email">Email</label>
              <input
                id="login-email"
                name="email"
                type="email"
                class="form-control"
                value="${escapeHtml(params.email ?? "")}"
                autocomplete="username"
                required
                autofocus
              />
            </div>
            <div class="mb-3">
              <label class="form-label" for="login-password">Password</label>
              <input
                id="login-password"
                name="password"
                type="password"
                class="form-control"
                autocomplete="current-password"
                required
              />
            </div>
            <button type="submit" class="btn btn-primary w-100">Sign In</button>
          </form>
        </div>
      </div>
    </main>
  </body>
</html>`;
