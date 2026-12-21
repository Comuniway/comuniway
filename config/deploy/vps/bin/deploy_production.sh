#!/bin/bash
# vps deploy production
# script path: ~comuniway/bin/deploy_production.sh

set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

. "$SCRIPT_DIR/functions.sh"
. "$SCRIPT_DIR/deploy_functions.sh"

HOME_DIR="/home/comuniway"
APP_DIR="${HOME_DIR}/app"
BACKUP_DIR="$HOME_DIR/backup"

cd "$HOME_DIR"
lock_operation "comuniway_deploy_production"

TMP_DIR="$(mktemp -d ${HOME_DIR}/tmp.XXXXXXXX)"
function cleanup() {
  rm -rf -- "$TMP_DIR"
}
trap cleanup EXIT

archive_read "${TMP_DIR}"
archive_extract "${TMP_DIR}"
service_file_check "${TMP_DIR}" "comuniway.service"
service_comuniway_production_stop
app_backup "${BACKUP_DIR}" "${APP_DIR}"
app_dir_clear "${APP_DIR}"

# mkdir -p "${APP_DIR}"
# chmod 755 "${APP_DIR}"
cd "$APP_DIR"
distributive_files_copy_to_dst_dir "${APP_DIR}" "${TMP_DIR}"
upload_dir_symlink "${APP_DIR}/backend" "$HOME_DIR/upload"
service_comuniway_production_start

echo '=== Comuniway production started ==='
