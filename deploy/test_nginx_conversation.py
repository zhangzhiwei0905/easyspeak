"""Offline invariants for the relay ingress; never reloads or contacts nginx."""
from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[1]


class RealtimeIngressTests(unittest.TestCase):
    def test_exact_relay_location_supports_bounded_websocket_upgrade(self):
        config = (ROOT / "deploy/nginx-easyspeak.conf").read_text()
        match = re.search(r"location = /api/v1/conversation/relay\s*\{([^}]+)\}", config)
        self.assertIsNotNone(match)
        relay = match.group(1)
        for directive in (
            "proxy_http_version 1.1;", "proxy_set_header Upgrade $http_upgrade;",
            'proxy_set_header Connection "upgrade";', "proxy_buffering off;",
            "proxy_read_timeout 45s;", "proxy_send_timeout 45s;", "access_log off;",
        ):
            self.assertIn(directive, relay)
        self.assertLess(config.index("location = /api/v1/conversation/relay"), config.index("location /api"))

    def test_backend_declares_tested_websocket_client_directly(self):
        requirements = (ROOT / "backend/requirements.txt").read_text().splitlines()
        self.assertIn("websockets==15.0.1", requirements)


if __name__ == "__main__":
    unittest.main()
