#!/usr/bin/env bash
# Steelmoth Full Antigravity Support — One-Liner Installer for Steelmoth Agent VM
#
# Usage (run inside your isolated Steelmoth Agent VM):
#   curl -fsSL https://raw.githubusercontent.com/canarybuilds/Steelmoth-Antigravity-Full/main/install.sh | bash
#
# Options / environment overrides:
#   --port <port>                HTTP listening port (default: 8097)
#   --bind <host>                Bind address (default: 127.0.0.1)
#   --dir <path>                 Install directory (default: $HOME/.local/share/steelmoth-antigravity-full)
#   AGY_FULL_SECRET=<hex>        Optional custom shared secret (auto-generated if omitted)
set -euo pipefail

REPO_SLUG="${STEELMOTH_AGY_FULL_REPO:-canarybuilds/Steelmoth-Antigravity-Full}"
REPO_URL="${STEELMOTH_AGY_FULL_URL:-https://github.com/${REPO_SLUG}.git}"
PORT="${PORT:-8097}"
HOST="${HOST:-127.0.0.1}"
INSTALL_DIR="${INSTALL_DIR:-${HOME}/.local/share/steelmoth-antigravity-full}"
SECRET_FILE="${HOME}/.config/steelmoth-antigravity-full/secret"

while [ $# -gt 0 ]; do
  case "$1" in
    --port) PORT="$2"; shift 2 ;;
    --bind) HOST="$2"; shift 2 ;;
    --dir) INSTALL_DIR="$2"; shift 2 ;;
    -h|--help) sed -n '2,11p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

command -v node >/dev/null 2>&1 || { echo "Error: Node.js 22+ is required inside the Agent VM." >&2; exit 1; }
command -v agy  >/dev/null 2>&1 || { echo "Error: Google Antigravity CLI (agy) is not installed yet. Install agy and run 'agy acp --login' first." >&2; exit 1; }

if [ -f "./package.json" ] && [ -f "./src/server.mjs" ]; then
  INSTALL_DIR="$(pwd)"
else
  command -v git >/dev/null 2>&1 || { echo "Error: git is required to clone ${REPO_URL}." >&2; exit 1; }
  if [ -d "${INSTALL_DIR}/.git" ]; then
    git -C "$INSTALL_DIR" pull --ff-only
  else
    mkdir -p "$(dirname "$INSTALL_DIR")"
    git clone "$REPO_URL" "$INSTALL_DIR"
  fi
fi

mkdir -p "$(dirname "$SECRET_FILE")"
if [ -n "${AGY_FULL_SECRET:-}" ]; then
  umask 077
  printf '%s' "$AGY_FULL_SECRET" > "$SECRET_FILE"
elif [ ! -f "$SECRET_FILE" ]; then
  umask 077
  node -e "process.stdout.write(require('crypto').randomBytes(24).toString('hex'))" > "$SECRET_FILE"
fi
chmod 600 "$SECRET_FILE"

echo ""
echo "Steelmoth Full Antigravity Support is ready inside your Agent VM."
echo "  Install dir   : ${INSTALL_DIR}"
echo "  Bridge URL    : http://${HOST}:${PORT}"
echo "  Shared Secret : stored in ${SECRET_FILE} (mode 0600)"
echo ""
echo "Start manually:"
echo "  HOST=${HOST} PORT=${PORT} AGY_FULL_SECRET=\"\$(cat '${SECRET_FILE}')\" node '${INSTALL_DIR}/src/server.mjs'"
echo ""
echo "Then connect in Steelmoth:"
echo "  1. Settings -> Connections -> Plugins -> Steelmoth Full Antigravity Support"
echo "  2. Settings -> Google (enable Full Antigravity Support, pick shared apps, models, and sleep timer)"
