#!/usr/bin/env bash
#
# Uni-directional SQLite sync: VPS -> local dev ONLY.
# Never modifies or pushes anything to the VPS database.
#
# How it works:
#   1. Takes a consistent, read-only online SQLite snapshot on the VPS using
#      Node's built-in `node:sqlite` (`VACUUM INTO`), safe while `homerward.service`
#      is running in WAL mode.
#   2. Downloads the snapshot over SCP into a local temp file and deletes the
#      temporary snapshot on the VPS.
#   3. Creates a timestamped backup of the existing local dev DB (unless --no-backup).
#   4. Replaces the local dev DB (and removes stale local -wal/-shm files).
#
# Connection settings are loaded via `../my-infra/lib/ssh-vps.sh`:
#   Required: VPS_IP, VPS_SSH_USER, ID_ED25519_PASS
#   Optional:
#     MY_INFRA_DIR            (default: $ROOT_DIR/../my-infra)
#     VPS_SSH_KEY             (default: $HOME/.ssh/id_ed25519)
#     VPS_HOMERWARD_DATA_DIR  (default: /webapp/homerward/data)
#     VPS_HOMERWARD_DB_PATH   (default: $VPS_HOMERWARD_DATA_DIR/homerward.db)
#     LOCAL_DB_PATH           (default: DB_PATH from .env, or ./data/homerward.db)
#     VPS_SERVICE_USER        (default: srvc)
#     VPS_NODE_BIN            (default: /usr/bin/node)
#
# Usage:
#   ./deployment/sync-dev.sh [options]
#
# Options:
#   -y, --yes         Skip confirmation prompt.
#       --dry-run     Inspect VPS DB stats without downloading or modifying local dev DB.
#       --no-backup   Do not create a timestamped backup of the existing local dev DB.
#   -h, --help        Show this help text.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
MY_INFRA_DIR="${MY_INFRA_DIR:-$ROOT_DIR/../my-infra}"
SSH_LIB="$MY_INFRA_DIR/lib/ssh-vps.sh"

ASSUME_YES=false
DRY_RUN=false
CREATE_BACKUP=true

while [[ $# -gt 0 ]]; do
  case "$1" in
    -y|--yes)
      ASSUME_YES=true
      shift
      ;;
    --dry-run)
      DRY_RUN=true
      shift
      ;;
    --no-backup)
      CREATE_BACKUP=false
      shift
      ;;
    -h|--help)
      grep '^#' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "Error: unknown option '$1'." >&2
      echo "Run with --help for usage." >&2
      exit 1
      ;;
  esac
done

# Resolve local DB_PATH from repo .env if present (without clobbering VPS vars)
LOCAL_ENV_DB_PATH=""
if [[ -f "$ROOT_DIR/.env" ]]; then
  LOCAL_ENV_DB_PATH="$(grep -E '^[[:space:]]*(export[[:space:]]+)?DB_PATH=' "$ROOT_DIR/.env" | tail -n 1 | sed -E 's/^[[:space:]]*(export[[:space:]]+)?DB_PATH=//; s/^["'\'']//; s/["'\'']$//' || true)"
fi

if [[ ! -f "$SSH_LIB" ]]; then
  echo "Error: shared SSH helper not found at '$SSH_LIB' (override with MY_INFRA_DIR)." >&2
  exit 1
fi

# shellcheck source=../../my-infra/lib/ssh-vps.sh
source "$SSH_LIB"

vps_load_env "$MY_INFRA_DIR" "$ROOT_DIR"
vps_require_env ID_ED25519_PASS VPS_IP VPS_SSH_USER

SSH_KEY="${VPS_SSH_KEY:-$HOME/.ssh/id_ed25519}"
SSH_TARGET="${VPS_SSH_USER}@${VPS_IP}"
REMOTE_DATA_DIR="${VPS_HOMERWARD_DATA_DIR:-/webapp/homerward/data}"
REMOTE_DB_PATH="${VPS_HOMERWARD_DB_PATH:-$REMOTE_DATA_DIR/homerward.db}"
SERVICE_USER="${VPS_SERVICE_USER:-srvc}"
REMOTE_NODE_BIN="${VPS_NODE_BIN:-/usr/bin/node}"

RAW_LOCAL_DB="${LOCAL_DB_PATH:-${LOCAL_ENV_DB_PATH:-./data/homerward.db}}"
if [[ "$RAW_LOCAL_DB" = /* ]]; then
  TARGET_LOCAL_DB="$RAW_LOCAL_DB"
else
  TARGET_LOCAL_DB="$ROOT_DIR/$RAW_LOCAL_DB"
fi

echo "About to sync SQLite database (UNI-DIRECTIONAL: VPS -> local dev):"
echo "  Source (VPS):  $SSH_TARGET:$REMOTE_DB_PATH (read-only snapshot)"
echo "  Target (dev):  $TARGET_LOCAL_DB"
echo "  Mode:          $([[ "$DRY_RUN" == true ]] && echo 'dry-run (no local changes)' || echo 'replace local dev DB')"
echo "  Local backup:  $([[ "$CREATE_BACKUP" == true ]] && echo 'yes (timestamped .bak)' || echo 'no (--no-backup)')"
echo
if [[ "$ASSUME_YES" != true && "$DRY_RUN" != true ]]; then
  read -r -p "Overwrite local dev DB with VPS snapshot? [y/N] " reply
  case "$reply" in
    y|Y|yes|YES) ;;
    *)
      echo "Aborted; local dev DB was not modified."
      exit 0
      ;;
  esac
fi

LOCAL_TMP_DB="$(mktemp "${TMPDIR:-/tmp}/homerward-vps-sync.XXXXXX.db")"
REMOTE_TMP_DB="/tmp/homerward-sync-$$.db"

cleanup() {
  rm -f "$LOCAL_TMP_DB"
  vps_cleanup_ssh_agent
}
trap cleanup EXIT

vps_start_ssh_agent "$SSH_KEY"

if [[ "$DRY_RUN" == true ]]; then
  echo "==> Inspecting remote VPS database (read-only)"
  ssh -tt -i "$SSH_KEY" "$SSH_TARGET" \
    "set -e; sudo -u '$SERVICE_USER' '$REMOTE_NODE_BIN' -e '
      const fs = require(\"node:fs\");
      const { DatabaseSync } = require(\"node:sqlite\");
      const p = process.argv[1];
      if (!fs.existsSync(p)) { console.error(\"Remote DB not found:\", p); process.exit(1); }
      const stat = fs.statSync(p);
      const db = new DatabaseSync(p, { readOnly: true });
      const tables = [\"users\", \"accounts\", \"credit_cards\", \"bank_transactions\", \"credit_card_transactions\", \"self_transfers\", \"account_sync_status\", \"relay_account_mappings\"];
      console.log(\"Remote DB:\", p, \"(\" + (stat.size / 1024).toFixed(1) + \" KB)\");
      for (const t of tables) {
        try {
          const r = db.prepare(\"SELECT COUNT(*) AS n FROM \" + t).get();
          console.log(\"  \" + t.padEnd(26) + r.n);
        } catch {}
      }
      db.close();
    ' '$REMOTE_DB_PATH'"
  echo "==> Dry-run complete; local dev DB was not modified."
  exit 0
fi

echo "==> Creating consistent read-only snapshot on VPS"
ssh -tt -i "$SSH_KEY" "$SSH_TARGET" \
  "set -e; \
   rm -f '$REMOTE_TMP_DB'; \
   sudo -u '$SERVICE_USER' '$REMOTE_NODE_BIN' -e '
     const fs = require(\"node:fs\");
     const { DatabaseSync } = require(\"node:sqlite\");
     const src = process.argv[1];
     const dst = process.argv[2];
     if (!fs.existsSync(src)) { console.error(\"Remote DB not found:\", src); process.exit(1); }
     const db = new DatabaseSync(src, { readOnly: true });
     db.exec(\"VACUUM INTO \x27\" + dst.replace(/\x27/g, \"\x27\x27\") + \"\x27\");
     db.close();
   ' '$REMOTE_DB_PATH' '$REMOTE_TMP_DB'; \
   sudo chmod 644 '$REMOTE_TMP_DB'"

echo "==> Downloading snapshot from VPS to local temp file"
scp -i "$SSH_KEY" "$SSH_TARGET:$REMOTE_TMP_DB" "$LOCAL_TMP_DB"

echo "==> Removing temporary snapshot from VPS"
ssh -i "$SSH_KEY" "$SSH_TARGET" "rm -f '$REMOTE_TMP_DB'" || true

echo "==> Verifying downloaded SQLite snapshot integrity"
node -e '
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(process.argv[1], { readOnly: true });
  const res = db.prepare("PRAGMA integrity_check").get();
  db.close();
  if (!res || res.integrity_check !== "ok") {
    console.error("SQLite integrity check failed:", res);
    process.exit(1);
  }
' "$LOCAL_TMP_DB"

mkdir -p "$(dirname "$TARGET_LOCAL_DB")"

if [[ "$CREATE_BACKUP" == true && -f "$TARGET_LOCAL_DB" ]]; then
  BACKUP_PATH="${TARGET_LOCAL_DB}.bak.$(date +%Y%m%d-%H%M%S)"
  echo "==> Backing up existing local dev DB to $BACKUP_PATH"
  cp -p "$TARGET_LOCAL_DB" "$BACKUP_PATH"
fi

echo "==> Installing VPS snapshot at $TARGET_LOCAL_DB"
rm -f "${TARGET_LOCAL_DB}-wal" "${TARGET_LOCAL_DB}-shm"
mv -f "$LOCAL_TMP_DB" "$TARGET_LOCAL_DB"
chmod 600 "$TARGET_LOCAL_DB"

echo "==> Sync complete (VPS -> local dev)."
