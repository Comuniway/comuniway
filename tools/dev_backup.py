#!/usr/bin/env python3
"""Manually create and verify a local dev backup. No HTTP entry point."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import subprocess
import sys
import uuid


def run(env, *args, stdin=None):
    """Call native tools without a shell. Never copy their output to the panel."""
    result = subprocess.run(
        args, env=env, input=stdin, text=True, encoding="utf-8",
        # A detached PostgreSQL child can inherit pg_ctl's pipes on Windows.
        # Only psql returns data; the temporary instance logs to its own file.
        stdout=subprocess.PIPE if args[0] == "psql" else subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    if result.returncode:
        # Tool stderr can contain table data, local paths and connection details.
        raise RuntimeError(f"{args[0]} failed (exit {result.returncode})")
    return (result.stdout or "").strip()


def sql(env, query, **params):
    return run(env, "psql", "-X", "-w", "-qAt", "-v", "ON_ERROR_STOP=1",
               *(arg for k, v in params.items() for arg in ("-v", f"{k}={v}")),
               stdin=query + "\n")


def dev_connection():
    env = dict(os.environ)
    name = env.get("PGDATABASE", "")
    if not re.fullmatch(r"[a-z][a-z0-9_]*_dev", name):
        raise ValueError("Set PGDATABASE to the dedicated *_dev database")
    if (env.get("PGHOST", "") not in ("", "localhost", "127.0.0.1", "::1",
                                     "/var/run/postgresql", "/run/postgresql")
            or any(env.get(k) for k in ("PGHOSTADDR", "PGSERVICE", "PGOPTIONS"))):
        raise ValueError("A local PostgreSQL connection is required")
    if sql(env, "SELECT current_database();") != name:
        raise ValueError("Unexpected database")
    return env


def checksum(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def inventory(root):
    if root.is_symlink() or not root.is_dir():
        raise ValueError("Expected a regular directory")
    result = {}
    for entry in root.rglob("*"):
        if entry.is_symlink() or not (entry.is_dir() or entry.is_file()):
            raise ValueError("Unexpected link or special file")
        if entry.is_file():
            result[entry.relative_to(root).as_posix()] = [entry.stat().st_size, checksum(entry)]
    return result


def copy_files(source, destination):
    before = inventory(source)
    shutil.copytree(source, destination, symlinks=True, copy_function=shutil.copyfile)
    if inventory(destination) != before:
        raise ValueError("Media changed during the copy")
    return before


def create(env, vault, source):
    if source.is_symlink() or source.resolve().name != "upload_dev":
        raise ValueError("Use the dev upload_dev directory")
    source = source.resolve(strict=True)
    if source == vault or source in vault.parents or vault in source.parents:
        raise ValueError("Backup location must be separate from uploads")
    key = str(uuid.uuid4())
    folder = vault / key
    folder.mkdir(mode=0o700)
    sql(env, "INSERT INTO admin_backup_checks(id,state) VALUES (:'id','running');", id=key)
    try:
        archive = folder / "forum.dump"
        run(env, "pg_dump", "-w", "-Fc", "--no-owner", "--no-privileges", "-f", archive)
        files = copy_files(source, folder / "media")
        manifest = {"id": key, "database": checksum(archive), "media": files}
        (folder / "inventory.json").write_text(json.dumps(manifest), encoding="utf-8")
        result = sql(env, """UPDATE admin_backup_checks SET state='complete',
            completed_at=clock_timestamp(),db_bytes=:'db',media_bytes=:'media',files=:'files'
            WHERE id=:'id' AND state='running' RETURNING id;""",
            id=key, db=archive.stat().st_size,
            media=sum(row[0] for row in files.values()), files=len(files))
        if result != key:
            raise RuntimeError("Backup record is unavailable")
    except Exception:
        sql(env, "UPDATE admin_backup_checks SET state='failed' WHERE id=:'id' AND state='running';", id=key)
        raise
    print(f"Backup complete {key}")
    return key


def restore_cluster(stand, archive, files, key):
    # No target DSN is accepted. Create a fresh private instance with an
    # independent random role and password; it only listens on loopback.
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = str(sock.getsockname()[1])
    env = {k: v for k, v in os.environ.items() if not k.startswith("PG")}
    env.update(PGHOST="127.0.0.1", PGPORT=port, PGDATABASE="postgres",
               PGUSER="stand_" + secrets.token_hex(8), PGPASSWORD=secrets.token_urlsafe(36))
    password = stand / "stand.pw"
    password.write_text(env["PGPASSWORD"] + "\n", encoding="ascii")
    cluster = stand / "pgdata"
    run(env, "initdb", "-D", cluster, "-U", env["PGUSER"], "--no-sync",
        "--auth=scram-sha-256", "--encoding=UTF8", "--locale=C",
        "--locale-provider=builtin", "--builtin-locale=C.UTF-8", "--pwfile", password)
    run(env, "pg_ctl", "-D", cluster, "-l", stand / "postgres.log", "-o",
        f"-h 127.0.0.1 -p {port} -c unix_socket_directories=", "-w", "start")
    try:
        if not Path(sql(env, "SHOW data_directory;")).samefile(cluster):
            raise ValueError("Unexpected restore destination")
        sql(env, "CREATE ROLE restore_owner NOSUPERUSER NOLOGIN;")
        sql(env, "CREATE DATABASE verified OWNER restore_owner;")
        env["PGDATABASE"] = "verified"
        run(env, "pg_restore", "-w", "--exit-on-error", "--single-transaction",
            "--no-owner", "--no-privileges", "--role=restore_owner", "-d", "verified", archive)
        if sql(env, """SELECT id FROM admin_backup_checks
                      WHERE id=:'id' AND state='running';""", id=key) != key:
            raise ValueError("Dump belongs to a different snapshot")
        # A restore must keep moderation history and private attachments,
        # including quarantined media. Removed assets have no physical file.
        sql(env, "SELECT count(*) FROM admin_events;")
        links = sql(env, """SELECT file_name,size_bytes FROM media_assets WHERE removed_at IS NULL
                    UNION ALL SELECT 'support-private/' || storage_key,byte_size FROM support_images;""")
        for record in links.splitlines():
            name, size = record.split("|")
            if name not in files or files[name][0] != int(size):
                raise ValueError("Restored database refers to missing or incomplete media")
    finally:
        run(env, "pg_ctl", "-D", cluster, "-m", "fast", "-w", "stop")


def verify(env, vault, key):
    key = str(uuid.UUID(key))
    folder = vault / key
    if sql(env, "SELECT id FROM admin_backup_checks WHERE id=:'id' AND state='complete';", id=key) != key:
        raise ValueError("No matching complete backup")
    stand = vault / ("check-" + str(uuid.uuid4()))
    success = False
    try:
        if folder.is_symlink() or not folder.is_dir():
            raise ValueError("Missing backup")
        stand.mkdir(mode=0o700)
        if any((folder / f).is_symlink() for f in ("inventory.json", "forum.dump")):
            raise ValueError("Unexpected backup link")
        manifest = json.loads((folder / "inventory.json").read_text(encoding="utf-8"))
        archive = folder / "forum.dump"
        if manifest["id"] != key or manifest["database"] != checksum(archive):
            raise ValueError("Dump checksum mismatch")
        files = copy_files(folder / "media", stand / "media")
        if files != manifest["media"]:
            raise ValueError("Media checksum mismatch")
        restore_cluster(stand, archive, files, key)
        success = True
    finally:
        recorded = sql(env, """UPDATE admin_backup_checks SET restored=:'ok',checked_at=clock_timestamp()
                     WHERE id=:'id' AND state='complete' RETURNING id;""", ok=str(success), id=key)
        if recorded != key:
            raise RuntimeError("Could not save verification status")
    print(f"Restore verified {key} ({len(files)} files)")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--vault", required=True, type=Path)
    sub = parser.add_subparsers(dest="action", required=True)
    new = sub.add_parser("create")
    new.add_argument("--media", type=Path, required=True)
    new.add_argument("--check", action="store_true")
    sub.add_parser("verify").add_argument("id", type=uuid.UUID)
    args = parser.parse_args()
    os.umask(0o077)
    if hasattr(os, "geteuid") and os.geteuid() == 0:
        raise ValueError("Run as a non-root backup operator")
    if args.vault.is_symlink():
        raise ValueError("A private directory is required")
    vault = args.vault.resolve()
    if any(p == "upload_dev" or p in ("app_dev", "upload", "public") for p in vault.parts):
        raise ValueError("Choose a vault outside served or deployed paths")
    vault.mkdir(mode=0o700, exist_ok=True)
    if os.name == "posix" and (vault.stat().st_mode & 0o077 or vault.stat().st_uid != os.getuid()):
        raise ValueError("Use a vault owned by the operator with mode 0700")
    env = dev_connection()
    if args.action == "create":
        key = create(env, vault, args.media)
        if args.check:
            verify(env, vault, key)
    else:
        verify(env, vault, str(args.id))


if __name__ == "__main__":
    try:
        main()
    except OSError as error:
        print(f"Filesystem operation failed (errno {error.errno})", file=sys.stderr)
        sys.exit(1)
    except (ValueError, RuntimeError, KeyError) as error:
        print(f"Backup check failed: {error}", file=sys.stderr)
        sys.exit(1)
