#!/bin/bash

function test_instance_name_check() {
  local INSTANCE_NAME="$1"
  if [[ -z "$INSTANCE_NAME" ]];
  then
      echo "!!! error: test_instance_name_check got empty instance name" >&2
      exit 1
  fi

  case "${INSTANCE_NAME:-}" in
    test1)
        echo "will deploy \"test1\" instance"
        ;;
    test2)
        echo "will deploy \"test2\" instance"
        ;;
    test3)
        echo "will deploy \"test3\" instance"
        ;;
    *)
        echo "usage: $0 test1|test2|test3"
        exit 1
        ;;
  esac
  echo "=== instance name check OK (${INSTANCE_NAME}) ==="
}
function service_comuniway_production_start() {
  systemctl start "comuniway.service"
  echo "=== started Comuniway production service ==="
}
function service_comuniway_production_stop() {
  systemctl stop "comuniway.service"

  echo "== Comuniway production service stopped ... OK"
}
function service_comuniway_development_start() {
  systemctl start "comuniway_dev.service"
  echo "=== started Comuniway development service ==="
}
function service_comuniway_development_stop() {
  systemctl stop "comuniway_dev.service"

  echo "== Comuniway development service stopped ... OK"
}

# start comuniway_test@${INSTANCE_NAME}.service
function service_comuniway_testing_start() {
  local INSTANCE_NAME="$1"
  if [[ -z "$INSTANCE_NAME" ]];
  then
      echo "!!! error: service_comuniway_testing_start got empty instance name" >&2
      exit 1
  fi
  systemctl start "comuniway_test@${INSTANCE_NAME}.service"
  echo "=== starting test instance ${INSTANCE_NAME} ==="
}
# stop comuniway_test@${INSTANCE_NAME}.service
function service_comuniway_testing_stop() {
  local INSTANCE_NAME="$1"
  if [[ -z "$INSTANCE_NAME" ]];
  then
      echo "!!! error: service_comuniway_testing_stop got empty instance name" >&2
      exit 1
  fi
  systemctl stop "comuniway_test@${INSTANCE_NAME}.service" || true

  echo "== previous service version stopped ... OK"
}
# app_backup BACKUP_DIR APP_DIR
function app_backup () {
  local BACKUP_DIR="$1"
  if [[ -z "$BACKUP_DIR" ]];
  then
      echo "!!! error: app_backup got empty backup dir" >&2
      exit 1
  fi
  local APP_DIR="$2"
  if [[ -z "$APP_DIR" ]];
  then
      echo "!!! error: app_backup got empty app dir" >&2
      exit 1
  fi
  echo "=== backuping work dir ${APP_DIR} to ${BACKUP_DIR} ==="
  # remove dirs older 8 days except last two
  find "${BACKUP_DIR}" -maxdepth 1 -mindepth 1 -type d -mtime +7 -printf '%T@ %p\0' \
    | sort -znr \
    | tail -zn +3 \
    | cut -zd' ' -f2- \
    | xargs -0r rm -rf --
  # create backup dir
  local CURRENT_BACKUP_DIR
  CURRENT_BACKUP_DIR="${BACKUP_DIR}/$(date +%s)"
  echo "CURRENT_BACKUP_DIR = ${CURRENT_BACKUP_DIR}"
  mkdir -p "${CURRENT_BACKUP_DIR}"
  # copy app work dir
  cp -a "${APP_DIR}"/{backend,frontend} "${CURRENT_BACKUP_DIR}/"
  # hardlink upload dir
  [ -e "$CURRENT_BACKUP_DIR/upload" ] && rm -f "$CURRENT_BACKUP_DIR/upload"
  upload_dir_hardlink "${CURRENT_BACKUP_DIR}"
  # backup database
  db_dump_production "${CURRENT_BACKUP_DIR}"

  echo "=== Work dir ${APP_DIR} backuped ==="
  ls -al "${CURRENT_BACKUP_DIR}"
}
function app_dir_clear() {
  local APP_DIR="$1"
  if [[ -z "$APP_DIR" ]];
  then
      echo "!!! error: app_dir_clear got empty app work dir" >&2
      exit 1
  fi
  echo "=== clearing work dir ${APP_DIR} ==="
  rm -rf "${APP_DIR}"/{backend,frontend,upload}
  ls -la "${APP_DIR}" || echo "No APP_DIR $APP_DIR"
  mkdir -p "${APP_DIR}"
  chmod 755 "${APP_DIR}"
  echo "=== Work dir ${APP_DIR} cleared ==="
}
# archive_read APP_DIR
function archive_read() {
  local APP_DIR="$1"
  if [[ -z "$APP_DIR" ]];
  then
      echo "!!! error: archive_read got empty app dir" >&2
      exit 1
  fi
  echo "=== loading archive ==="
  cat > "${APP_DIR}/comuniway.tar.xz"

  echo "=== got archive ==="
  ls -la "${APP_DIR}/comuniway.tar.xz"
}
function archive_extract() {
  local ARCHIVE_DIR="$1"
  if [[ -z "$ARCHIVE_DIR" ]];
  then
      echo "!!! error: archive_extract got empty app archive dir" >&2
      exit 1
  fi

  pushd . || exit 1
  cd "$ARCHIVE_DIR" || exit 1
  tar xf "./comuniway.tar.xz"
  rm -f "./comuniway.tar.xz"
  popd || exit 1

  echo "=== extracted ==="
  ls -la "${ARCHIVE_DIR}"
}
function service_files_check() {
  local ARCHIVE_DIR="$1"
  if [[ -z "$ARCHIVE_DIR" ]];
  then
      echo "!!! error: service_file_check got empty archive dir" >&2
      exit 1
  fi

  for f in "${ARCHIVE_DIR}/comuniway/config/"*;
  do
    [[ -e "$f" ]] || continue
    service_file="${f##*/}"
    echo "=== checking service file ${service_file} ==="

    if ! diff -q "/etc/systemd/system/$service_file" "${ARCHIVE_DIR}/comuniway/config/$service_file";
    then
      trap - EXIT
      diff -u "/etc/systemd/system/$service_file" "${ARCHIVE_DIR}/comuniway/config/$service_file";
      echo "error new and installed $service_file differs"
      echo "manual fix required"
      echo "deploy stopped"
      exit 1
    fi
    echo "=== $service_file file not changed - OK ==="
  done
}
function deploy_scripts_check() {
  echo "=== checking deploy scripts ==="
  local ARCHIVE_DIR="$1"
  if [[ -z "$ARCHIVE_DIR" ]];
  then
      echo "!!! error: deploy_scripts_check got empty archive dir" >&2
      exit 1
  fi

  for f in "${ARCHIVE_DIR}/comuniway/scripts/"*;
  do
    [[ -e "$f" ]] || continue
    service_file="${f##*/}"
    if ! diff -q "/home/comuniway/bin/$service_file" "$f";
    then
      trap - EXIT
      diff -u "/home/comuniway/bin/$service_file" "$f";
      echo "error new and installed $service_file differs"
      echo "manual fix required"
      echo "deploy stopped"
      exit 1
    fi
    echo "=== $service_file deploy script file not changed - OK ==="
  done
}
# distributive_files_copy_to_dst_dir APP_DIR ARCHIVE_DIR
function distributive_files_copy_to_dst_dir() {
  local APP_DIR="$1"
  if [[ -z "$APP_DIR" ]];
  then
      echo "!!! error: distributive_files_copy_to_dst_dir got empty app dir" >&2
      exit 1
  fi
  local ARCHIVE_DIR="$2"
  if [[ -z "$ARCHIVE_DIR" ]];
  then
      echo "!!! error: distributive_files_copy_to_dst_dir got empty archive dir" >&2
      exit 1
  fi

  mv "${ARCHIVE_DIR}"/comuniway/{backend,frontend} .
  chmod 750 ./backend/bin/{comuniway,migrate}

  echo "=== distributive files copied to app dir ==="
  ls -la "${APP_DIR}"
}
# image_copy_application_files IMAGE_DIR APP_DIR
# copy binary, bibs and other app files to the image directory
function image_copy_application_files() {
  local IMAGE_DIR="$1"
  if [[ -z "$IMAGE_DIR" ]];
  then
      echo "!!! error: image_copy_application_files got empty image dir" >&2
      exit 1
  fi
  local APP_DIR="$2"
  if [[ -z "$APP_DIR" ]];
  then
      echo "!!! error: image_copy_application_files got empty app dir" >&2
      exit 1
  fi

  if [[ -z "$SCRIPT_DIR" ]];
  then
      echo "!!! error: image_copy_application_files got empty script dir" >&2
      exit 1
  fi

  "$SCRIPT_DIR/image_copy_executable.sh" --link --target /app/bin "${IMAGE_DIR}" "$APP_DIR/backend/bin/comuniway"
  echo "comuniway executable with libs copied to ${IMAGE_DIR}/app"
  "$SCRIPT_DIR/image_copy_executable.sh" --link --target /app/bin "${IMAGE_DIR}" "$APP_DIR/backend/bin/migrate"
  echo "migrate executable with libs copied to ${IMAGE_DIR}/app"
  cp -RLl "$APP_DIR"/backend/{bin,conf} "${IMAGE_DIR}/app"

  echo "=== application files copied to image dir ==="
}
# image_copy_etc_files IMAGE_DIR
# copy /etc files to the image directory
function image_copy_etc_files() {
  local IMAGE_DIR="$1"
  if [[ -z "$IMAGE_DIR" ]];
  then
      echo "!!! error: image_copy_etc_files got empty image dir" >&2
      exit 1
  fi

  install -d "${IMAGE_DIR}/etc"
  cp -lL /etc/localtime "${IMAGE_DIR}/etc/localtime"
  cp -lL /etc/resolv.conf "${IMAGE_DIR}/etc/resolv.conf"
  cp -lL /etc/hosts "${IMAGE_DIR}/etc/hosts"
  cp -lL /etc/hostname "${IMAGE_DIR}/etc/hostname"
  cp -lL /etc/nsswitch.conf "${IMAGE_DIR}/etc/nsswitch.conf"

  echo "=== etc files copied to image dir ==="
}
# image_dir_create "${APP_DIR}/image"
function image_dir_create() {
  local IMAGE_DIR="$1"
  if [[ -z "$IMAGE_DIR" ]];
  then
      echo "!!! error: image_dir_create got empty image dir" >&2
      exit 1
  fi

  rm -rf "${IMAGE_DIR:?IMAGE_DIR is empty}"
  mkdir -p "${IMAGE_DIR}"

  echo "=== image dir created ==="
}
# upload_dir_hardlink APP_DIR
function upload_dir_hardlink() {
  local APP_DIR="$1"
  if [[ -z "$APP_DIR" ]];
  then
      echo "!!! error: upload_dir_hardlink got empty app work dir" >&2
      exit 1
  fi

  ( cd "${APP_DIR}/backend" || exit
    [ -e "upload" ] && rm -rf upload
    mkdir upload && cd upload
    cp -RLl /home/comuniway/upload/./ .
  )
  echo "=== upload directory hardlinked to instance ==="
  echo "directory list head (note link count 2 or more)"
  ls -la "${APP_DIR}/backend/upload/" | head
}
# upload_dir_symlink BACKEND_DIR UPLOAD_DIR
function upload_dir_symlink() {
  local BACKEND_DIR="$1"
  if [[ -z "$BACKEND_DIR" ]];
  then
      echo "!!! error: upload_dir_symlink got empty backend dir" >&2
      exit 1
  fi
  local UPLOAD_DIR="$2"
  if [[ -z "$UPLOAD_DIR" ]];
  then
      echo "!!! error: upload_dir_symlink got empty upload dir" >&2
      exit 1
  fi

  echo "=== Current BACKEND_DIR content ==="
  ls -la "$BACKEND_DIR" || echo "No BACKEND_DIR $BACKEND_DIR"
  ls -la "$BACKEND_DIR/upload" || echo "No $BACKEND_DIR/upload"
  [ -e "$BACKEND_DIR/upload" ] && rm -rf "$BACKEND_DIR/upload"
  ln -s "$UPLOAD_DIR" "$BACKEND_DIR/upload"
  echo "=== upload directory symlinked ==="
  echo "directory list head (note dir not empty)"
  ls -la "${BACKEND_DIR}/upload/" | head
}

function db_drop_triggers() {
  echo "=== dropping triggers ==="
  local DB_NAME="$1"
  if [[ -z "$DB_NAME" ]];
  then
      echo "!!! error: db_drop_triggers got empty db name" >&2
      exit 1
  fi

  local DB_USER="$2"
  if [[ -z "$DB_USER" ]];
  then
      echo "!!! error: db_drop_triggers got empty user name" >&2
      exit 1
  fi

  psql -h localhost -p 5432 "${DB_NAME}" "${DB_USER}" << "DROP_TRIGGERS_SQL"
DO $$
DECLARE
    r RECORD;
BEGIN
    FOR r IN
        SELECT
            event_object_schema AS schema_name,
            event_object_table AS table_name,
            trigger_name
        FROM information_schema.triggers
        WHERE trigger_schema NOT IN ('pg_catalog', 'information_schema')
    LOOP
        EXECUTE format(
            'DROP TRIGGER IF EXISTS %I ON %I.%I CASCADE',
            r.trigger_name,
            r.schema_name,
            r.table_name
        );
    END LOOP;
END $$;
DROP_TRIGGERS_SQL
  echo "=== triggers dropped ==="
}
function db_drop_tables() {
  echo "=== dropping tables ==="
  local DB_NAME="$1"
  if [[ -z "$DB_NAME" ]];
  then
      echo "!!! error: db_drop_tables got empty db name" >&2
      exit 1
  fi

  local DB_USER="$2"
  if [[ -z "$DB_USER" ]];
  then
      echo "!!! error: db_drop_tables got empty user name" >&2
      exit 1
  fi

  psql -h localhost -p 5432 "${DB_NAME}" "${DB_USER}" << "DROP_TABLES_SQL"
  do $$
  declare
    l_stmt text;
  begin
    select 'drop table ' || string_agg(format('%I.%I', schemaname, tablename), ',') || ' CASCADE'
      into l_stmt
    from pg_tables
    where schemaname in ('public');
    if l_stmt is not null then
      RAISE NOTICE 'Executing statement: %', l_stmt;
      execute l_stmt;
    end if;
  end;
$$;
DROP_TABLES_SQL
  echo "=== tables dropped ==="
}
function db_drop_functions() {
  echo "=== dropping functions ==="
  local DB_NAME="$1"
  if [[ -z "$DB_NAME" ]];
  then
      echo "!!! error: db_drop_functions got empty db name" >&2
      exit 1
  fi

  local DB_USER_NAME="$2"
  if [[ -z "$DB_USER_NAME" ]];
  then
      echo "!!! error: db_drop_functions got empty user name" >&2
      exit 1
  fi

  psql -h localhost -p 5432 "${DB_NAME}" "${DB_USER_NAME}" << "DROP_FUNCTIONS_SQL"
    DO $$
    DECLARE
        r RECORD;
    BEGIN
        FOR r IN
            SELECT
                n.nspname AS schema_name,
                p.proname AS function_name,
                pg_get_function_identity_arguments(p.oid) AS args
            FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
              AND n.nspname NOT LIKE 'pg_toast%'
              AND p.prokind = 'f'
        LOOP
            EXECUTE format(
                'DROP FUNCTION IF EXISTS %I.%I(%s) CASCADE',
                r.schema_name,
                r.function_name,
                r.args
            );
        END LOOP;
    END $$;
DROP_FUNCTIONS_SQL
  echo "=== functions dropped ==="
}

function db_load_from_production() {
  local DB_NAME="$1"
  if [[ -z "$DB_NAME" ]];
  then
      echo "!!! error: db_load_from_production got empty db name" >&2
      exit 1
  fi

  local DB_USER="$2"
  if [[ -z "$DB_USER" ]];
  then
      echo "!!! error: db_load_from_production got empty user name" >&2
      exit 1
  fi

  pg_dump --no-owner -U comuniway comuniway | psql -h localhost -p 5432 "${DB_NAME}" "${DB_USER}"
  echo "=== db copied from production ==="
}
# db_dump_production TARGET_DIR
function db_dump_production() {
  local TARGET_DIR="$1"
  if [[ -z "$TARGET_DIR" ]];
  then
      echo "!!! error: db_dump_production got empty target dir" >&2
      exit 1
  fi

  pg_dump --no-owner -U comuniway comuniway > "${TARGET_DIR}/db.sql"
  nohup xz -9 "${TARGET_DIR}/db.sql" > "${TARGET_DIR}/db.sql.xz.log" 2>&1 < /dev/null &

  echo "=== db dumped ==="
}
