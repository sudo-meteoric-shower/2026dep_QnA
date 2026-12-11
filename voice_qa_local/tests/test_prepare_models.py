import hashlib
import io
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from prepare_models import download, verified


class ModelDownloadTests(unittest.TestCase):
    contents = b"0123456789"
    asset = {"bytes": len(contents), "sha256": hashlib.sha256(contents).hexdigest(),
             "urls": ["https://example.org/model"]}

    def download_with_partial(self, respond):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "model"
            partial = target.with_suffix(".part")
            partial.write_bytes(self.contents[:3])
            with patch("prepare_models.urlopen", side_effect=respond) as request:
                self.assertEqual(download(self.asset, target), target)
                self.assertEqual(request.call_count, 1)
            self.assertFalse(partial.exists())
            self.assertTrue(verified(target, self.asset))

    def test_resume_appends_only_matching_range(self):
        def respond(request, timeout):
            self.assertEqual(request.get_header("Range"), "bytes=3-")
            reply = io.BytesIO(self.contents[3:])
            reply.status = 206
            reply.headers = {"Content-Range": "bytes 3-9/10"}
            return reply
        self.download_with_partial(respond)

    def test_full_response_replaces_partial_if_server_ignores_range(self):
        def respond(request, timeout):
            self.assertEqual(request.get_header("Range"), "bytes=3-")
            reply = io.BytesIO(self.contents)
            reply.status = 200
            reply.headers = {"Content-Length": "10"}
            return reply
        self.download_with_partial(respond)

    def test_hash_mismatch_preserves_existing_final_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "model"
            target.write_bytes(b"prior model")

            def respond(request, timeout):
                reply = io.BytesIO(b"abcdefghij")
                reply.status = 200
                reply.headers = {"Content-Length": "10"}
                return reply

            with (patch("prepare_models.urlopen", side_effect=respond),
                  patch("prepare_models.time.sleep")):
                with self.assertRaisesRegex(RuntimeError, "SHA-256"):
                    download(self.asset, target)
            self.assertEqual(target.read_bytes(), b"prior model")


if __name__ == "__main__":
    unittest.main()
