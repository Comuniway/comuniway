#!/bin/bash
# script path: ~comuniway/bin/image_create.sh
# container image create script
# $1 - instance name (production, dev, test1...)
# This script is used to create a new image for running cpplication.
set -Eeuo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

INSTANCE_NAME="$1"
if [[ -z "$INSTANCE_NAME" ]]; then
    echo "Error: image_create.sh: INSTANCE_NAME is not set."
    exit 1
fi
APP_DIR=""
case "${INSTANCE_NAME:-}" in
    dev)
        APP_DIR="/home/comuniway/app_dev"
        ;;
    test1)
        APP_DIR="/home/comuniway/app_test/test1"
        ;;
    test2)
        APP_DIR="/home/comuniway/app_test/test2"
        ;;
    test3)
        APP_DIR="/home/comuniway/app_test/test3"
        ;;
    production)
        APP_DIR="/home/comuniway/app"
        ;;
    *)
	    echo "image_create.sh: Unknown instance name: ${INSTANCE_NAME:-}" >&2
        echo "Available instance names: dev, test1, test2, test3, production" >&2
	    exit 0
        ;;
esac

. "$SCRIPT_DIR/functions.sh"
. "$SCRIPT_DIR/deploy_functions.sh"

IMAGE_DIR="${APP_DIR}/image"
image_dir_create "${IMAGE_DIR}"
image_copy_application_files "${IMAGE_DIR}" "${APP_DIR}"
# create symbolic links for binary (`ps afx` will show instance name in process list)
case "${INSTANCE_NAME:-}" in
    dev)
        ln -s /app/bin/comuniway "${IMAGE_DIR}/app/bin/comuniway_dev"
        ;;
    test1)
        ln -s /app/bin/comuniway "${IMAGE_DIR}/app/bin/comuniway_test1"
        ;;
    test2)
        ln -s /app/bin/comuniway "${IMAGE_DIR}/app/bin/comuniway_test2"
        ;;
    test3)
        ln -s /app/bin/comuniway "${IMAGE_DIR}/app/bin/comuniway_test3"
        ;;
esac
image_copy_etc_files "$IMAGE_DIR"
