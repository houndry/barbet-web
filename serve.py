#!/usr/bin/env python3
"""Local production server for the built BarbetWeb site (build/) with COOP/COEP headers.

The headers make the page cross-origin isolated, which enables SharedArrayBuffer and therefore
multi-threaded WebAssembly (onnxruntime-web threads, Emscripten pthreads).

- Text-like large assets (.wasm, .js, .mjs, .css, pressed HMM files) are gzip-compressed on the fly
  when the client accepts gzip (prodigal.wasm: 11.3 MB -> ~0.6 MB; ORT wasm: 14.8 MB -> ~4 MB).
- Content-hashed app files (/_app/immutable/) and large static assets under /assets/, /ort/,
  /wasm-tools/ are cached for a week (`immutable`), but only for successful responses — 404s and
  errors are never cached. Everything else (html, classic workers) revalidates on every load.
- /assets/ falls back to the repo's gitignored assets/ model mirror, which is not part of the build.
- Unknown paths without a file extension redirect to the app, whose views live in the URL hash.

Usage: npm run build && python3 serve.py [port] [host] [directory]
       (defaults: 8766, 127.0.0.1, build/)
"""
import functools
import gzip
import http.server
import os
import socketserver
import sys
import threading

COMPRESS_EXT = (".wasm", ".js", ".mjs", ".css", ".h3m", ".h3p", ".h3f", ".h3i", ".json", ".svg")
CACHE_DIRS = ("/_app/immutable/", "/assets/", "/ort/", "/wasm-tools/")
REPO = os.path.dirname(os.path.abspath(__file__))
_GZ_CACHE = {}
_GZ_LOCK = threading.Lock()
COMPRESS_MIN_BYTES = 1024


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".wasm": "application/wasm",
        ".mjs": "application/javascript",
        ".onnx": "application/octet-stream",
    }

    def send_response(self, code, message=None):
        self._status = code
        super().send_response(code, message)

    def end_headers(self):
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        path = self.path.split("?")[0]
        status = getattr(self, "_status", 0)
        if status >= 400:
            self.send_header("Cache-Control", "no-store")
        elif status in (200, 206) and any(d in path for d in CACHE_DIRS):
            self.send_header("Cache-Control", "public, max-age=604800, immutable")
        else:
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def translate_path(self, path):
        local = super().translate_path(path)
        if not os.path.exists(local) and os.path.basename(os.path.dirname(local)) == "assets":
            return os.path.join(REPO, "assets", os.path.basename(local))
        return local

    def do_HEAD(self):
        return self.do_GET()

    def do_GET(self):
        if self._serve_gzip():
            return
        path = self.translate_path(self.path)
        if not os.path.exists(path) and not os.path.splitext(path)[1]:
            self.send_response(302)
            self.send_header("Location", "/")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        return super().do_GET()

    def _serve_gzip(self):
        if "gzip" not in self.headers.get("Accept-Encoding", ""):
            return False
        path = self.translate_path(self.path)
        if not os.path.isfile(path) or not path.endswith(COMPRESS_EXT):
            return False
        try:
            st = os.stat(path)
        except OSError:
            return False
        if st.st_size < COMPRESS_MIN_BYTES:
            return False
        key = (path, st.st_mtime_ns, st.st_size)
        data = _GZ_CACHE.get(key)
        if data is None:
            try:
                with open(path, "rb") as fh:
                    data = gzip.compress(fh.read(), compresslevel=6)
            except OSError:
                return False
            with _GZ_LOCK:
                _GZ_CACHE[key] = data
        self.send_response(200)
        self.send_header("Content-Type", self.guess_type(path))
        self.send_header("Content-Encoding", "gzip")
        self.send_header("Vary", "Accept-Encoding")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)
        return True

    def log_message(self, *args):
        pass


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8766
    host = sys.argv[2] if len(sys.argv) > 2 else "127.0.0.1"
    directory = os.path.abspath(sys.argv[3]) if len(sys.argv) > 3 else os.path.join(REPO, "build")
    if not os.path.isdir(directory):
        sys.exit(f"serve.py: {directory} does not exist; run `npm run build` first")
    with Server((host, port), functools.partial(Handler, directory=directory)) as httpd:
        print(f"serving {directory} on http://{host}:{port}/ (COOP/COEP, gzip on the fly)", flush=True)
        httpd.serve_forever()
