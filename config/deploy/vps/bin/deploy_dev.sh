#!/bin/bash
# vps deploy development script
# script path: ~comunicore/bin/deploy_dev.sh

set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

. "$SCRIPT_DIR/functions.sh"
. "$SCRIPT_DIR/deploy_functions.sh"

HOME_DIR="/home/comunicore"
APP_DIR="${HOME_DIR}/app_dev"

cd "$HOME_DIR"
lock_operation "comunicore_deploy_development"

TMP_DIR="$(mktemp -d ${HOME_DIR}/tmp.XXXXXXXX)"
function cleanup() {
  rm -rf -- "$TMP_DIR"
}
trap cleanup EXIT

archive_read "${TMP_DIR}"
archive_extract "${TMP_DIR}"
#service_file_check "${TMP_DIR}"
service_comunicore_development_stop
#app_backup "${BACKUP_DIR}" "${APP_DIR}"
app_dir_clear "${APP_DIR}"

mv "${TMP_DIR}" "${APP_DIR}"
chmod 755 "${APP_DIR}"
cd "$APP_DIR"
distributive_files_copy_to_dst_dir "${APP_DIR}"
upload_dir_symlink "${APP_DIR}/backend" "/home/comunicore/upload_dev"
service_comunicore_development_start

echo '=== Comuniway development started ==='
