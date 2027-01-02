#!/usr/bin/env python3
"""Check dev release compatibility. Only accepts an empty local CI database."""
import base64
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

import dev_release
from dev_admin_recovery import issue
from dev_audit_verify import PREFIX, ZERO, record_check, verify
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
    if prior < 25:
        report("**Compatibility warning** — main predates stage 15.3. Deploying that revision "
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


def verify_receipts(env):
    # Simulate the dev writer on two queued test events. No journalctl or VPS.
    rows = sql(env, """
    DO $$
    DECLARE
        item record;
        head security_journal_head%ROWTYPE;
    BEGIN
        SELECT * INTO head FROM security_journal_head;
        FOR item IN SELECT event_id,payload FROM security_journal ORDER BY event_id LIMIT 2 LOOP
            UPDATE security_journal SET seq=head.seq+1, previous=head.digest,
              digest=sha256(head.digest || convert_to((head.seq+1)::text || ':' || item.payload,'UTF8')),
              emitted_at=clock_timestamp() WHERE event_id=item.event_id
              RETURNING seq,digest INTO head.seq,head.digest;
        END LOOP;
        UPDATE security_journal_head SET seq=head.seq, digest=head.digest;
    END $$;
    SELECT seq,encode(previous,'hex'),encode(digest,'hex'),payload
    FROM security_journal WHERE seq IS NOT NULL ORDER BY seq;
    """).splitlines()
    check(len(rows) == 2, "Two emitted events required")
    anchors, lines = [], []
    for row in rows:
        number, previous, digest, body = row.split("|", 3)
        encoded = base64.urlsafe_b64encode(body.encode()).decode().rstrip("=")
        lines.append(f"{PREFIX}{number} {previous} {digest} {encoded}")
        anchors.append((int(number), digest))
    first, second = anchors
    verify(lines, second)

    def rejected(point, after):
        try:
            record_check(env, point, after, "verified")
        except ValueError:
            return
        raise RuntimeError("Untrusted journal checkpoint accepted")

    rejected((1, "0" * 64), ZERO)
    rejected(second, first)
    record_check(env, first, ZERO, "verified")
    record_check(env, second, first, "verified")
    record_check(env, second, ZERO, "unavailable")
    check(sql(env, "SELECT max(expected_seq) FROM security_journal_anchors;") == "2",
          "Temporary unavailability lost prior receipts")
    record_check(env, second, first, "mismatch")
    check(sql(env, "SELECT max(expected_seq) FROM security_journal_anchors;") == "1",
          "Disputed interval still trusted")
    record_check(env, second, ZERO, "mismatch")
    rejected(second, first)
    record_check(env, second, ZERO, "verified")
    check(sql(env, "SELECT count(*) FROM security_journal_anchors;") == "1",
          "Expected a new receipt after rechecking the entire interval")
    report("Live receipt SQL, trusted anchors, mismatch and renewed confirmation passed on test events.")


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
    copy_migrations((f for f in admin if int(f.name.split("_")[0]) == 24), target / "admin")
    migrate(24)
    sql(env, """INSERT INTO admin_staff_grants(user_id,role_id,granted_by,all_categories)
        SELECT u.id,r.id,a.id,true FROM users u,users a,admin_staff_roles r
        WHERE u.name='oldMember' AND a.name='oldAdmin' AND r.preset AND r.rank=1
          AND 'reports'=ANY(r.permissions) LIMIT 1;""")
    check(sql(env, "SELECT count(*) FROM admin_active_staff;") == "1", "Expected an existing staff grant")
    copy_migrations((f for f in admin if int(f.name.split("_")[0]) > 24), target / "admin")
    copy_migrations([SCHEMA / "dev-policy.json"], target)
    current = int(admin[-1].name.split("_")[0])
    for _ in range(2):
        migrate(current)
        sql(env, ASSERTIONS)
        check(sql(env, """SELECT count(*) FROM admin_staff_grants g WHERE security_staff_assigned(g.user_id)
            AND NOT EXISTS (SELECT FROM admin_active_staff)
            AND EXISTS (SELECT FROM security_events WHERE kind='staff_factor_required' AND subject_id=g.user_id);
        """) == "1", "Staff without MFA must keep their grant without delegated access")
    report(f"Admin migration 23 → 24 → {current} and repeat invocation passed. Existing roles, factors and sessions preserved.")
    verify_operator(env)
    verify_receipts(env)
    files = dev_release.from_disk(target)
    result = dev_release.compare(files, files, dev_release.database_versions())
    check(result["databaseCompared"] and result["rollback"] == "manual-review",
          "Unexpected operator compatibility report")
    report("Dev guard matched both installed schemas against the local test database.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, RuntimeError, ValueError, subprocess.CalledProcessError) as error:
        report(f"**Incompatible dev candidate** — {error}")
        sys.exit(1)
