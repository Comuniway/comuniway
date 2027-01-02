"""Check dev policy transitions without touching a live deployment."""
import io
import json
from pathlib import Path
import tarfile
import unittest
from unittest.mock import patch

import dev_release as guard

ROOT = Path(__file__).resolve().parents[1] / guard.MIGRATIONS


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        self.current = guard.from_disk(ROOT)
        self.old = {p: b for p, b in self.current.items()
                    if p != guard.POLICY and not p.startswith("admin/000025_")
                    and (not p.startswith("admin/") or int(p[6:12]) <= 24)}

    def test_upgrade_and_rollback(self):
        report = guard.compare(self.current, self.old, (20, 24))
        self.assertEqual(report["rollback"], "incompatible")
        self.assertTrue(report["databaseCompared"])
        same = guard.compare(self.current, self.current)
        self.assertEqual(same["rollback"], "manual-review")
        with self.assertRaises(ValueError):
            guard.compare(self.old, self.current)
        with self.assertRaises(ValueError):
            guard.compare(self.current, self.old, (20, 25))

    def test_gate_requires_controls_and_immutable_history(self):
        key = next(k for k in self.current if k.startswith("admin/000023"))
        policy = json.loads(self.current[guard.POLICY])
        for changed in ({"generation": 152}, {"minimumAdmin": 24}, {"controls": ["staff-mfa"]}):
            candidate = {**self.current, guard.POLICY: json.dumps({**policy, **changed}).encode()}
            with self.assertRaises(ValueError):
                guard.compare(candidate, self.current)
        with self.assertRaises(ValueError):
            guard.compare({**self.current, key: b"replaced"}, self.current)
        without = dict(self.current)
        without.pop(key)
        with self.assertRaises(ValueError):
            guard.compare(without, self.old)

    def test_real_paths_and_no_duplicate_policy(self):
        data = io.BytesIO()
        with tarfile.open(fileobj=data, mode="w") as archive:
            for name, body in self.current.items():
                entry = tarfile.TarInfo(guard.ARCHIVE + name)
                entry.size = len(body)
                archive.addfile(entry, io.BytesIO(body))
        data.seek(0)
        self.assertEqual(self.current, guard.read_archive(data))
        data = io.BytesIO()
        with tarfile.open(fileobj=data, mode="w") as archive:
            for _ in range(2):
                info = tarfile.TarInfo(guard.ARCHIVE + guard.POLICY)
                info.size = 2
                archive.addfile(info, io.BytesIO(b"{}"))
        data.seek(0)
        with self.assertRaises(ValueError):
            guard.read_archive(data)

    def test_operator_connection_is_local_and_clean(self):
        for env in ({"PGDATABASE": "production"}, {"PGDATABASE": "my_dev", "PGHOST": "remote"}):
            with patch.dict("os.environ", env, clear=True), self.assertRaises(ValueError):
                guard.database_versions()
        with patch.dict("os.environ", {"PGDATABASE": "my_dev"}, clear=True), \
                patch("subprocess.check_output", return_value=""), self.assertRaises(ValueError):
            guard.database_versions()


if __name__ == "__main__":
    unittest.main()
