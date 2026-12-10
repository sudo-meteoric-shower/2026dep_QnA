import http.client
import json
import struct
import threading
import unittest
import zlib
from functools import partial
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from ark_pet_avatar import avatar_file
from serve import APP, Handler, LocalServer


def chunk(kind, data):
    return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))


def png(animated=False):
    data = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 1, 1, 8, 6, 0, 0, 0))
    pixels = zlib.compress(b'\x00\xab\x7d\xca\xff')
    if not animated:
        return data + chunk(b'IDAT', pixels) + chunk(b'IEND', b'')
    frame = lambda seq: chunk(b'fcTL', struct.pack('>IIIIIHHBB', seq, 1, 1, 0, 0, 1, 10, 0, 0))
    return (data + chunk(b'acTL', struct.pack('>II', 2, 0)) + frame(0) + chunk(b'IDAT', pixels)
            + frame(1) + chunk(b'fdAT', struct.pack('>I', 2) + pixels) + chunk(b'IEND', b''))


class AvatarTests(unittest.TestCase):
    def test_allowlisted_pngs_only(self):
        with TemporaryDirectory() as dir_name:
            base = Path(dir_name).resolve()
            native = base / 'ArkPets.exe'
            native.write_bytes(png())
            self.assertIsNone(avatar_file(native.name, directory=base))
            still = base / 'avatar.png'
            motion = base / 'avatar.apng'
            still.write_bytes(b'bad')
            self.assertIsNone(avatar_file(still.name, directory=base))
            still.write_bytes(png())
            motion.write_bytes(png())
            self.assertEqual(avatar_file(still.name, directory=base), still)
            self.assertIsNone(avatar_file(motion.name, directory=base))
            motion.write_bytes(png(animated=True))
            self.assertEqual(avatar_file(motion.name, directory=base), motion)

    def test_avatar_http_needs_no_native_pet_and_is_same_origin(self):
        with TemporaryDirectory() as dir_name:
            base = Path(dir_name).resolve()
            server = LocalServer(('127.0.0.1', 0), partial(Handler, directory=str(APP)))
            server.native = None
            port = server.server_address[1]
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()

            def request(path, **headers):
                conn = http.client.HTTPConnection('127.0.0.1', port, timeout=3)
                try:
                    conn.request('GET', path, headers=headers)
                    resp = conn.getresponse()
                    return resp.status, dict(resp.getheaders()), resp.read()
                finally:
                    conn.close()

            try:
                with patch('serve.avatar_file', partial(avatar_file, directory=base)), patch('serve.ark_pet_disabled', return_value=False):
                    status, _, body = request('/api/ark-pet/avatar')
                    self.assertEqual(status, 200)
                    self.assertEqual(json.loads(body), {'available': False, 'still': None, 'motion': None})
                    self.assertEqual(request('/api/ark-pet/avatar.png')[0], 404)
                    (base / 'avatar.png').write_bytes(png())
                    (base / 'avatar.apng').write_bytes(png(animated=True))
                    self.assertEqual(json.loads(request('/api/ark-pet/avatar')[2]), {
                        'available': True, 'still': './api/ark-pet/avatar.png', 'motion': './api/ark-pet/avatar.apng'})
                    status, headers, body = request('/api/ark-pet/avatar.apng', **{'Sec-Fetch-Site':'same-origin'})
                    self.assertEqual(status, 200)
                    self.assertEqual(headers['Content-Type'], 'image/apng')
                    self.assertEqual(headers['Cross-Origin-Resource-Policy'], 'same-origin')
                    self.assertEqual(body, png(animated=True))
                    self.assertEqual(request('/api/ark-pet/avatar.png', Origin='https://example.com')[0], 403)
                    self.assertEqual(request('/api/ark-pet/ArkPets.exe')[0], 404)
                    with patch('serve.ark_pet_disabled', return_value=True):
                        self.assertEqual(json.loads(request('/api/ark-pet/avatar')[2]), {
                            'enabled':False, 'available':False, 'still':None, 'motion':None})
                        self.assertEqual(request('/api/ark-pet/avatar.png')[0], 404)
                        self.assertEqual(request('/api/ark-pet/avatar.apng')[0], 404)
            finally:
                server.shutdown()
                server.server_close()
                thread.join(timeout=5)
