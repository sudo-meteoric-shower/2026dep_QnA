import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier
from unittest.mock import patch
from uuid import UUID

from profiles import SESSION_MAX_AGE, ProfileStore, dispatch_profiles


ROOT = "/api/profiles"
EMPTY_CHAT = {"version": 1, "selectedId": None, "sessions": []}


def snapshot(question):
    return {
        "version": 1,
        "selectedId": "conversation-1",
        "sessions": [{
            "id": "conversation-1", "title": "资料", "updated": 1,
            "turns": [{"question": question, "text": "回答", "usedRag": True, "sources": [
                {"source": "讲义", "text": "摘录", "score": 0.75, "sourceSha": "a" * 64, "pdf": [2, 2]}
            ]}],
        }],
    }


class ProfileTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.project = Path(tmp.name)
        self.path = self.project / "private" / "profiles.sqlite3"
        self.store = ProfileStore(self.path, project_root=self.project)

    def call(self, method, path="", *, token=None, body=None):
        return dispatch_profiles(self.store, method, ROOT + path, token=token, body=body)

    def create(self, username, token=None):
        result = self.call("POST", token=token, body={"username": username})
        self.assertEqual(result.status, 201)
        self.assertEqual(list(result.body), ["current"])
        self.assertRegex(result.session_token, r"^[A-Za-z0-9_-]{43}$")
        return result.body["current"], result.session_token

    def select(self, profile, token=None):
        result = self.call("POST", "/current", token=token, body={"profileId": profile["id"]})
        self.assertEqual(result.status, 200)
        self.assertEqual(result.body, {"current": profile})
        return result.session_token

    def assert_error(self, response, status, code):
        self.assertEqual(response.status, status)
        self.assertEqual(response.body["error"], code)
        self.assertIsNone(response.session_token)

    def test_normalized_names_stable_ids_and_browser_selection(self):
        self.assertEqual(self.call("GET").body, {"profiles": [], "current": None})
        first, browser_a = self.create("  Ｓtraße　ＴＥＳＴ  ")
        self.assertEqual(first["username"], "Straße TEST")
        self.assertEqual(UUID(first["id"]).version, 4)
        self.assert_error(self.call("POST", token=browser_a, body={"username": "STRASSE  test"}),
                          409, "username_exists")
        second, browser_b = self.create("另一用户")
        self.assertEqual(self.call("GET", token=browser_a).body, {"profiles": [first, second], "current": first})
        self.assertEqual(self.call("GET", "/current", token=browser_b).body, {"current": second})
        self.assertIsNone(self.call("GET", "/current", token="a" * 43).body["current"])

        self.store = ProfileStore(self.path, project_root=self.project)
        self.assertEqual(self.call("GET", "/current", token=browser_a).body["current"], first)
        updated_a = self.select(second, browser_a)
        self.assertNotEqual(updated_a, browser_a)
        self.assertNotEqual(updated_a, browser_b)
        self.assertIsNone(self.call("GET", "/current", token=browser_a).body["current"])
        self.assertEqual(self.call("GET", "/current", token=browser_b).body["current"], second)
        self.assertEqual(self.call("GET", "/current", token=updated_a).body["current"], second)

    def test_expired_selection_requires_explicit_reselection(self):
        with patch("profiles.time.time", return_value=1000):
            profile, token = self.create("账号")
        with patch("profiles.time.time", return_value=1000 + SESSION_MAX_AGE):
            self.assert_error(self.call("GET", "/chat", token=token), 409, "profile_required")
            replacement = self.select(profile, token)
            self.assertEqual(self.call("GET", "/current", token=replacement).body, {"current": profile})

    def test_memory_is_explicit_private_to_profile_and_toggle_survives_clear(self):
        first, browser_a = self.create("甲")
        second, browser_b = self.create("乙")
        a, b = first["id"], second["id"]
        self.assertEqual(self.call("GET", "/memory", token=browser_a).body,
                         {"profileId": a, "enabled": False, "notes": ""})
        saved = {"profileId": a, "enabled": True, "notes": "两行\n复习第 3 章"}
        self.assertEqual(self.call("PUT", "/memory", token=browser_a, body=saved).body, saved)
        self.assertEqual(self.call("GET", "/memory", token=browser_b).body,
                         {"profileId": b, "enabled": False, "notes": ""})
        self.assert_error(self.call("DELETE", "/memory", token=browser_b, body={"profileId": a}),
                          409, "profile_changed")
        self.store = ProfileStore(self.path)
        self.assertEqual(self.call("GET", "/memory", token=browser_a).body, saved)
        off = {**saved, "enabled": False}
        self.assertEqual(self.call("PUT", "/memory", token=browser_a, body=off).body, off)
        self.assertEqual(self.call("GET", "/memory", token=browser_a).body, off)
        self.call("PUT", "/memory", token=browser_a, body=saved)
        self.assertEqual(self.call("DELETE", "/memory", token=browser_a, body={"profileId": a}).body,
                         {"profileId": a, "enabled": True, "notes": ""})

    def test_chat_isolation_and_cross_tab_protection(self):
        first, browser_a = self.create("甲")
        second, browser_b = self.create("乙")
        a, b = first["id"], second["id"]
        self.assertEqual(self.call("GET", "/chat", token=browser_a).body,
                         {"profileId": a, "revision": 0, "snapshot": EMPTY_CHAT})
        write = {"profileId": a, "revision": 0, "snapshot": snapshot("问题\ud800")}
        result = self.call("PUT", "/chat", token=browser_a, body=write)
        self.assertEqual(result.body, {**write, "revision": 1})
        self.assertEqual(self.call("GET", "/chat", token=browser_b).body,
                         {"profileId": b, "revision": 0, "snapshot": EMPTY_CHAT})
        switched_a = self.select(second, browser_a)
        self.assert_error(self.call("PUT", "/chat", token=switched_a, body=write), 409, "profile_changed")
        self.assert_error(self.call("PUT", "/chat", token=browser_a, body=write), 409, "profile_required")
        self.store = ProfileStore(self.path)
        browser_c = self.select(first)
        self.assertEqual(self.call("GET", "/chat", token=browser_c).body, result.body)
        self.assertEqual(self.call("GET", "/chat", token=switched_a).body["snapshot"], EMPTY_CHAT)

    def test_simultaneous_chat_writes_only_commit_one_revision(self):
        profile, token_a = self.create("甲")
        token_b = self.select(profile)
        barrier = Barrier(2)

        def write(token, question):
            barrier.wait(timeout=5)
            return self.call("PUT", "/chat", token=token,
                             body={"profileId": profile["id"], "revision": 0, "snapshot": snapshot(question)})

        with ThreadPoolExecutor(2) as workers:
            a = workers.submit(write, token_a, "甲的改动")
            b = workers.submit(write, token_b, "乙的改动")
            winner, loser = sorted((a.result(), b.result()), key=lambda result: result.status)
        self.assertEqual(winner.status, 200)
        self.assertEqual(winner.body["revision"], 1)
        self.assert_error(loser, 409, "revision_conflict")
        self.assertEqual(loser.body["revision"], 1)
        self.assertEqual(self.call("GET", "/chat", token=token_a).body, winner.body)
        updated = self.call("PUT", "/chat", token=token_b, body={**winner.body, "snapshot": snapshot("合并后的问题")})
        self.assertEqual(updated.status, 200)
        self.assertEqual(updated.body["revision"], 2)

    def test_invalid_requests_do_not_save_and_db_errors_are_sanitized(self):
        self.assertIsNone(self.call("GET", "/unrelated"))
        self.assert_error(self.call("POST", "/chat"), 405, "method_not_allowed")
        self.assert_error(self.call("POST", body=[]), 400, "invalid_request")
        for name in ("   ", "a\u202eb", "x" * 65):
            self.assert_error(self.call("POST", body={"username": name}), 400, "invalid_username")
        profile, token = self.create("甲")
        chat = {"profileId": profile["id"], "revision": 0, "snapshot": snapshot("问题")}
        self.assert_error(self.call("PUT", "/chat", token=token, body={**chat, "revision": False}),
                          400, "invalid_revision")
        self.assert_error(self.call("PUT", "/chat", token=token, body={**chat, "snapshot": {}}),
                          400, "invalid_snapshot")
        self.assert_error(self.call("PUT", "/memory", token=token,
                                    body={"profileId": profile["id"], "enabled": 1, "notes": "笔记"}),
                          400, "invalid_memory")
        self.assertEqual(self.call("GET", "/chat", token=token).body["revision"], 0)
        with patch.object(self.store, "list", side_effect=OSError("sensitive path")):
            failure = self.call("GET")
            self.assert_error(failure, 503, "profiles_unavailable")
            self.assertNotIn("sensitive path", str(failure.body))

    def test_rejects_database_outside_configured_project(self):
        allowed = self.project / "allowed"
        outside = self.project / "outside" / "profile.sqlite3"
        with self.assertRaises(ValueError):
            ProfileStore(outside, project_root=allowed)
        self.assertFalse(outside.parent.exists())


if __name__ == "__main__":
    unittest.main()
