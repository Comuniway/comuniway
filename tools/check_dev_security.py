#!/usr/bin/env python3
"""Check dev release compatibility. Only accepts an empty local CI database."""
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from dev_admin_recovery import issue
from dev_backup import dev_connection, sql

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
SCHEMA = BACKEND / "internal/repository/migrations"
DB = "forum_security_ci_dev"


def report(line):
    print(line, flush=True)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as file:
            file.write(line + "\n\n")


def check(ok, text):
    if not ok:
        raise RuntimeError(text)


def compare():
    # The reference supplies filenames and blob hashes only. Never run
    # scripts checked out from a second revision.
    ref = "origin/main"
    path = SCHEMA.relative_to(ROOT).as_posix()
    tree = subprocess.check_output(["git", "ls-tree", "-r", ref, "--", path],
                                   cwd=ROOT, text=True)
    prior = 0
    for line in tree.splitlines():
        details, name = line.split("\t", 1)
        if not name.endswith(".up.sql"):
            continue
        file = ROOT / name
        check(file.is_file(), f"Missing migration from main: {name}")
        blob = subprocess.check_output(["git", "hash-object", "--", name],
                                       cwd=ROOT, text=True).strip()
        check(blob == details.split()[2], f"Migration changed since main: {name}")
        if file.parent.name == "admin":
            prior = max(prior, int(file.name.split("_")[0]))
    report(f"Migration history matches main. Main admin schema: {prior}.")
    if prior < 24:
        report("**Compatibility warning** — main predates stage 15.2. Deploying that revision "
               "can replace the protected panel and its login checks. This gate only runs "
               "on revisions carrying this workflow. No rollback of security tables is performed.")


SEED = """
INSERT INTO users(name,display_name,email,role) VALUES
 ('oldAdmin','Owner','owner@example.invalid','superAdmin'),
 ('oldPending','Pending','pending@example.invalid','superAdmin'),
 ('oldMember','Member','member@example.invalid','member');
INSERT INTO auth_passwords(user_id,login,password_hash)
 SELECT id,email,'invalid-fixture' FROM users WHERE name IN ('oldAdmin','oldPending','oldMember');
INSERT INTO sessions(session_id,user_id,expires_at)
 SELECT gen_random_uuid(),id,now()+interval '1 hour' FROM users WHERE name IN ('oldAdmin','oldPending','oldMember');
INSERT INTO security_sessions(session_id,verified,admin_until)
 SELECT session_id,u.name='oldAdmin',now()+interval '5 minutes' FROM sessions JOIN users u ON u.id=user_id;
INSERT INTO security_factors(user_id,sealed,last_step) SELECT id,'synthetic',1 FROM users WHERE name='oldAdmin';
INSERT INTO security_events(subject_id,kind) SELECT id,'login' FROM users WHERE name='oldAdmin';
CREATE TABLE initial_users AS TABLE users;
CREATE TABLE initial_sessions AS TABLE sessions;
CREATE TABLE initial_proofs AS TABLE security_sessions;
CREATE TABLE initial_factors AS TABLE security_factors;
"""

ASSERTIONS = """
DO $$
BEGIN
 IF EXISTS (TABLE initial_users EXCEPT TABLE users) OR EXISTS(TABLE users EXCEPT TABLE initial_users)
 OR EXISTS (TABLE initial_sessions EXCEPT TABLE sessions) OR EXISTS(TABLE sessions EXCEPT TABLE initial_sessions)
 OR EXISTS (TABLE initial_proofs EXCEPT TABLE security_sessions) OR EXISTS(TABLE security_sessions EXCEPT TABLE initial_proofs)
 OR EXISTS (TABLE initial_factors EXCEPT TABLE security_factors) OR EXISTS(TABLE security_factors EXCEPT TABLE initial_factors)
 THEN RAISE EXCEPTION 'Existing credentials, roles or sessions changed'; END IF;
 IF (SELECT count(*) FROM security_admin_admissions)<>2
 OR EXISTS(SELECT FROM security_admin_admissions a JOIN users u ON u.id=a.user_id WHERE role<>'superAdmin')
 OR EXISTS(TABLE security_operator_tickets) OR EXISTS(TABLE security_keys) OR EXISTS(TABLE security_action_permits)
 OR NOT EXISTS(SELECT FROM security_journal j JOIN security_events e ON j.event_id=e.id WHERE j.payload=security_payload(e))
 THEN RAISE EXCEPTION 'Invalid migration of administrator security'; END IF;
END $$;
"""


def copy_migrations(files, destination):
    destination.mkdir(exist_ok=True, parents=True)
    for file in files:
        shutil.copyfile(file, destination / file.name)


def verify_operator(env):
    uid = int(sql(env, "SELECT id FROM users WHERE name='oldAdmin';"))
    for name in ("wrong", "oldAdmin"):
        try:
            issue(env, "invite", uid, name)
        except ValueError:
            continue
        raise RuntimeError("Invitation issued to an ineligible account")
    first = issue(env, "rescue", uid, "oldAdmin")
    second = issue(env, "rescue", uid, "oldAdmin")
    check(first != second, "Ticket reused")
    stored = sql(env, "SELECT encode(digest,'hex') FROM security_operator_tickets;")
    check(stored == hashlib.sha256(second.encode("ascii")).hexdigest(), "Digest mismatch")
    new_id = int(sql(env, "UPDATE users SET role='superAdmin' WHERE name='oldMember' RETURNING id;"))
    issue(env, "invite", new_id, "oldMember")
    sql(env, "UPDATE users SET role='member' WHERE name='oldMember';")
    sql(env, "UPDATE auth_passwords SET password_hash='rotated' WHERE user_id=:'id'::int;", id=uid)
    check(sql(env, "SELECT count(*) FROM security_operator_tickets;") == "0",
          "Pending ticket survived credential or role change")
    report("Operator-only recovery and invitation checks passed on synthetic accounts.")


def main():
    report("## Dev account security compatibility")
    compare()
    env = dev_connection()
    check(env.get("PGDATABASE") == DB and env.get("PGHOST") == "127.0.0.1",
          "Only the isolated local CI database is accepted")
    check(sql(env, "SELECT count(*) FROM pg_tables WHERE schemaname='public';") == "0",
          "Test database must be empty")
    install = Path(tempfile.mkdtemp(prefix="forum-security-ci-"))
    exe = install / ("migrate.exe" if os.name == "nt" else "migrate")
    subprocess.run(["go", "build", "-o", str(exe), "./cmd/migrate"], cwd=BACKEND, check=True)
    env.update({"FORUM_DATABASE_" + key: env["PG" + pg] for key, pg in
                (("HOST", "HOST"), ("PORT", "PORT"), ("NAME", "DATABASE"),
                 ("USER", "USER"), ("PASSWORD", "PASSWORD"))})
    core = sorted(SCHEMA.glob("*.up.sql"))
    admin = sorted((SCHEMA / "admin").glob("*.up.sql"))
    for files in (core, admin):
        ids = [int(f.name.split("_")[0]) for f in files]
        check(ids and len(ids) == len(set(ids)), "Missing or duplicate migration numbers")
    check((SCHEMA / "admin/000024_admin_assurance.up.sql").exists(), "Missing security migration")
    target = install / "migrations"
    copy_migrations(core, target)
    copy_migrations((f for f in admin if int(f.name.split("_")[0]) <= 23), target / "admin")

    def migrate(expected):
        subprocess.run([str(exe), "--config", str(BACKEND / "config/server-config.toml")],
                       env=env, cwd=install, check=True)
        status = sql(env, "SELECT m.version,m.dirty,a.version,a.dirty FROM schema_migrations m,admin_schema_migrations a;")
        check(status == f"{int(core[-1].name.split('_')[0])}|f|{expected}|f", "Unexpected schema version or dirty state")

    migrate(23)
    sql(env, SEED)
    copy_migrations((f for f in admin if int(f.name.split("_")[0]) > 23), target / "admin")
    current = int(admin[-1].name.split("_")[0])
    for _ in range(2):
        migrate(current)
        sql(env, ASSERTIONS)
    report(f"Admin migration 23 → {current} and repeat invocation passed. Existing roles, factors and sessions preserved.")
    verify_operator(env)


if __name__ == "__main__":
    try:
        main()
    except (OSError, RuntimeError, ValueError, subprocess.CalledProcessError) as error:
        report(f"**Incompatible dev candidate** — {error}")
        sys.exit(1)
