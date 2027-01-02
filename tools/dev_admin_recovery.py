#!/usr/bin/env python3
"""Issue a short-lived dev invitation or emergency 2FA recovery ticket locally."""
import argparse
import hashlib
import secrets
import sys

from dev_backup import dev_connection, sql


def issue(env, purpose, user_id, username):
    if purpose not in ("invite", "rescue") or user_id < 1 or not username:
        raise ValueError("Invalid purpose or account")
    # dev_connection checks the client-side socket/loopback destination.
    # A local PostgreSQL container may have a private inet_server_addr().
    ticket = secrets.token_urlsafe(32)
    digest = hashlib.sha256(ticket.encode("ascii")).hexdigest()
    # Only the digest reaches psql. The identity pair and the current role
    # are checked under the same locks as the application's credential flows.
    outcome = sql(env, """
BEGIN;
SET LOCAL lock_timeout='5s';
WITH target AS MATERIALIZED (
  SELECT u.id FROM users u JOIN auth_passwords p ON p.user_id=u.id
  WHERE u.id=:'uid'::int AND u.name=:'username' AND u.role='superAdmin'
    AND current_database() ~ '^[a-z][a-z0-9_]*_dev$'
  FOR UPDATE OF p FOR SHARE OF u
), allowed AS (
  SELECT id FROM target WHERE
   (:'purpose'='invite' AND NOT EXISTS (SELECT FROM security_admin_admissions WHERE user_id=id))
   OR (:'purpose'='rescue' AND EXISTS (SELECT FROM security_admin_admissions WHERE user_id=id)
                          AND EXISTS (SELECT FROM security_factors WHERE user_id=id))
), issued AS (
  INSERT INTO security_operator_tickets(user_id,purpose,digest,expires_at)
    SELECT id,:'purpose',decode(:'digest','hex'),clock_timestamp()+interval '15 minutes' FROM allowed
    ON CONFLICT(user_id) DO UPDATE SET purpose=excluded.purpose,digest=excluded.digest,
      operator_name=session_user,expires_at=excluded.expires_at RETURNING user_id
), cancel_rescue AS (
  DELETE FROM security_rescues WHERE user_id IN (SELECT user_id FROM issued)
), cancel_setup AS (
  DELETE FROM security_enrollments WHERE session_id IN
      (SELECT session_id FROM sessions JOIN issued USING(user_id))
), logged AS (
  INSERT INTO security_events(subject_id,kind,operation)
    SELECT user_id,:'purpose'||'_issued','DevDatabaseOperator' FROM issued RETURNING subject_id
)
SELECT count(*) FROM logged;
COMMIT;
""", uid=str(user_id), username=username, purpose=purpose, digest=digest)
    if outcome != "1":
        raise ValueError("No matching eligible dev administrator. No ticket issued.")
    return ticket


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("purpose", choices=["invite", "rescue"])
    parser.add_argument("--id", required=True, type=int)
    parser.add_argument("--username", required=True)
    parser.add_argument("--verified", action="store_true", required=True,
                        help="I personally verified this account owner's identity.")
    args = parser.parse_args()
    if not sys.stdin.isatty() or not sys.stdout.isatty():
        raise ValueError("Use a private interactive terminal without output redirection")
    token = issue(dev_connection(), args.purpose, args.id, args.username)
    print("Single-use code, valid for 15 minutes. Deliver privately to the verified owner.")
    print(token)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError) as error:
        print(f"Ticket issuance failed: {error}", file=sys.stderr)
        sys.exit(1)
