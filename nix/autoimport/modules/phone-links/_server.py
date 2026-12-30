"""Turns http links into app links on the phone that taps them.

    /<url-encoded note path>  opens the note in Obsidian
    /call/<number>/<name>     runs the iPhone Shortcut "Granola Call" with the
                              number (copies it, opens Granola to record)

Chat apps only make http(s) links tappable, not obsidian:// or shortcuts://.
Reads no files and keeps no state: it only rewrites the link.

Tests: _test.py
"""
import html
import json
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import quote, unquote, urlsplit

PORT = 4340
VAULT = "vault"

HEAD = """<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<style>body{font:18px system-ui;margin:15vh 16px;text-align:center;background:#1e1e1e;color:#ddd}
a{display:block;margin:20px auto;max-width:320px;padding:16px;border-radius:12px;background:#7c5cff;color:#fff;text-decoration:none}
a.b{background:#333}
.n{font-size:28px;user-select:all;-webkit-user-select:all}</style>"""


def note_page(note):
    file = quote(note, safe="")
    link = f"obsidian://open?vault={VAULT}&file={file}"
    return f"""{HEAD}<title>Open in Obsidian</title>
<p>{html.escape(note)}</p>
<a href="{html.escape(link)}">Open in Obsidian</a>
<a class=b href="obsidian://open?file={file}">Didn't work? Try this</a>
<script>location.href={json.dumps(link)}</script>"""


def call_page(number, name):
    link = f"shortcuts://run-shortcut?name=Granola%20Call&input=text&text={quote(number, safe='')}"
    return f"""{HEAD}<title>Call with Granola</title>
<p>{html.escape(name)}</p>
<p class=n>{html.escape(number)}</p>
<a href="{html.escape(link)}">Copy and open Granola</a>
<a class=b href="tel:{re.sub(r'[^0-9+]', '', number)}">Regular call instead</a>
<script>location.href={json.dumps(link)}</script>"""


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        path = unquote(urlsplit(self.path).path).strip("/")
        if not path or path == "favicon.ico":
            self.send_error(404)
            return
        call = re.fullmatch(r"call/(\+?[\d() .-]{7,20})(?:/(.+))?", path)
        page = call_page(call[1].strip(), call[2] or "") if call else note_page(path)
        body = page.encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    # Every interface, so starting before Tailscale has an address is fine.
    # phone-links.nix limits who can connect.
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
