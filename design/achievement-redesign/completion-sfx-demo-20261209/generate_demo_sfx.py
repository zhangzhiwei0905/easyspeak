#!/usr/bin/env python3
"""Offline, one-request-per-variant paid generation for EasySpeak completion SFX demo."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import socket
import ssl
import urllib.error
import urllib.request

DEMO_DIR = Path(__file__).resolve().parent
ROOT = DEMO_DIR.parents[2]
ENDPOINT = "https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128"
MODEL_ID = "eleven_text_to_sound_v2"

VARIANTS = [
    {
        "slug": "01-sunlit-fanfare",
        "title": "阳光欢呼号角",
        "subtitle": "经典活力高光",
        "duration_seconds": 2.3,
        "prompt_influence": 0.45,
        "text": (
            "Uplifting celebratory fanfare jingle for completing a daily learning milestone. "
            "Crisp ascending marimba and harp arpeggio building swiftly into a lush triumphant "
            "major-ninth chord with warm brass swell, sparkling glockenspiel chimes, crisp "
            "handclap pop at peak, and shimmering bell finish. High emotional payoff. Sound "
            "effect only, no speech, no vocals, no crowd, no loop."
        ),
    },
    {
        "slug": "02-sparkling-bloom",
        "title": "星光绽放和弦",
        "subtitle": "通透点亮徽章感",
        "duration_seconds": 2.2,
        "prompt_influence": 0.45,
        "text": (
            "Magical heartwarming achievement unlock fanfare for a joyful app. Rising crystalline "
            "celesta and bright kalimba notes accelerating into a radiant blooming major chord "
            "with warm string swell, shimmering harp glissando, and sparkling bell chimes "
            "resolving warmly. Nintendo-inspired polish. Pure sound effect only, no speech, no "
            "vocals, no noise, no loop."
        ),
    },
    {
        "slug": "03-playful-groove",
        "title": "轻快彩带律动",
        "subtitle": "俏皮贴纸画风",
        "duration_seconds": 2.2,
        "prompt_influence": 0.45,
        "text": (
            "Vibrant catchy completion jingle for a playful learning app. Bouncy syncopated "
            "electric piano and woody xylophone riff with a crisp confetti pop accent, bursting "
            "into a bright warm synth-brass and lush Rhodes major chord stab with sparkling chime "
            "tail. Energetic and gratifying. Instrumental sound effect only, no speech, no vocals, "
            "no loop."
        ),
    },
    {
        "slug": "04-warm-acoustic",
        "title": "暖阳原声吉他",
        "subtitle": "温暖陪伴与成就感",
        "duration_seconds": 2.4,
        "prompt_influence": 0.45,
        "text": (
            "Emotionally inspiring warm completion chime for an English study app. Bright "
            "fingerpicked acoustic guitar harmonics and warm piano notes rising swiftly into a "
            "rich uplifting acoustic chord with gentle shaker lift, warm bass, and sparkling bells "
            "ringing cleanly at climax. Heartwarming studio polish. Pure sound effect only, no "
            "speech, no vocals, no loop."
        ),
    },
    {
        "slug": "05-crisp-punchy",
        "title": "利落高燃短章",
        "subtitle": "干脆有力百听不腻",
        "duration_seconds": 1.8,
        "prompt_influence": 0.45,
        "text": (
            "Punchy satisfying short victory chime for completing a daily study streak. Snappy "
            "bright rising three-note synth-bell and marimba hook hitting a bold resonant major "
            "chord climax with airy shimmer, subtle whoosh swell, and crisp sparkling bell "
            "resolution. High energy UI polish. Pure sound effect only, no speech, no vocals, "
            "no loop."
        ),
    },
]


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """A redirect must never turn one authorized POST into another request."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def failure_details(error: Exception) -> dict:
    details: dict[str, object] = {"failure_type": type(error).__name__}
    if isinstance(error, urllib.error.HTTPError):
        details["http_status"] = error.code
    elif isinstance(error, urllib.error.URLError):
        reason = error.reason
        details["transport_reason_type"] = type(reason).__name__
        if isinstance(reason, ssl.SSLCertVerificationError):
            details["transport_reason"] = "TLS certificate verification failed"
            details["tls_verify_code"] = reason.verify_code
        elif isinstance(reason, TimeoutError):
            details["transport_reason"] = "transport timeout"
        elif isinstance(reason, OSError) and reason.errno is not None:
            details["transport_errno"] = reason.errno
    elif isinstance(error, TimeoutError):
        details["transport_reason"] = "transport timeout"
    return details


def load_api_key() -> str:
    env_path = ROOT / "backend/.env"
    if not env_path.exists():
        raise SystemExit("Missing backend/.env")
    for line in env_path.read_text(encoding="utf-8").splitlines():
        name, separator, value = line.partition("=")
        if separator and name.strip() == "ELEVENLABS_API_KEY":
            key = value.strip().strip("\"'")
            if key:
                return key
    raise SystemExit("Missing ELEVENLABS_API_KEY in backend/.env")


def preflight_dns() -> None:
    try:
        socket.getaddrinfo("api.elevenlabs.io", 443)
    except OSError as exc:
        raise SystemExit(
            f"Pre-flight DNS check failed for api.elevenlabs.io: {type(exc).__name__} (errno={exc.errno}). "
            "No provenance locks written and no paid requests sent."
        ) from None


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--confirm-paid-generation", action="store_true", required=True)
    parser.add_argument("--only", help="Generate only a single variant slug")
    parser.add_argument("--attempt", type=int, default=1, help="Explicit attempt number for immutable provenance")
    args = parser.parse_args()
    if not args.confirm_paid_generation:
        parser.error("Explicit --confirm-paid-generation required")

    for v in VARIANTS:
        assert len(v["text"]) <= 420, f"Prompt too long for {v['slug']}: {len(v['text'])}"

    key = load_api_key()
    preflight_dns()

    targets = [v for v in VARIANTS if not args.only or v["slug"] == args.only]
    if not targets:
        raise SystemExit(f"Unknown variant slug: {args.only}")

    raw_dir = DEMO_DIR / "raw"
    prov_dir = DEMO_DIR / "provenance"
    raw_dir.mkdir(parents=True, exist_ok=True)
    prov_dir.mkdir(parents=True, exist_ok=True)

    for variant in targets:
        slug = variant["slug"]
        raw_path = raw_dir / f"{slug}.mp3"
        suffix = f"-attempt{args.attempt}" if args.attempt > 1 else ""
        prov_path = prov_dir / f"{slug}{suffix}.json"
        if raw_path.exists() or prov_path.exists():
            print(f"Skipping {slug}: output or provenance already exists")
            continue

        payload = {
            "text": variant["text"],
            "model_id": MODEL_ID,
            "duration_seconds": variant["duration_seconds"],
            "prompt_influence": variant["prompt_influence"],
            "loop": False,
        }
        record: dict[str, object] = {
            "slug": slug,
            "title": variant["title"],
            "subtitle": variant["subtitle"],
            "provider": "ElevenLabs",
            "documentation": "https://elevenlabs.io/docs/api-reference/text-to-sound-effects/convert",
            "endpoint": "POST /v1/sound-generation?output_format=mp3_44100_128",
            "request": payload,
            "raw_asset": str(raw_path.relative_to(ROOT)),
            "status": "attempted; no automatic retries",
        }
        # Persist provenance before the single POST so an ambiguous failure is never retried.
        with prov_path.open("x", encoding="utf-8") as handle:
            handle.write(json.dumps(record, ensure_ascii=False, indent=2) + "\n")

        request = urllib.request.Request(
            ENDPOINT,
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "xi-api-key": key,
                "Content-Type": "application/json",
                "Accept": "audio/mpeg",
            },
            method="POST",
        )
        try:
            opener = urllib.request.build_opener(NoRedirect())
            with opener.open(request, timeout=120) as response:
                audio = response.read()
                content_type = response.headers.get("Content-Type", "")
                if "audio" not in content_type or len(audio) < 1000:
                    raise ValueError("Provider did not return valid audio")
            raw_path.write_bytes(audio)
        except (urllib.error.URLError, ValueError, TimeoutError) as error:
            details = failure_details(error)
            record["status"] = "failed; generation blocked; do not retry"
            record.update(details)
            prov_path.write_text(json.dumps(record, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            diagnostics = json.dumps(details, sort_keys=True)
            raise SystemExit(
                f"Paid generation failed for {slug}: {diagnostics}. Stopping without retry or further requests."
            ) from None

        record.update(
            status="generated with exactly one paid POST",
            bytes=len(audio),
            sha256=hashlib.sha256(audio).hexdigest(),
        )
        prov_path.write_text(json.dumps(record, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"Generated {raw_path.relative_to(ROOT)} ({len(audio)} bytes); no credentials recorded")


if __name__ == "__main__":
    main()
