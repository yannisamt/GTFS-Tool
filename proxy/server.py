#!/usr/bin/env python3
"""Sert l'application et fournit un proxy CORS local : python3 proxy/server.py [--port 8000]

Le proxy n'écoute que sur 127.0.0.1 et refuse les requêtes venant d'autres sites.
--allow-file-origin accepte aussi l'origine « null » (index.html ouvert par double-clic) ;
attention, des pages web en bac à sable envoient la même origine.
"""
import argparse
import shutil
import urllib.error
import urllib.parse
import urllib.request
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

SKIP = {"host", "origin", "referer", "cookie", "connection", "accept-encoding", "content-length"}


class Handler(SimpleHTTPRequestHandler):
    allow_file = False

    def allowed(self):
        port = self.server.server_address[1]
        hosts = {f"localhost:{port}", f"127.0.0.1:{port}"}
        if self.headers.get("Host") not in hosts:
            return False
        origin = self.headers.get("Origin")
        if origin == "null":
            return self.allow_file
        if origin:
            return urllib.parse.urlsplit(origin).netloc in hosts
        return self.headers.get("Sec-Fetch-Site") in (None, "same-origin", "none")

    def cors(self):
        self.send_header("X-GTFS-Proxy", "1")
        origin = self.headers.get("Origin")
        if origin:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")

    def reply(self, status, body=b""):
        self.send_response(status)
        self.cors()
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        if not self.allowed():
            return self.reply(403)
        self.send_response(204)
        self.cors()
        self.send_header("Access-Control-Allow-Headers", self.headers.get("Access-Control-Request-Headers", ""))
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.end_headers()

    def do_GET(self):
        parts = urllib.parse.urlsplit(self.path)
        if parts.path != "/proxy":
            return super().do_GET()
        if not self.allowed():
            return self.reply(403, b"origine refusee")
        url = urllib.parse.parse_qs(parts.query).get("url", [""])[0]
        if not url.lower().startswith(("http://", "https://")):
            return self.reply(400, b"parametre url manquant")
        headers = {k: v for k, v in self.headers.items() if k.lower() not in SKIP and not k.lower().startswith("sec-")}
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=60) as remote:
                self.send_response(200)
                self.cors()
                # jamais interprété comme une page de l'application
                self.send_header("Content-Type", "application/octet-stream")
                self.send_header("X-Content-Type-Options", "nosniff")
                self.send_header("Content-Security-Policy", "sandbox")
                self.end_headers()
                shutil.copyfileobj(remote, self.wfile)
        except urllib.error.HTTPError as error:
            self.reply(error.code, str(error).encode())
        except (urllib.error.URLError, TimeoutError, ValueError) as error:
            self.reply(502, str(error).encode())

    def log_message(self, fmt, *args):
        pass  # les URL peuvent contenir des clés d'API


if __name__ == "__main__":
    args = argparse.ArgumentParser()
    args.add_argument("--port", type=int, default=8000)
    args.add_argument("--allow-file-origin", action="store_true")
    options = args.parse_args()
    Handler.allow_file = options.allow_file_origin
    root = Path(__file__).resolve().parent.parent
    server = ThreadingHTTPServer(("127.0.0.1", options.port), partial(Handler, directory=str(root)))
    print(f"GTFS Tool : http://localhost:{options.port}  (Ctrl+C pour arrêter)")
    server.serve_forever()
