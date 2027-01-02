#!/usr/bin/env python3
"""Verify the dev system journal against an independently supplied DB checkpoint."""
import argparse
import base64
import hashlib
import json
import os
import re
import subprocess
import sys

ZERO = (0, "0" * 64)
PREFIX = "CW_SECURITY_V1 "
HEX = re.compile(r"[0-9a-f]{64}")
FIELDS = {"id", "us", "level", "kind", "operation", "actor", "subject", "device", "network", "change"}


def checkpoint(text):
    number, _, digest = text.strip().partition(":")
    if not re.fullmatch(r"0|[1-9][0-9]*", number) or not HEX.fullmatch(digest):
        raise argparse.ArgumentTypeError("Use the number:checksum from the dev security panel")
    return int(number), digest


def live_records():
    command = ["journalctl", "--no-pager", "--output=cat", "--grep=^" + PREFIX,
               "_SYSTEMD_UNIT=comuniway_dev.service", "_TRANSPORT=stdout"]
    with subprocess.Popen(command, stdout=subprocess.PIPE, text=True, encoding="utf-8") as process:
        try:
            yield from process.stdout
        finally:
            process.stdout.close()
            if process.wait() != 0:
                raise RuntimeError("Cannot read the dev service's journal")


def verify(lines, expected, after=ZERO, export=None):
    if expected[0] < after[0]:
        raise ValueError("The expected checkpoint predates the trusted starting point")
    number, head = after
    reached = after == expected
    last = None
    repeats = 0
    for line in lines:
        line = line.rstrip("\r\n")
        if not line.startswith(PREFIX) or len(line) > 8192:
            raise ValueError("Unexpected record in journal export")
        fields = line.split(" ")
        if len(fields) != 5 or not re.fullmatch(r"[1-9][0-9]*", fields[1]):
            raise ValueError("Malformed sequence")
        _, index, previous, checksum, encoded = fields
        if line == last:
            # At-least-once delivery if the DB cursor commit was interrupted.
            repeats += 1
            continue
        if int(index) != number + 1 or previous != head:
            raise ValueError(f"Missing, reordered or altered record after {number}")
        payload = base64.b64decode(encoded + "=" * (-len(encoded) % 4), altchars=b"-_", validate=True)
        if base64.urlsafe_b64encode(payload).decode("ascii").rstrip("=") != encoded:
            raise ValueError(f"Invalid record encoding at {index}")
        actual = hashlib.sha256(bytes.fromhex(head) + index.encode("ascii") + b":" + payload).hexdigest()
        if actual != checksum:
            raise ValueError(f"Checksum mismatch at {index}")
        event = json.loads(payload)
        if (not isinstance(event, dict) or set(event) != FIELDS
                or event["level"] not in ("info", "warning", "high")
                or not isinstance(event["change"], str) or not HEX.fullmatch(event["change"])):
            raise ValueError(f"Unknown event format at {index}")
        number, head, last = int(index), actual, line
        if number == expected[0]:
            if head != expected[1]:
                raise ValueError(f"DB checkpoint mismatch at {index}")
            reached = True
        if export is not None:
            export.append(line + "\n")
    if not reached:
        raise ValueError(f"Journal stopped at {number} before the supplied checkpoint")
    if last is None:
        raise ValueError("No records to verify")
    return number, head, repeats


def save(path, records):
    fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    with os.fdopen(fd, "w", encoding="ascii", newline="\n") as out:
        out.writelines(records)


def record_check(env, expected, after, status, repeats=0):
    """No browser writes. A successful receipt must point at an emitted DB link."""
    from dev_backup import sql
    if not 0 <= after[0] < expected[0] or status not in {"verified", "mismatch", "unavailable"}:
        raise ValueError("Invalid live check range or status")
    result = sql(env, """
    INSERT INTO security_journal_checks(status,expected_seq,expected_digest,after_seq,repeats)
    SELECT :'status',:'seq',decode(:'digest','hex'),:'start',:'repeats'
    WHERE :'status'<>'verified' OR (
        EXISTS (SELECT FROM security_journal WHERE seq=:'seq'
          AND emitted_at IS NOT NULL AND digest=decode(:'digest','hex'))
        AND (:'start'::bigint=0 OR EXISTS (
          SELECT FROM security_journal_anchors
          WHERE expected_seq=:'start' AND expected_digest=decode(:'prior','hex'))))
    RETURNING id;""", status=status, seq=expected[0], digest=expected[1],
                 start=after[0], prior=after[1], repeats=repeats)
    if not result.isdigit():
        raise ValueError("Unconfirmed prior anchor or DB checkpoint. No receipt issued.")


def remaining(lines, after):
    """A rotated live journal can still include the end of the last verified range."""
    started = False
    for line in lines:
        if not started and after[0]:
            fields = line.rstrip("\r\n").split(" ")
            if (len(fields) == 5 and fields[0] == PREFIX.strip()
                    and re.fullmatch(r"[1-9][0-9]*", fields[1])):
                index = int(fields[1])
                if index == after[0] and fields[3] != after[1]:
                    raise ValueError("Retained anchor differs from the verified checkpoint")
                if index <= after[0]:
                    continue
        started = True
        yield line
    if not started:
        raise RuntimeError("No visible records for the requested interval")


def check_live(expected, after, records, record):
    env = None
    if record:
        from dev_backup import dev_connection
        if after[0] >= expected[0] or (after[0] == 0 and after != ZERO):
            raise ValueError("Select a nonempty interval after a trusted checkpoint")
        env = dev_connection()
    try:
        result = verify(remaining(live_records(), after), expected, after, records)
    except (OSError, RuntimeError, ValueError) as error:
        if env is not None:
            record_check(env, expected, after, "mismatch" if isinstance(error, ValueError) else "unavailable")
        raise
    if env is not None:
        # Only the operator's selected checkpoint is confirmed. Later events
        # can arrive while journalctl is running and have no supplied DB anchor.
        record_check(env, expected, after, "verified", result[2])
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--expect", type=checkpoint, required=True)
    parser.add_argument("--after", type=checkpoint, default=ZERO,
                        help="Trusted prior checkpoint immediately preceding a rotated journal")
    parser.add_argument("--input", help="Previously exported records instead of local journalctl")
    parser.add_argument("--export", help="New private file for the verified records")
    parser.add_argument("--record", action="store_true", help="Record a live verification in the local dev database")
    args = parser.parse_args()
    if args.input and args.record:
        parser.error("--record requires the live system journal, never --input")
    records = [] if args.export else None
    if args.input:
        with open(args.input, encoding="ascii") as stream:
            result = verify(stream, args.expect, args.after, records)
    else:
        result = check_live(args.expect, args.after, records, args.record)
    if args.export:
        save(args.export, records)
    number, digest, repeats = result
    print(f"Verified through {number}:{digest}. Identical retries: {repeats}.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError) as error:
        print(f"Journal verification failed: {error}", file=sys.stderr)
        sys.exit(1)
