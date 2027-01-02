"""Self-contained journal fixtures. No access to systemd or a live database."""
import base64
import hashlib
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import dev_audit_verify as audit

from dev_audit_verify import PREFIX, ZERO, checkpoint, save, verify


def record(index, previous=ZERO[1]):
    event = {"id": 41 + index, "kind": "admin_denied", "us": 1712345000000,
             "level": "warning", "operation": "AdminUserAct", "actor": 6,
             "subject": None, "device": "Браузер", "network": "Локальная сеть",
             "change": "c" * 64}
    data = json.dumps(event, ensure_ascii=False).encode("utf-8")
    digest = hashlib.sha256(bytes.fromhex(previous) + f"{index}:".encode() + data).hexdigest()
    encoded = base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")
    return f"{PREFIX}{index} {previous} {digest} {encoded}\n", digest


class AuditTests(unittest.TestCase):
    def setUp(self):
        self.one, self.start = record(1)
        self.two, self.end = record(2, self.start)
        self.expected = checkpoint("2:" + self.end)

    def test_compare_to_snapshot_and_export(self):
        third, final = record(3, self.end)
        records = []
        self.assertEqual(verify([self.one, self.one, self.two, third], self.expected,
                                export=records), (3, final, 1))
        self.assertEqual(records, [self.one, self.two, third])
        self.assertEqual(verify(records, (3, final)), (3, final, 0))

    def test_corruption_and_truncation(self):
        for lines in ([], [self.one], [self.two], [self.two, self.one],
                      [self.one, self.two, self.one],
                      [self.one, self.two.replace(self.end, self.start)],
                      [self.one, self.two.replace(" 2 ", " 3 ")],
                      [self.one, self.two[:-5] + "AA\n"], ["other\n", self.one, self.two]):
            with self.subTest(count=len(lines)):
                with self.assertRaises(ValueError):
                    verify(lines, self.expected)
        with self.assertRaises(ValueError):
            verify([self.one, self.two], (2, "0" * 64))

    def test_rotation_needs_a_trusted_anchor(self):
        self.assertEqual(verify([self.two], self.expected, (1, self.start)), (2, self.end, 0))
        with self.assertRaises(ValueError):
            verify([self.two], self.expected, (1, "a" * 64))

    def test_receipt_requires_live_source(self):
        with patch("sys.argv", ["verify", "--record", "--input", "saved",
                               "--expect", "2:" + self.end]), patch("sys.stderr"), \
                self.assertRaises(SystemExit) as exc:
            audit.main()
        self.assertEqual(exc.exception.code, 2)

    def test_operator_records_only_the_selected_checkpoint(self):
        third, _ = record(3, self.end)
        with patch("dev_backup.dev_connection", return_value={}), \
                patch.object(audit, "record_check") as write, \
                patch.object(audit, "live_records", return_value=[self.one, self.two, third]):
            audit.check_live(self.expected, (1, self.start), None, True)
            write.assert_called_once_with({}, self.expected, (1, self.start), "verified", 0)

    def test_failed_checks_are_not_receipts(self):
        for records, failure in [([], "unavailable"), ([self.two], "mismatch"),
                                 ([self.one], "mismatch")]:
            with patch("dev_backup.dev_connection", return_value={}), \
                    patch.object(audit, "record_check") as write, \
                    patch.object(audit, "live_records", return_value=records):
                with self.assertRaises((ValueError, RuntimeError)):
                    audit.check_live(self.expected, ZERO, None, True)
                write.assert_called_once_with({}, self.expected, ZERO, failure)
        with self.assertRaises(ValueError):
            audit.check_live(self.expected, self.expected, None, True)

    def test_exclusive_private_export(self):
        with tempfile.TemporaryDirectory() as work:
            output = Path(work) / "audit.txt"
            save(output, [self.one, self.two])
            with self.assertRaises(FileExistsError):
                save(output, [self.one])
            if os.name == "posix":
                self.assertEqual(output.stat().st_mode & 0o777, 0o600)
            with output.open(encoding="ascii") as stream:
                self.assertEqual(verify(stream, self.expected), (2, self.end, 0))
