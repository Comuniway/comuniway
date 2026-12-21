#!/usr/bin/env bash
# From the repository root, pass the backend tar from build_job.yaml.
# After a local backend build, omit the argument to package the files here.
set -euo pipefail

tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT

archive="${1:-}"
if [[ -z "$archive" ]]; then
  . ./config/dev/dev_functions.sh
  archive="$tmp/backend.tar"
  mkdir -p "$tmp/build/comuniway"
  backend_copy_files "$tmp/build/comuniway" .
  tar -cf "$archive" -C "$tmp/build" comuniway
fi

mkdir "$tmp/unpacked"
tar -xf "$archive" -C "$tmp/unpacked"
root="$tmp/unpacked/comuniway"

# Explicitly require the entry points even if a source glob stops matching one.
required=(
  backend/bin/{comuniway,migrate}
  backend/conf/server-config.toml
  config/comuniway{,_image,_dev,_dev_image,_test@}.service
  scripts/{deploy,deploy_dev,deploy_production,deploy_test,deploy_functions,functions}.sh
  scripts/{image_create,image_copy_executable,test_instance_clean}.sh
)
for file in "${required[@]}"; do
  if [[ ! -f "$root/$file" || ! -s "$root/$file" || -L "$root/$file" ]]; then
    echo "Missing or invalid archive file: comuniway/$file" >&2
    exit 1
  fi
done

# The VPS compares units and scripts byte for byte before replacing the app.
for unit in backend/config/comuniway*.service; do
  cmp "$unit" "$root/config/${unit##*/}"
done
if compgen -G "$root/*.service" > /dev/null; then
  echo 'Unexpected systemd unit at the archive root. Use comuniway/config/.' >&2
  exit 1
fi
diff -qr config/deploy/vps/bin "$root/scripts"
for script in "$root"/scripts/*.sh; do
  bash -n "$script"
done

for binary in comuniway migrate; do
  cmp "backend/target/$binary" "$root/backend/bin/$binary"
done
cmp backend/config/server-config.toml "$root/backend/conf/server-config.toml"
diff -qr backend/internal/repository/migrations "$root/backend/bin/migrations"
echo 'Verified backend binaries, configuration, migrations, systemd units and deployment scripts.'
