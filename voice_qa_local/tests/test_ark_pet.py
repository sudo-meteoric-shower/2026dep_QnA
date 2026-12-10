import http.client
import json
import threading
import unittest
from functools import partial
from unittest.mock import patch

from serve import APP, Handler, LocalServer


class WebOnlyPetTest(unittest.TestCase):
    def test_retired_desktop_api_cannot_spawn_a_process(self):
        server = LocalServer(('127.0.0.1', 0), partial(Handler, directory=str(APP)))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        port = server.server_address[1]
        conn = http.client.HTTPConnection('127.0.0.1', port, timeout=4)
        try:
            with patch('subprocess.Popen') as spawn:
                for verb, body in [('GET', None), ('POST', json.dumps({'action':'show'}))]:
                    conn.request(verb, '/api/ark-pet', body,
                                 {'Origin':f'http://127.0.0.1:{port}', 'Content-Type':'application/json'})
                    response = conn.getresponse()
                    self.assertEqual(response.status, 410)
                    self.assertIn('网页内', json.loads(response.read())['error'])
                spawn.assert_not_called()
        finally:
            conn.close()
            server.shutdown()
            server.server_close()
            thread.join(timeout=5)
