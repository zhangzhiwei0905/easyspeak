#!/usr/bin/env python3
"""Offline, one-request-per-variant paid generation using ElevenLabs SFX v3."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import urllib.error
import urllib.request

from generate_demo_sfx import ENDPOINT, NoRedirect, ROOT, failure_details, load_api_key, preflight_dns

DEMO_DIR = Path(__file__).resolve().parent
V3_DIR = DEMO_DIR / "v3"
MODEL_ID = "eleven_text_to_sound_v3"

V3_VARIANTS = [
    # 每日打卡完成 (4)
    {
        "slug": "v3-01-morning-triumph",
        "title": "晨光满格打卡",
        "subtitle": "马林巴＋铜管钟琴高潮",
        "scenario": "checkin",
        "scenarioLabel": "每日打卡",
        "duration_seconds": 2.2,
        "prompt_influence": 0.45,
        "text": (
            "Bright playful marimba plays four rising notes, then blooms into a warm joyful "
            "major-ninth chord with soft brass, acoustic guitar strum, and crisp sparkling "
            "glockenspiel shimmer. Infectious daily victory chime, studio polish, no speech, "
            "no vocals."
        ),
    },
    {
        "slug": "v3-02-confetti-pop-groove",
        "title": "彩带弹跳律动",
        "subtitle": "彩带爆裂＋电钢木琴跃动",
        "scenario": "checkin",
        "scenarioLabel": "每日打卡",
        "duration_seconds": 2.0,
        "prompt_influence": 0.45,
        "text": (
            "Crisp confetti pop, then a bouncy upbeat electric piano and woody xylophone melody "
            "leaping into a sunny Rhodes major chord hit with playful tambourine shimmer and "
            "clean bright bell tail. Energetic joyful app check-in jingle, no vocals."
        ),
    },
    {
        "slug": "v3-03-heartfelt-sunrise",
        "title": "暖心坚持回响",
        "subtitle": "钢琴琶音＋温暖弦乐日出",
        "scenario": "checkin",
        "scenarioLabel": "每日打卡",
        "duration_seconds": 2.4,
        "prompt_influence": 0.45,
        "text": (
            "Warm felt piano plays a hopeful ascending arpeggio, then swells smoothly with lush "
            "acoustic strings and gentle acoustic guitar harmonics into a proud glowing major "
            "chord with delicate bell sparkles. Moving daily habit chime, no vocals."
        ),
    },
    {
        "slug": "v3-04-snappy-streak-spark",
        "title": "高燃连胜快击",
        "subtitle": "气流蓄力＋三连音干脆落点",
        "scenario": "checkin",
        "scenarioLabel": "每日打卡",
        "duration_seconds": 1.6,
        "prompt_influence": 0.45,
        "text": (
            "Punchy airy whoosh rise, then three snappy ascending synth-marimba notes snapping "
            "into a bold radiant major chord with crisp crystalline bell sparkle. "
            "Ultra-satisfying energetic streak check-in sound, clean finish, no vocals."
        ),
    },
    # 获取成就解锁 (3)
    {
        "slug": "v3-05-starlight-badge",
        "title": "星光徽章点亮",
        "subtitle": "钢片琴竖琴滑音＋管弦绽放",
        "scenario": "achievement",
        "scenarioLabel": "成就解锁",
        "duration_seconds": 2.4,
        "prompt_influence": 0.45,
        "text": (
            "Crystalline celesta and harp sweep upward in a magical glissando, then burst into a "
            "radiant shimmering orchestral-pop achievement chord with warm lush strings and "
            "twinkling high bells fading softly. Nintendo-style unlock joy, no vocals."
        ),
    },
    {
        "slug": "v3-06-golden-constellation",
        "title": "终极满载星光",
        "subtitle": "层叠铃阵＋盛大里程碑号角",
        "scenario": "achievement",
        "scenarioLabel": "成就解锁",
        "duration_seconds": 2.6,
        "prompt_influence": 0.45,
        "text": (
            "Sparkling chime cascade rises swiftly, then erupts into a grand heartwarming "
            "celebratory fanfare with warm bright horns, lush strings, vibrant glockenspiel "
            "harmony, and a lingering starry shimmer tail. Iconic milestone unlock fanfare, no vocals."
        ),
    },
    {
        "slug": "v3-07-playful-stamp-bloom",
        "title": "贴纸盖章绽放",
        "subtitle": "实体盖章触感＋拇指琴星辉",
        "scenario": "achievement",
        "scenarioLabel": "成就解锁",
        "duration_seconds": 1.9,
        "prompt_influence": 0.45,
        "text": (
            "Crisp tactile wooden stamp thump with a tiny pop, then bright kalimba and sparkling "
            "chime notes spiral upward into a cheerful blooming major chord with delicate bell "
            "sparkles. Tactile sticker achievement unlock sound, no vocals."
        ),
    },
    # 完成任务 / 测验收官 (3)
    {
        "slug": "v3-08-breezy-quest-clear",
        "title": "清爽通关小号角",
        "subtitle": "拨弦跳音＋风铃拍手收官",
        "scenario": "task",
        "scenarioLabel": "任务完成",
        "duration_seconds": 2.0,
        "prompt_influence": 0.45,
        "text": (
            "Light bouncy plucked pizzicato strings play a playful rising riff, then resolve "
            "cleanly into a bright cheerful wind-chime and marimba major chord with a crisp clap "
            "accent. Upbeat task clear jingle, clean studio mix, no vocals."
        ),
    },
    {
        "slug": "v3-09-acoustic-high-five",
        "title": "原声击掌收官",
        "subtitle": "木吉他滑音＋击掌＋钢琴和弦",
        "scenario": "task",
        "scenarioLabel": "任务完成",
        "duration_seconds": 2.1,
        "prompt_influence": 0.45,
        "text": (
            "Upbeat fingerpicked acoustic guitar lick rises briskly, then lands with a warm subtle "
            "handclap and rich uplifting piano-and-bell major chord ringing clearly into a clean "
            "fade. Friendly rewarding lesson finish sound, no vocals."
        ),
    },
    {
        "slug": "v3-10-velvet-glow-cadence",
        "title": "丝绒微光收尾",
        "subtitle": "电钢四音上扬＋颤音琴七和弦",
        "scenario": "task",
        "scenarioLabel": "任务完成",
        "duration_seconds": 1.8,
        "prompt_influence": 0.45,
        "text": (
            "Smooth lush warm synth pad and soft electric piano play a rising soulful four-note "
            "cadence, then blossom into a crisp shimmering vibraphone and sparkling bell "
            "major-seventh chord. Modern classy task complete chime, no vocals."
        ),
    },
]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--confirm-paid-generation", action="store_true", required=True)
    parser.add_argument("--only", help="Generate only a single variant slug")
    parser.add_argument("--attempt", type=int, default=1, help="Explicit attempt number for immutable provenance")
    args = parser.parse_args()
    if not args.confirm_paid_generation:
        parser.error("Explicit --confirm-paid-generation required")

    for v in V3_VARIANTS:
        assert len(v["text"]) <= 300, f"Prompt > 300 chars for {v['slug']}: {len(v['text'])}"

    key = load_api_key()
    preflight_dns()

    targets = [v for v in V3_VARIANTS if not args.only or v["slug"] == args.only]
    if not targets:
        raise SystemExit(f"Unknown variant slug: {args.only}")

    raw_dir = V3_DIR / "raw"
    prov_dir = V3_DIR / "provenance"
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
            "scenario": variant["scenario"],
            "provider": "ElevenLabs",
            "documentation": "https://elevenlabs.io/docs/api-reference/text-to-sound-effects/convert",
            "endpoint": "POST /v1/sound-generation?output_format=mp3_44100_128",
            "request": payload,
            "raw_asset": str(raw_path.relative_to(ROOT)),
            "status": "attempted; no automatic retries",
        }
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
                f"Paid SFX v3 generation failed for {slug}: {diagnostics}. Stopping without retry."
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
