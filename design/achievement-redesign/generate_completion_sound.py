"""Offline, one-request-only paid generation. Never imported by the application."""
import argparse
import hashlib
import json
from pathlib import Path
import ssl
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[2]
PAYLOAD = {
    "text": "A short cheerful playful victory chime for completing an English learning session. Whimsical ascending marimba and soft sparkling bells, a warm bouncy celebratory flourish with a clean gentle finish. Friendly, fun and satisfying, not a harsh fanfare. Sound effect only, no speech, no vocals, no background ambience, no loop.",
    "model_id": "eleven_text_to_sound_v2",
    "duration_seconds": 1.8,
    "prompt_influence": 0.3,
    "loop": False,
}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """A redirect must never turn one authorized POST into another request."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def failure_details(error):
    details = {"failure_type": type(error).__name__}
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
    # Never persist exception messages, URLs, headers or provider response bodies.
    return details


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--confirm-paid-generation", action="store_true", required=True)
    parser.add_argument("--output", default="web/public/audio/completion-20261110.mp3")
    parser.add_argument("--provenance", default="design/achievement-redesign/completion-sound-20261110.json")
    args = parser.parse_args()
    if not args.confirm_paid_generation:
        parser.error("Explicit paid opt-in required")
    output = (ROOT / args.output).resolve()
    provenance = (ROOT / args.provenance).resolve()
    if not output.is_relative_to(ROOT) or not provenance.is_relative_to(ROOT):
        parser.error("Output/provenance must remain inside the repository")
    if output == provenance:
        parser.error("Output and provenance must use distinct paths")
    if output.exists() or provenance.exists():
        parser.error("Output/provenance already exists; refusing another paid request")
    key = None
    for line in (ROOT / "backend/.env").read_text().splitlines():
        name, separator, value = line.partition("=")
        if separator and name.strip() == "ELEVENLABS_API_KEY":
            key = value.strip().strip("\"'")
    if not key:
        parser.error("Missing configured ElevenLabs key")
    record = {
        "provider": "ElevenLabs",
        "documentation": "https://elevenlabs.io/docs/api-reference/text-to-sound-effects/convert",
        "endpoint": "POST /v1/sound-generation?output_format=mp3_44100_128",
        "request": PAYLOAD,
        "asset": str(output.relative_to(ROOT)),
        "status": "attempted; no automatic retries",
    }
    # Persist before the only POST: an ambiguous network failure must not be retried.
    with provenance.open("x") as handle:
        handle.write(json.dumps(record, indent=2) + "\n")
    request = urllib.request.Request(
        "https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128",
        data=json.dumps(PAYLOAD).encode(),
        headers={"xi-api-key": key, "Content-Type": "application/json", "Accept": "audio/mpeg"},
        method="POST",
    )
    try:
        opener = urllib.request.build_opener(NoRedirect())
        with opener.open(request, timeout=120) as response:
            audio = response.read()
            if "audio" not in response.headers.get("Content-Type", "") or len(audio) < 1000:
                raise ValueError("Provider did not return valid audio")
        output.write_bytes(audio)
    except (urllib.error.URLError, ValueError, TimeoutError) as error:
        record["status"] = "failed; generation blocked; do not retry"
        record.update(failure_details(error))
        provenance.write_text(json.dumps(record, indent=2) + "\n")
        diagnostics = json.dumps(failure_details(error), sort_keys=True)
        raise SystemExit(f"Paid generation failed: {diagnostics}. No retry performed.") from None
    record.update(status="generated with exactly one paid POST", bytes=len(audio), sha256=hashlib.sha256(audio).hexdigest())
    provenance.write_text(json.dumps(record, indent=2) + "\n")
    print(f"Generated {output.relative_to(ROOT)} ({len(audio)} bytes); no credentials recorded")


if __name__ == "__main__":
    main()
