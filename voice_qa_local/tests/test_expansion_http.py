import http.client
import json
import threading
import unittest
from functools import partial
from pathlib import Path
from tempfile import TemporaryDirectory

from profiles import ProfileStore
from serve import APP, Handler, LocalServer, matching_workspace_runtime


class ExpansionHttpTest(unittest.TestCase):
    def test_profile_scoping_and_same_origin(self):
        with TemporaryDirectory() as directory:
            server = LocalServer(('127.0.0.1', 0), partial(Handler, directory=str(APP)))
            server.profiles = ProfileStore(Path(directory) / 'profile.sqlite3', project_root=directory)
            server.native = None
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            port = server.server_address[1]
            origin = f'http://127.0.0.1:{port}'

            def request(method, path, body=None, cookie=None, site=origin):
                headers = {'Origin': site, 'Content-Type': 'application/json'}
                if cookie:
                    headers['Cookie'] = cookie.split(';', 1)[0]
                connection = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
                try:
                    connection.request(method, '/api/profiles' + path,
                                       json.dumps(body) if body is not None else None, headers=headers)
                    reply = connection.getresponse()
                    return reply.status, json.loads(reply.read()), reply.getheader('Set-Cookie')
                finally:
                    connection.close()

            try:
                self.assertTrue(matching_workspace_runtime(server.server_address))
                self.assertEqual(request('GET', '/today')[0], 409)
                self.assertEqual(request('POST', '', {'username':'外站'}, site='https://example.com')[0], 403)
                status, alpha, cookie_a = request('POST', '', {'username':'学生甲'})
                self.assertEqual(status, 201)
                self.assertIn('HttpOnly', cookie_a)
                self.assertIn('SameSite=Strict', cookie_a)
                aid = alpha['current']['id']
                saved = {'version':1,'selectedId':'a','sessions':[{'id':'a','turns':[{'question':'甲的问题'}]}]}
                self.assertEqual(request('PUT','/chat',{'profileId':aid,'snapshot':saved,'revision':0},cookie_a)[0],200)
                self.assertEqual(request('PUT','/memory',{'profileId':aid,'enabled':True,'notes':'甲的笔记'},cookie_a)[0],200)
                _, beta, cookie_b = request('POST','',{'username':'学生乙'},cookie_a)
                bid = beta['current']['id']
                self.assertNotEqual(aid,bid)
                self.assertEqual(request('GET','/chat',cookie=cookie_b)[1]['snapshot']['sessions'],[])
                self.assertEqual(request('GET','/memory',cookie=cookie_b)[1]['notes'],'')
                self.assertEqual(request('PUT','/chat',{'profileId':aid,'snapshot':saved,'revision':1},cookie_b)[1]['error'],'profile_changed')
                _, _, restored = request('POST','/current',{'profileId':aid},cookie_b)
                self.assertEqual(request('GET','/chat',cookie=restored)[1]['snapshot'],saved)
                self.assertEqual(request('GET','/memory',cookie=restored)[1]['notes'],'甲的笔记')
            finally:
                server.shutdown()
                server.server_close()
                thread.join(timeout=5)
