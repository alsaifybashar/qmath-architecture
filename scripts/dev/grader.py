"""Serves the SymPy grader's Vercel handler on 127.0.0.1:8000 for `pnpm dev` (README in services/grader)."""
import os
import sys
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "services", "grader", "api"))
from grade import handler  # noqa: E402

ThreadingHTTPServer(("127.0.0.1", 8000), handler).serve_forever()
