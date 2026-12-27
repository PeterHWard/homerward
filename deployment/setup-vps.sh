#!/usr/bin/env bash
#
# One-time VPS app bootstrap script for homerward (homerward.com).
# Assumes shared VPS prerequisites (Node.js 24+ and Caddy) are already installed
# via my-infra/vps/bootstrap-vps.sh.
#
# Run directly on the VPS as root:
#   sudo bash deployment/setup-vps.sh

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BASE_DIR="${BASE_DIR:-/webapp/homerward}"
APP_DIR="$BASE_DIR/app"
DATA_DIR="$BASE_DIR/data"
ENV_DIR="$BASE_DIR/.env"
ENV_FILE="$ENV_DIR/env.sh"
DEPLOY_USER="${DEPLOY_USER:-peter}"
SERVICE_USER="${SERVICE_USER:-srvc}"

if [[ "$(id -u)" -ne 0 ]]; then
  echo "Error: run this script as root (e.g. sudo bash $0)." >&2
  exit 1
fi

echo "==> Creating runtime and data directories under $BASE_DIR"
mkdir -p "$APP_DIR" "$DATA_DIR" "$ENV_DIR"
chown -R "$DEPLOY_USER:$DEPLOY_USER" "$APP_DIR"
chown -R "$SERVICE_USER:$SERVICE_USER" "$DATA_DIR"
chown "$DEPLOY_USER:$SERVICE_USER" "$ENV_DIR"
chmod 755 "$BASE_DIR" "$APP_DIR" "$DATA_DIR"
chmod 750 "$ENV_DIR"

echo "==> Checking app-specific env file at $ENV_FILE"
if [[ ! -f "$ENV_FILE" ]]; then
  cp "$SCRIPT_DIR/app.env.example" "$ENV_FILE"
  SECRET="$(openssl rand -hex 32)"
  sed -i "s|REPLACE_WITH_OPENSSL_RAND_HEX_32|$SECRET|" "$ENV_FILE"
  chown "$DEPLOY_USER:$SERVICE_USER" "$ENV_FILE"
  chmod 640 "$ENV_FILE"
  echo "Created $ENV_FILE with a generated AUTH_COOKIE_SECRET."
else
  echo "$ENV_FILE already exists; leaving untouched."
fi

echo "==> Bootstrap complete. Next:"
echo "  1. Run ./deployment/deploy-vps.sh --install-caddy from your local machine."
echo "  2. Provision your first user on the VPS:"
echo "     sudo -u $SERVICE_USER /bin/bash -lc 'set -a; source $ENV_FILE; cd $APP_DIR && node dist/scripts/manage-user.js upsert --email you@example.com --password \"...\" --roles USER,ADMIN'"
