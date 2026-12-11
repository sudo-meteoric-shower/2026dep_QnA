import sqlite3
from contextlib import closing
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from profiles import ProfileStore
from study_templates import grade_practice


class PracticeTemplatesTest(unittest.TestCase):
    def test_delay_units_and_tolerance(self):
        value = "[1000, 4, 400]"
        result = grade_practice("delay", value, {"transmit": "2.05 ms", "propagate": "2 毫秒", "total": "4"})
        self.assertTrue(result["correct"])
        self.assertFalse(grade_practice("delay", value,
                                        {"transmit": "2.06", "propagate": "2", "total": "4"})["correct"])
        with self.assertRaises(ValueError):
            grade_practice("delay", value, {"transmit": "2 秒", "propagate": "2", "total": "4"})

    def test_cumulative_ack_waits_for_contiguous_bytes(self):
        value = "[1000, 200, 150]"
        self.assertTrue(grade_practice("ack", value, {"outOfOrder": "1000", "afterGap": "1350"})["correct"])
        result = grade_practice("ack", value, {"outOfOrder": "1350", "afterGap": "1350"})
        self.assertFalse(result["checks"]["outOfOrder"]["correct"])

    def test_previous_subnet_schema_is_kept(self):
        with TemporaryDirectory() as directory:
            file = Path(directory) / "migration.sqlite3"
            store = ProfileStore(file)
            profile, token = store.create("迁移测试")
            original = store.start_practice(token, profile["id"], None)["current"]
            with closing(sqlite3.connect(file)) as db, db:
                db.execute("ALTER TABLE profile_subnet_practice DROP COLUMN kind")
            migrated = ProfileStore(file)
            restored = migrated.get_practice(token)["current"]
            self.assertEqual(restored, original)
            self.assertEqual(restored["kind"], "subnet")
