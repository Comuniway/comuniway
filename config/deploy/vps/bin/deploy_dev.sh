#!/bin/bash
# vps deploy development script
# script path: ~comuniway/bin/deploy_dev.sh

set -Eeuo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

. "$SCRIPT_DIR/functions.sh"
. "$SCRIPT_DIR/deploy_functions.sh"

HOME_DIR="/home/comuniway"
APP_DIR="${HOME_DIR}/app_dev"

cd "$HOME_DIR"
lock_operation "comuniway_deploy_development"

TMP_DIR="$(mktemp -d ${HOME_DIR}/tmp.XXXXXXXX)"
function cleanup() {
  rm -rf -- "$TMP_DIR"
}
trap cleanup EXIT

archive_read "${TMP_DIR}"
archive_extract "${TMP_DIR}"
deploy_scripts_check "${TMP_DIR}"
service_file_check "${TMP_DIR}" "comuniway_dev.service"
service_file_check "${TMP_DIR}" "comuniway_dev_image.service"
service_comuniway_development_stop
app_dir_clear "${APP_DIR}"

# mkdir -p "${APP_DIR}"
# chmod 755 "${APP_DIR}"
cd "$APP_DIR"
distributive_files_copy_to_dst_dir "${APP_DIR}" "${TMP_DIR}"
upload_dir_symlink "${APP_DIR}/backend" "$HOME_DIR/upload_dev"
service_comuniway_development_start

echo '=== Comuniway development started ==='
