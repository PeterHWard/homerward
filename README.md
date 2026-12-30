# Finance Tracker (`homerward`)

A secure Node.js + TypeScript + Effect + Datastar + SQLite web application for tracking bank accounts, balances, and transaction history.

## Prerequisites

- **Node.js `>= 22.5`** (tested on Node `24.x`) for built-in `node:sqlite` (`DatabaseSync`).
- **npm** (bundled with Node.js).

## Setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Create your local `.env` file and set a strong `AUTH_COOKIE_SECRET`:

   ```bash
   cp .env.example .env
   ```

   Generate a secret:

   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

3. Provision a permissioned user in SQLite (there is no public self-registration):

   ```bash
   npm run manage-user -- upsert \
     --email you@example.com \
     --password 'ChooseAStrongPassword!' \
     --first Peter \
     --last Ward \
     --roles USER,ADMIN
   ```

   Other user management commands:

   ```bash
   npm run manage-user -- list
   npm run manage-user -- disable --email you@example.com
   npm run manage-user -- enable --email you@example.com
   ```

## Running the App

### Development (with auto-reload)

```bash
npm run dev
```

### Production Build

```bash
npm run build
npm start
```

Open `http://127.0.0.1:3000/finance` and sign in with your provisioned user.

## Features

- **SQLite-Backed Security**: PBKDF2-SHA512 password hashing, HMAC-SHA256 signed `HttpOnly` session cookies, active-user and role checks (`USER`/`ADMIN`), and security headers.
- **Bank Cards Dashboard (`/finance`)**:
  - Groups accounts into cards by bank/institution, with bank subtotals and overall checking/savings/total summaries.
  - Enforces unique user-defined account names, unique per-institution last four digits, and `checking`/`savings` account types.
  - Displays each account's current balance and balance date/time derived from its transaction history.
  - Flags accounts whose last transaction is more than 7 days old.
  - Supports live search, stale-only filtering, adding accounts, and recording transactions via Datastar SSE.
- **Account Detail & Transaction History (`/finance/accounts/:id`)**:
  - Full chronological transaction history with running balances, add/delete transaction actions, and account editing/deletion.
  - **CSV Upload**: Upload bank transaction CSVs (`Date,Description,Type,Amount,Current balance,Status`) with automatic chronological ordering, multiset duplicate detection on overlapping re-uploads, optional Pending inclusion, and optional opening-balance seeding when importing into an empty account.

## Development Commands

```bash
npm run typecheck   # TypeScript type checking
npm test            # Run Vitest test suite
npm run build       # Compile TypeScript to dist/
```

# VPS Deployment (`homerward.com`)

Runs behind Caddy (managed in the sibling `../my-infra` repo at `my-infra/caddy/Caddyfile`, proxying `homerward.com` → `127.0.0.1:3001`).

### Directories & Files on VPS

- App directory: `/webapp/homerward/app`
- Data directory (SQLite DB): `/webapp/homerward/data`
- App-specific env file: `/webapp/homerward/.env/env.sh`

### Deployment Files

- `deployment/setup-vps.sh` — one-time VPS bootstrap creating `/webapp/homerward/{app,data,.env}` and seeding `/webapp/homerward/.env/env.sh` from `deployment/app.env.example` with a generated `AUTH_COOKIE_SECRET`.
- `deployment/homerward.service` — `systemd` unit template (`User=srvc`) sourcing `/webapp/homerward/.env/env.sh`.
- `deployment/deploy-vps.sh` — builds `dist/`, rsyncs runtime artifacts to `/webapp/homerward/app`, runs `npm ci --omit=dev`, installs/restarts `homerward.service`, and optionally deploys the shared Caddyfile (`--install-caddy`).

### Commands

```bash
# Deploy app (build, sync, install prod deps, restart systemd)
./deployment/deploy-vps.sh

# Deploy app and also update/reload the shared Caddyfile via ../my-infra
./deployment/deploy-vps.sh --install-caddy

# Pull a read-only snapshot of the VPS SQLite DB down to local dev (uni-directional: VPS -> dev only)
npm run sync-dev
# Or preview remote DB row counts first without modifying local dev:
./deployment/sync-dev.sh --dry-run
```

Provision a user on the VPS after first deploy:

```bash
sudo -u srvc /bin/bash -lc 'set -a; source /webapp/homerward/.env/env.sh; cd /webapp/homerward/app && node dist/scripts/manage-user.js upsert --email you@example.com --password "ChooseAStrongPassword!" --roles USER,ADMIN'
```
