import http.client
import json
import threading
import unittest
from functools import partial
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch

from ark_pet import ArkPet, ArkPetError
from ark_pet_setup import ArkPetSetupError
from serve import APP, Handler, LocalServer


class Process:
    code = None
    pid = 4321
    ended = []

    def poll(self):
        return self.code

    def wait(self, timeout):
        return self.code

    @classmethod
    def end_tree(cls, pid):
        cls.ended.append(pid)
        cls.code = 0


class ArkPetTests(unittest.TestCase):
    def test_owns_only_spawned_process_and_does_not_auto_start(self):
        with TemporaryDirectory() as directory:
            owned = Process()
            calls = []
            cwd = Path(directory)
            launch = SimpleNamespace(command=['ArkPets.exe','--direct-start','--config','local.json'],cwd=cwd)

            def spawn(command, **options):
                calls.append((command, options['cwd']))
                return owned

            Process.ended = []
            pet = ArkPet(cwd / 'log.txt', locate=lambda:launch, spawn=spawn, end_tree=Process.end_tree)
            self.assertEqual(pet.status()['running'], False)
            self.assertEqual(calls, [])
            self.assertTrue(pet.show()['running'])
            self.assertTrue(pet.show()['running'])
            self.assertEqual(calls, [(launch.command,cwd)])
            self.assertFalse(pet.hide()['running'])
            self.assertEqual(Process.ended, [Process.pid])
            pet.close()
            self.assertEqual(Process.ended, [Process.pid])

    def test_missing_dependencies_do_not_spawn(self):
        def missing():
            raise ArkPetSetupError('missing')

        pet = ArkPet(Path('unused'), locate=missing, spawn=lambda *a, **k:self.fail('spawned'))
        self.assertFalse(pet.status()['available'])
        with self.assertRaises(ArkPetError):
            pet.show()

    def test_http_action_is_bounded_and_same_origin(self):
        calls = []
        status = {'available':True, 'running':False}
        server = LocalServer(('127.0.0.1', 0), partial(Handler,directory=str(APP)))
        server.ark_pet = SimpleNamespace(status=lambda:status,
            show=lambda:(calls.append('show') or status), hide=lambda:(calls.append('hide') or status))
        port = server.server_address[1]
        origin = f'http://127.0.0.1:{port}'
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()

        def call(method, body=None, source=origin):
            conn = http.client.HTTPConnection('127.0.0.1', port, timeout=4)
            try:
                conn.request(method,'/api/ark-pet',json.dumps(body) if body is not None else None,
                             {'Origin':source,'Content-Type':'application/json'})
                res = conn.getresponse()
                res.read()
                return res.status
            finally:
                conn.close()

        try:
            with patch('serve.ark_pet_disabled', return_value=True):
                self.assertEqual(call('GET'),200)
                self.assertEqual(call('POST',{'action':'show'}),403)
            with patch('serve.ark_pet_disabled', return_value=False):
                self.assertEqual(call('GET'),200)
                self.assertEqual(call('POST',{'action':'show'},'https://example.com'),403)
                self.assertEqual(call('POST',{'action':'show','path':'anything'}),400)
                self.assertEqual(call('POST',{'action':'unknown'}),400)
                self.assertEqual(calls,[])
                self.assertEqual(call('POST',{'action':'show'}),200)
                self.assertEqual(call('POST',{'action':'hide'}),200)
                self.assertEqual(calls,['show','hide'])
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=5)
