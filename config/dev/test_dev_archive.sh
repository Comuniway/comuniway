#!/usr/bin/env bash
# Run from the repository root after building the backend.
set -euo pipefail
. ./config/dev/dev_functions.sh

tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
manifest="$PWD/config/deploy/vps/dev/SHA256SUMS"
dev="$tmp/dev/comuniway"
standard="$tmp/standard/comuniway"
mkdir -p "$dev" "$standard"
backend_copy_files "$dev" . true
backend_copy_files "$standard" .

# Exercise the exact paths read by deploy_scripts_check and service_file_check.
tar -cf "$tmp/backend.tar" -C "$tmp/dev" comuniway
tar -xf "$tmp/backend.tar" -C "$tmp"
unpacked="$tmp/comuniway"
(cd "$unpacked" && sha256sum --check --quiet "$manifest")
for unit in comuniway_dev.service comuniway_dev_image.service; do
  cmp "config/deploy/vps/dev/config/$unit" "$unpacked/config/$unit"
done
for script in deploy deploy_dev deploy_functions functions image_create image_copy_executable; do
  bash -n "$unpacked/scripts/$script.sh"
done
[[ ! -e "$unpacked/comuniway_dev.service" ]]
[[ ! -e "$standard/config" && ! -e "$standard/scripts" ]]
for unit in backend/config/comuniway*.service; do
  cmp "$unit" "$standard/${unit##*/}"
done
diff -qr "$standard/backend" "$unpacked/backend"
echo 'Dev and standard backend archive layouts verified.'
