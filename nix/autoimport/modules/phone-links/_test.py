"""Tests for _server.py, over real HTTP on a spare loopback port.

    python3 _test.py
"""
import threading
import unittest
from http.server import ThreadingHTTPServer
from urllib.error import HTTPError
from urllib.request import urlopen

from _server import Handler


class PhoneLinks(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def get(self, path):
        with urlopen(f"http://127.0.0.1:{self.server.server_port}{path}") as r:
            return r.read().decode()

    def test_note(self):
        page = self.get("/Some%20Folder/A%20%26%20B")
        self.assertIn('location.href="obsidian://open?vault=vault&file=Some%20Folder%2FA%20%26%20B"', page)
        self.assertIn("<p>Some Folder/A &amp; B</p>", page)

    def test_call(self):
        page = self.get("/call/%2B1%20%28555%29%20555-0100/Front%20Desk")
        self.assertIn('location.href="shortcuts://run-shortcut?name=Granola%20Call&input=text'
                      '&text=%2B1%20%28555%29%20555-0100"', page)
        self.assertIn('href="tel:+15555550100"', page)
        self.assertIn("<p>Front Desk</p>", page)

    def test_call_without_name(self):
        self.assertIn('href="tel:5555550100"', self.get("/call/555-555-0100"))

    def test_note_under_a_call_folder(self):
        self.assertIn("file=call%2FNotes", self.get("/call/Notes"))

    def test_markup_is_escaped(self):
        for path in "/%3Cscript%3Ex%22", "/call/5555550100/%3Cscript%3Ex%22":
            self.assertNotIn("<script>x", self.get(path))

    def test_not_found(self):
        for path in "/", "/favicon.ico":
            with self.assertRaises(HTTPError) as e:
                self.get(path)
            self.assertEqual(e.exception.code, 404)
            e.exception.close()


if __name__ == "__main__":
    unittest.main(buffer=True)  # hides the request log
