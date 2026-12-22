#!/bin/bash
# script path: ~comuniway/bin/deploy_test.sh
# vps deploy test instance
# $1 - instance name

set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

cd "$SCRIPT_DIR"
. ./deploy_functions.sh
. ./functions.sh

INSTANCE_NAME="$1"
test_instance_name_check "${INSTANCE_NAME}"
HOME_DIR="/home/comuniway"
APP_DIR="${HOME_DIR}/app_test/${INSTANCE_NAME}"

echo "=== instance name is \"${INSTANCE_NAME}\""
echo "=== app work dir is \"${APP_DIR}\""

lock_operation "comuniway_deploy_test_${INSTANCE_NAME}"

TMP_DIR="$(mktemp -d ${HOME_DIR}/tmp.XXXXXXXX)"
function cleanup() {
  rm -rf -- "$TMP_DIR"
}
trap cleanup EXIT

archive_read "${TMP_DIR}"
archive_extract "${TMP_DIR}"
deploy_scripts_check "${TMP_DIR}"
service_file_check "${TMP_DIR}" "comuniway_test@.service"
service_file_check "${TMP_DIR}" "comuniway_dev_image.service"
service_comuniway_testing_stop "${INSTANCE_NAME}"
app_dir_clear "${APP_DIR}"

cd "$APP_DIR"
distributive_files_copy_to_dst_dir "${APP_DIR}" "${TMP_DIR}"
upload_dir_hardlink "${APP_DIR}"
db_drop_triggers "db_${INSTANCE_NAME}" "comuniway_test"
db_drop_tables "db_${INSTANCE_NAME}" "comuniway_test"
db_drop_functions "db_${INSTANCE_NAME}" "comuniway_test"
db_load_from_production "db_${INSTANCE_NAME}" comuniway_test
service_comuniway_testing_start "${INSTANCE_NAME}"

echo "=== deploy finished ==="
