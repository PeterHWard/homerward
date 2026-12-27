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
