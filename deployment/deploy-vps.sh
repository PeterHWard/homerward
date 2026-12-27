#!/usr/bin/env bash
#
# Build homerward, push it to the VPS, and (re)start it via systemd.
#
# VPS layout:
#   /webapp/homerward/app           (deployed Node.js app)
#   /webapp/homerward/data          (SQLite database: homerward.db)
#   /webapp/homerward/.env/env.sh   (app-specific production env)
#
# Steps:
#   1. Compile TypeScript (`npm run build`).
#   2. Ensure remote directories exist under `$VPS_HOMERWARD_BASE_DIR`.
#   3. rsync `dist/`, `db/`, `public/`, `package.json`, and `package-lock.json`
#      to `$VPS_HOMERWARD_APP_DIR` (preserving remote `node_modules` and `.env`).
#   4. Run `npm ci --omit=dev` on the VPS.
#   5. Render and install `deployment/homerward.service` and restart it.
#   6. Optionally (`--install-caddy`) delegate to `$MY_INFRA_DIR/caddy/deploy-caddy.sh`
#      to validate, install, and reload the shared Caddyfile.
#
# Connection settings are loaded via `../my-infra/lib/ssh-vps.sh` from:
#   ../nyc311-helper/.env/env.sh, ../my-infra/.env/env.sh, ./.env/env.sh, or $ENV_FILE
#   Required: VPS_IP, VPS_SSH_USER, ID_ED25519_PASS
#   Optional:
#     MY_INFRA_DIR            (default: $ROOT_DIR/../my-infra)
#     VPS_SSH_KEY             (default: $HOME/.ssh/id_ed25519)
#     VPS_HOMERWARD_BASE_DIR  (default: /webapp/homerward)
#     VPS_HOMERWARD_APP_DIR   (default: $VPS_HOMERWARD_BASE_DIR/app)
#     VPS_HOMERWARD_DATA_DIR  (default: $VPS_HOMERWARD_BASE_DIR/data)
#     VPS_HOMERWARD_ENV_FILE  (default: $VPS_HOMERWARD_BASE_DIR/.env/env.sh)
#     VPS_SERVICE_USER        (default: srvc)
#     VPS_NODE_BIN            (default: /usr/bin/node)
#
# Usage:
#   ./deployment/deploy-vps.sh [options]
#
# Options:
#   -y, --yes             Skip confirmation prompt.
#       --skip-build      Reuse existing dist/ instead of running npm run build.
#       --no-restart      Push files and install deps without restarting systemd.
#       --install-caddy   Also deploy shared Caddyfile via ../my-infra/caddy/deploy-caddy.sh.
#   -h, --help            Show this help text.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
SERVICE_NAME="homerward.service"
SERVICE_TEMPLATE="$SCRIPT_DIR/homerward.service"
MY_INFRA_DIR="${MY_INFRA_DIR:-$ROOT_DIR/../my-infra}"
SSH_LIB="$MY_INFRA_DIR/lib/ssh-vps.sh"
CADDY_DEPLOY_SCRIPT="$MY_INFRA_DIR/caddy/deploy-caddy.sh"

# --- Help / args -------------------------------------------------------------
ASSUME_YES=false
SKIP_BUILD=false
RESTART=true
INSTALL_CADDY=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    -y|--yes)
      ASSUME_YES=true
      shift
      ;;
    --skip-build)
      SKIP_BUILD=true
      shift
      ;;
    --no-restart)
      RESTART=false
      shift
      ;;
    --install-caddy)
      INSTALL_CADDY=true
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

# --- Environment -------------------------------------------------------------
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
REMOTE_BASE_DIR="${VPS_HOMERWARD_BASE_DIR:-/webapp/homerward}"
REMOTE_APP_DIR="${VPS_HOMERWARD_APP_DIR:-$REMOTE_BASE_DIR/app}"
REMOTE_DATA_DIR="${VPS_HOMERWARD_DATA_DIR:-$REMOTE_BASE_DIR/data}"
REMOTE_ENV_FILE="${VPS_HOMERWARD_ENV_FILE:-$REMOTE_BASE_DIR/.env/env.sh}"
SERVICE_USER="${VPS_SERVICE_USER:-srvc}"
REMOTE_NODE_BIN="${VPS_NODE_BIN:-/usr/bin/node}"

if [[ ! -f "$SERVICE_TEMPLATE" ]]; then
  echo "Error: systemd unit template not found: $SERVICE_TEMPLATE" >&2
  exit 1
fi

if [[ "$INSTALL_CADDY" == true && ! -f "$CADDY_DEPLOY_SCRIPT" ]]; then
  echo "Error: shared Caddy deploy script not found at '$CADDY_DEPLOY_SCRIPT' (override with MY_INFRA_DIR)." >&2
  exit 1
fi

# --- Confirmation ------------------------------------------------------------
echo "About to build and deploy homerward to the VPS:"
echo "  Host:          $SSH_TARGET"
echo "  Remote app:    $REMOTE_APP_DIR"
echo "  Remote data:   $REMOTE_DATA_DIR"
echo "  Remote env:    $REMOTE_ENV_FILE"
echo "  Service:       $SERVICE_NAME (user=$SERVICE_USER, node=$REMOTE_NODE_BIN)"
echo "  Build:         $([[ "$SKIP_BUILD" == true ]] && echo 'reuse existing dist/' || echo 'npm run build')"
echo "  Restart:       $([[ "$RESTART" == true ]] && echo 'yes (systemctl restart)' || echo 'no (--no-restart)')"
echo "  Caddyfile:     $([[ "$INSTALL_CADDY" == true ]] && echo 'deploy via my-infra' || echo 'unchanged')"
echo
if [[ "$ASSUME_YES" != true ]]; then
  read -r -p "Proceed with deploy? [y/N] " reply
  case "$reply" in
    y|Y|yes|YES) ;;
    *)
      echo "Aborted; nothing was built or deployed."
      exit 0
      ;;
  esac
fi

# --- Build -------------------------------------------------------------------
if [[ "$SKIP_BUILD" != true ]]; then
  echo "==> Building homerward (npm run build)"
  (cd "$ROOT_DIR" && npm run build)
fi

if [[ ! -f "$ROOT_DIR/dist/index.js" ]]; then
  echo "Error: compiled entrypoint not found: $ROOT_DIR/dist/index.js" >&2
  exit 1
fi

# --- SSH Agent ---------------------------------------------------------------
RENDERED_UNIT="$(mktemp)"
cleanup() {
  rm -f "$RENDERED_UNIT"
  vps_cleanup_ssh_agent
}
trap cleanup EXIT

vps_start_ssh_agent "$SSH_KEY"

# --- Remote Directories & Sync -----------------------------------------------
echo "==> Ensuring remote directories exist under $REMOTE_BASE_DIR"
ssh -tt -i "$SSH_KEY" "$SSH_TARGET" \
  "set -e; \
   sudo mkdir -p '$REMOTE_APP_DIR' '$REMOTE_DATA_DIR' '$REMOTE_BASE_DIR/.env'; \
   sudo chown -R '$VPS_SSH_USER' '$REMOTE_APP_DIR'; \
   sudo chown -R '$SERVICE_USER' '$REMOTE_DATA_DIR'"

echo "==> Syncing runtime artifacts to $SSH_TARGET:$REMOTE_APP_DIR"
rsync -az --delete --chmod=a+rX \
  --exclude='/.env' \
  --exclude='/node_modules' \
  -e "ssh -i $SSH_KEY" \
  "$ROOT_DIR/dist" \
  "$ROOT_DIR/db" \
  "$ROOT_DIR/public" \
  "$ROOT_DIR/package.json" \
  "$ROOT_DIR/package-lock.json" \
  "$SSH_TARGET:$REMOTE_APP_DIR/"

echo "==> Installing production dependencies on VPS (npm ci --omit=dev)"
ssh -i "$SSH_KEY" "$SSH_TARGET" \
  "set -e; cd '$REMOTE_APP_DIR'; npm ci --omit=dev; chmod -R a+rX '$REMOTE_APP_DIR'"

# --- Optional Caddyfile Install ----------------------------------------------
if [[ "$INSTALL_CADDY" == true ]]; then
  echo "==> Deploying shared Caddyfile via $CADDY_DEPLOY_SCRIPT"
  bash "$CADDY_DEPLOY_SCRIPT" --yes
fi

# --- Systemd Service ---------------------------------------------------------
if [[ "$RESTART" != true ]]; then
  echo "==> Files deployed; skipping service restart (--no-restart)."
else
  sed \
    -e "s|@USER@|$SERVICE_USER|g" \
    -e "s|@APP_DIR@|$REMOTE_APP_DIR|g" \
    -e "s|@ENV_FILE@|$REMOTE_ENV_FILE|g" \
    -e "s|@NODE_BIN@|$REMOTE_NODE_BIN|g" \
    "$SERVICE_TEMPLATE" > "$RENDERED_UNIT"

  echo "==> Uploading systemd unit to $SSH_TARGET:/tmp/$SERVICE_NAME"
  scp -i "$SSH_KEY" "$RENDERED_UNIT" "$SSH_TARGET:/tmp/$SERVICE_NAME"

  echo "==> Installing unit and restarting $SERVICE_NAME (sudo on VPS)"
  ssh -tt -i "$SSH_KEY" "$SSH_TARGET" \
    "set -e; \
     sudo install -m 0644 '/tmp/$SERVICE_NAME' '/etc/systemd/system/$SERVICE_NAME'; \
     rm -f '/tmp/$SERVICE_NAME'; \
     sudo systemctl daemon-reload; \
     sudo systemctl enable '$SERVICE_NAME'; \
     sudo systemctl restart '$SERVICE_NAME'; \
     sudo systemctl --no-pager --full status '$SERVICE_NAME' || true"
fi

echo "==> Deploy complete."
