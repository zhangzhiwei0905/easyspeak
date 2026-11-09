"""Replay real browser adapter controls against the actual relay's admission/bounds.

Invoked by qwen-conversation.spec.ts with a captured, timestamped control trace.
All provider traffic is replaced by the same offline upstream used in unit tests.
"""
import json
import sys
import time

from tests.test_qwen_realtime import QwenRealtimeTest


def replay(trace):
    case = QwenRealtimeTest()
    try:
        case.setUp()
        bootstrap = case.bootstrap()
        with case.connect():
            with case.socket() as ws:
                case.auth(ws, bootstrap)
                case.assertEqual(ws.receive_json()["type"], "ready")
                started = time.monotonic()
                for frame in trace:
                    delay = frame["at"] / 1000 - (time.monotonic() - started)
                    if delay > 0:
                        time.sleep(delay)
                    ws.send_json(frame["event"])
                while True:
                    event = ws.receive_json()
                    case.assertNotEqual(event["type"], "error", event)
                    if event["type"] == "ended":
                        break
        print(f"Actual relay accepted {len(trace)} adapter controls without overload")
    finally:
        case.doCleanups()


if __name__ == "__main__":
    replay(json.load(sys.stdin))
