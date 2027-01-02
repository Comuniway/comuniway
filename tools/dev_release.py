#!/usr/bin/env python3
"""Read-only dev compatibility guard. Install a reviewed copy outside deployed directories."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tarfile

MIGRATIONS = "backend/internal/repository/migrations/"
ARCHIVE = "comuniway/backend/bin/migrations/"
POLICY = "dev-policy.json"
SQL = re.compile(r"(admin/)?([0-9]{6})_[a-zA-Z0-9_]+\.up\.sql")
FLOOR = (20, 25)
GENERATION = 153
REQUIRED = {"admin-mfa", "staff-mfa", "scoped-approvals", "passkey-approvals",
            "session-revocation", "operator-recovery", "audit-reconciliation", "incident-history"}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def read_archive(stream, prefix=ARCHIVE):
    """Only data. No extraction, imports or execution from an incoming archive."""
    result = {}
    with tarfile.open(fileobj=stream, mode="r|*") as archive:
        for item in archive:
            path = item.name.removeprefix("./")
            require(".." not in path.split("/") and not path.startswith("/"), "Invalid archive path")
            if not path.startswith(prefix):
                continue
            name = path[len(prefix):]
            if item.isdir() or not (name == POLICY or name.endswith(".up.sql")):
                continue
            require(item.isfile() and 0 < item.size <= 2**21 and name not in result,
                    "Invalid migration or policy entry")
            result[name] = archive.extractfile(item).read()
    return result


def from_git(ref):
    require(re.fullmatch(r"[a-f0-9]{40}", ref), "Missing or invalid deployed revision")
    # git archive reads immutable blobs only. No checkout or execution of older code.
    data = subprocess.check_output(["git", "archive", "--format=tar", ref, "--", MIGRATIONS])
    return read_archive(io.BytesIO(data), MIGRATIONS)


def from_disk(root):
    root = Path(root)
    require(root.is_dir() and not root.is_symlink(), "Missing installed migration directory")
    files = list(root.rglob("*.up.sql"))
    if (root / POLICY).exists():
        files.append(root / POLICY)
    require(all(p.is_file() and not p.is_symlink() for p in files), "Invalid installed file")
    return {p.relative_to(root).as_posix(): p.read_bytes() for p in files}


def versions(files):
    numbers = [[], []]
    for path, data in files.items():
        if path == POLICY:
            continue
        match = SQL.fullmatch(path)
        require(match and data.strip(), "Invalid migration name or contents")
        numbers[int(bool(match[1]))].append(int(match[2]))
    for series in numbers:
        require(sorted(series) == list(range(1, len(series) + 1)), "Migration gap or duplicate")
    return tuple(map(len, numbers))


def policy(files):
    if POLICY not in files:
        return 0, (0, 0), set()
    value = json.loads(files[POLICY])
    require(isinstance(value, dict), "Invalid dev policy")
    ints = [value.get(k) for k in ("generation", "minimumCore", "minimumAdmin")]
    names = value.get("controls")
    require(all(type(v) is int and v > 0 for v in ints) and isinstance(names, list)
            and all(isinstance(s, str) for s in names), "Invalid security metadata")
    return ints[0], tuple(ints[1:]), set(names)


def database_versions():
    env = os.environ
    db = env.get("PGDATABASE", "")
    require(re.fullmatch(r"[a-z][a-z0-9_]*_dev", db)
            and env.get("PGHOST", "") in ("", "localhost", "127.0.0.1", "::1",
                                             "/var/run/postgresql", "/run/postgresql")
            and not any(env.get(k) for k in ("PGHOSTADDR", "PGSERVICE", "PGOPTIONS")),
            "Only a local *_dev database is supported")
    query = """SELECT current_database(),m.version,a.version FROM public.schema_migrations m
               CROSS JOIN public.admin_schema_migrations a WHERE NOT m.dirty AND NOT a.dirty"""
    line = subprocess.check_output(["psql", "-X", "-w", "-qAt", "-v", "ON_ERROR_STOP=1",
                                    "-c", query], text=True, timeout=10,
                                   stderr=subprocess.DEVNULL).strip()
    values = line.split("|")
    require(len(values) == 3 and values[0] == db and all(x.isdigit() for x in values[1:]),
            "Missing, inconsistent or dirty dev schema")
    return tuple(map(int, values[1:]))


def compare(candidate, installed, database=None):
    before, after = versions(installed), versions(candidate)
    old, older_floor, protected = policy(installed)
    new, minimum, controls = policy(candidate)
    require(before[0] >= 20 and before[1] >= 24, "Unknown baseline. Review the installed dev version")
    require(old or before[1] == 24, "Missing installed policy after stage 15.2")
    if database is not None:
        require(database == before, "Installed schema and database differ. Inspect dev before proceeding")
    require(new >= max(GENERATION, old), "Candidate predates required security controls")
    require(controls >= REQUIRED | protected, "Candidate removes a mandatory security control")
    for i in range(2):
        require(after[i] >= max(minimum[i], before[i]) and minimum[i] >= max(FLOOR[i], older_floor[i]),
                "Candidate would lower the schema or its supported minimum")
    for name, body in installed.items():
        if name != POLICY:
            require(name in candidate and candidate[name] == body, "Installed migration changed or missing")
    compatible = before == after and new == old and protected == controls and older_floor == minimum
    return {"installedCore": before[0], "installedAdmin": before[1], "candidateCore": after[0],
            "candidateAdmin": after[1], "generation": new, "minimumCore": minimum[0],
            "minimumAdmin": minimum[1], "databaseCompared": database is not None,
            "rollback": "manual-review" if compatible else "incompatible"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", required=True, type=Path)
    origin = parser.add_mutually_exclusive_group(required=True)
    origin.add_argument("--live-commit", help="Current /api/version commit for GitHub Actions")
    origin.add_argument("--installed", help="Trusted dev backend/bin/migrations directory on VPS")
    parser.add_argument("--database", action="store_true", help="Compare clean local dev schemas as well")
    args = parser.parse_args()
    require(not args.database or args.installed, "Database comparison is only for the local operator")
    installed = from_disk(args.installed) if args.installed else from_git(args.live_commit)
    with args.archive.open("rb") as stream:
        candidate = read_archive(stream)
        stream.seek(0)
        digest = hashlib.sha256()
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    result = compare(candidate, installed, database_versions() if args.database else None)
    result["archiveSha256"] = digest.hexdigest()
    if args.live_commit:
        result["previousCommit"] = args.live_commit
    report = json.dumps(result, indent=2)
    print(report)
    if args.live_commit and os.getenv("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as file:
            file.write("## Dev compatibility and rollback\n\n```json\n" + report +
                       "\n```\nPrevious release requires separate backup and restore checks.\n")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, tarfile.TarError, subprocess.SubprocessError) as error:
        print(f"Dev release refused before installation: {error}", file=sys.stderr)
        sys.exit(1)
