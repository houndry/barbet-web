#!/usr/bin/env bash
# Sync BarbetWeb's local assets/ mirror to the barbet-models R2 bucket.
# Usage: ./sync-assets.sh [extra rclone flags...]   e.g. ./sync-assets.sh --dry-run
set -euo pipefail

cd "$(dirname "$0")"

if ! command -v rclone >/dev/null 2>&1; then
  echo "sync-assets: rclone is not installed (install it and configure the 'r2' remote)." >&2
  exit 127
fi

REMOTE="${BARBET_ASSETS_REMOTE:-r2:barbet-models/assets}"
echo "Syncing $(pwd)/assets -> ${REMOTE}"
exec rclone copy assets "$REMOTE" \
  --checksum \
  --header "Cache-Control: public, max-age=604800, immutable" \
  --progress \
  "$@"
