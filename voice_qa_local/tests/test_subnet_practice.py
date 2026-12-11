import ipaddress
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from profiles import ProfileStore, dispatch_profiles
from subnet_practice import grade_question


class SubnetPracticeTest(unittest.TestCase):
    def test_prefix_crossing_octets_and_normalization(self):
        answers = {"network": "10.50.128.0", "broadcast": "10.50.129.255", "hosts": "５１０"}
        result = grade_question("10.50.129.23/23", answers)
        self.assertTrue(result["correct"])
        self.assertEqual(result["checks"]["hosts"]["submitted"], "510")
        answers["network"], answers["broadcast"] = answers["broadcast"], answers["network"]
        result = grade_question("10.50.129.23/23", answers)
        self.assertFalse(result["correct"])
        self.assertIn("填反", result["checks"]["network"]["hint"])
        with self.assertRaises(ValueError):
            grade_question("10.50.129.23/23", {**answers, "hosts": "510.0"})

    def test_persistent_wrong_book_retries_and_profile_boundaries(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "profiles.sqlite3"
            store = ProfileStore(path)
            first, first_token = store.create("学生甲")
            second, second_token = store.create("学生乙")
            target = "/api/profiles/practice"

            def post(path_suffix, body, token=first_token, profile=first):
                return dispatch_profiles(store, "POST", target + path_suffix, token=token,
                                         body={"profileId": profile["id"], **body})

            started = post("", {}).body["current"]
            self.assertIsNone(started["result"])
            self.assertEqual(post("", {}).body["current"], started)
            self.assertEqual(post("/answer", {"exerciseId": started["id"], "answers": {}}).status, 400)
            responses = {"network": "0.0.0.0", "broadcast": "0.0.0.0", "hosts": "0"}
            graded = post("/answer", {"exerciseId": started["id"], "answers": responses}).body["current"]
            self.assertFalse(graded["result"]["correct"])
            self.assertEqual(post("/answer", {"exerciseId": started["id"], "answers": {}}).body["current"], graded)

            store = ProfileStore(path)
            self.assertEqual([row["id"] for row in store.get_practice(first_token)["wrong"]], [graded["id"]])
            self.assertEqual(store.get_practice(second_token)["wrong"], [])
            self.assertEqual(post("/answer", {"exerciseId": started["id"], "answers": responses},
                                  second_token, second).status, 404)
            self.assertEqual(post("", {"previousId": started["id"]}, second_token, second).status, 404)
            self.assertEqual(post("", {}, second_token, first).body["error"], "profile_changed")
            variant = post("", {"previousId": started["id"]}).body["current"]
            self.assertIsNone(variant["result"])
            self.assertNotEqual(variant["id"], started["id"])
            self.assertNotEqual(variant["cidr"], started["cidr"])
            self.assertEqual(post("", {"previousId": started["id"]}).body["current"], variant)
            net = ipaddress.IPv4Interface(variant["cidr"]).network
            valid = {"network": str(net.network_address), "broadcast": str(net.broadcast_address),
                     "hosts": str(net.num_addresses - 2)}
            self.assertTrue(post("/answer", {"exerciseId": variant["id"], "answers": valid})
                            .body["current"]["result"]["correct"])
            self.assertEqual([row["id"] for row in store.get_practice(first_token)["wrong"]], [graded["id"]])
