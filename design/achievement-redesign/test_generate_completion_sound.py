"""Offline helper safety tests: no provider calls or real credentials."""
import contextlib
import importlib.util
import io
import json
import ssl
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import urllib.error

spec = importlib.util.spec_from_file_location("generate_completion_sound", Path(__file__).with_name("generate_completion_sound.py"))
generator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(generator)


class CompletionSoundGenerationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        for directory in ("backend", "web/public/audio", "design/achievement-redesign"):
            (self.root / directory).mkdir(parents=True)
        (self.root / "backend/.env").write_text("ELEVENLABS_API_KEY=local-test-only\n")
        self.provenance = self.root / "design/achievement-redesign/completion-sound-20261110.json"
        self.root_patch = patch.object(generator, "ROOT", self.root)
        self.root_patch.start()
        self.addCleanup(self.root_patch.stop)

    def test_explicit_paid_opt_in_required_without_contacting_provider(self):
        with patch("sys.argv", ["generator"]), patch.object(generator.urllib.request.OpenerDirector, "open") as request, contextlib.redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit):
                generator.main()
            request.assert_not_called()

    def test_http_failure_is_one_attempt_and_persisted_record_blocks_retry(self):
        failure = urllib.error.HTTPError("https://provider.invalid", 403, "Forbidden", {}, io.BytesIO(b"private provider body"))
        with patch("sys.argv", ["generator", "--confirm-paid-generation"]), patch.object(generator.urllib.request.OpenerDirector, "open", side_effect=failure) as request, contextlib.redirect_stderr(io.StringIO()):
            with self.assertRaisesRegex(SystemExit, "No retry performed"):
                generator.main()
            self.assertEqual(request.call_count, 1)
            record = json.loads(self.provenance.read_text())
            self.assertEqual(record["http_status"], 403)
            self.assertEqual(record["failure_type"], "HTTPError")
            self.assertNotIn("local-test-only", self.provenance.read_text())
            self.assertNotIn("private provider body", self.provenance.read_text())
            with self.assertRaises(SystemExit):
                generator.main()
            self.assertEqual(request.call_count, 1)
            self.assertFalse((self.root / "web/public/audio/completion-20261110.mp3").exists())

    def test_explicit_attempt_preserves_first_record_and_refuses_reuse(self):
        self.provenance.write_text('{"status": "original failure; immutable"}')
        original = self.provenance.read_bytes()
        second = self.provenance.with_name("completion-sound-20261110-attempt2.json")
        args = ["generator", "--confirm-paid-generation", "--provenance", str(second)]
        failure = urllib.error.URLError(ssl.SSLCertVerificationError(1, "private details"))
        failure.reason.verify_code = 20
        with patch("sys.argv", args), patch.object(generator.urllib.request.OpenerDirector, "open", side_effect=failure) as request, contextlib.redirect_stderr(io.StringIO()):
            with self.assertRaisesRegex(SystemExit, "TLS certificate verification failed"):
                generator.main()
            with self.assertRaises(SystemExit):
                generator.main()
            self.assertEqual(request.call_count, 1)
        self.assertEqual(self.provenance.read_bytes(), original)
        record = json.loads(second.read_text())
        self.assertEqual(record["tls_verify_code"], 20)
        self.assertNotIn("private details", second.read_text())

    def test_existing_explicit_output_blocks_request(self):
        output = self.root / "web/public/audio/other-version.mp3"
        output.write_bytes(b"existing")
        with patch("sys.argv", ["generator", "--confirm-paid-generation", "--output", str(output)]), patch.object(generator.urllib.request.OpenerDirector, "open") as request, contextlib.redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit):
                generator.main()
            request.assert_not_called()
        self.assertEqual(output.read_bytes(), b"existing")

    def test_redirect_does_not_issue_another_request(self):
        calls = []

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                calls.append(self.path)
                self.send_response(302)
                self.send_header("Location", "/should-not-be-requested")
                self.end_headers()

            def do_GET(self):
                calls.append(self.path)
                self.send_response(200)
                self.end_headers()

            def log_message(self, *args):
                pass

        server = HTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            request = generator.urllib.request.Request(f"http://127.0.0.1:{server.server_port}/single", data=b"{}", method="POST")
            with self.assertRaises(urllib.error.HTTPError) as failure:
                generator.urllib.request.build_opener(generator.NoRedirect()).open(request, timeout=2)
            self.assertEqual(failure.exception.code, 302)
            failure.exception.close()
            self.assertEqual(calls, ["/single"])
        finally:
            server.shutdown()
            thread.join()
            server.server_close()

    def test_success_saves_audio_and_secret_free_provenance(self):
        response = io.BytesIO(b"ID3" + b"audio" * 400)
        response.headers = {"Content-Type": "audio/mpeg"}
        with patch("sys.argv", ["generator", "--confirm-paid-generation"]), patch.object(generator.urllib.request.OpenerDirector, "open", return_value=response) as request, contextlib.redirect_stdout(io.StringIO()):
            generator.main()
            self.assertEqual(request.call_count, 1)
            self.assertEqual(json.loads(request.call_args.args[0].data), generator.PAYLOAD)
        record = json.loads(self.provenance.read_text())
        self.assertEqual(record["bytes"], 2003)
        self.assertEqual(len(record["sha256"]), 64)
        self.assertNotIn("local-test-only", self.provenance.read_text())


if __name__ == "__main__":
    unittest.main()
