from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from profiles import ProfileStore, dispatch_profiles


class ProfileManagementTest(unittest.TestCase):
    def test_rename_export_delete_are_scoped(self):
        with TemporaryDirectory() as directory:
            store=ProfileStore(Path(directory)/"profiles.sqlite3")
            a, token_a=store.create("测试甲")
            b, token_b=store.create("测试乙")
            store.save_memory(token_a,a["id"],True,"TCP：用短句讲")
            self.assertEqual(store.rename(token_a,a["id"],"另一个甲")["id"],a["id"])
            self.assertEqual(store.export(token_a,a["id"])["memory"]["notes"],"TCP：用短句讲")
            blocked=dispatch_profiles(store,"POST","/api/profiles/export",token=token_b,body={"profileId":a["id"]})
            self.assertEqual(blocked.body["error"],"profile_changed")
            blocked=dispatch_profiles(store,"DELETE","/api/profiles/current",token=token_a,
                                      body={"profileId":a["id"],"confirmation":"错名称"})
            self.assertEqual(blocked.status,400)
            self.assertEqual(store.delete(token_a,a["id"],"另一个甲"),{"current":None})
            self.assertIsNone(store.current(token_a))
            self.assertEqual(store.current(token_b)["id"],b["id"])
