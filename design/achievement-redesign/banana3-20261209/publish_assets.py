#!/usr/bin/env python3
"""Normalize comeback badge, export all 19 transparent WebP badges, and write manifest.json."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

import numpy as np
from PIL import Image

from build_preview import BADGES_DIR, BADGE_SIZE, RAW_DIR, REPO, _ensure_rgba_foreground, _extract_groups, _normalize_badge

PUBLIC_DIR = REPO / "web/public/achievements/banana3-20261209"
ART_ROOT = "/achievements/banana3-20261209"

ASSET_NAMES = [
    "learning-1", "learning-10", "learning-30",
    "streak-3", "streak-7", "streak-14", "streak-30",
    "word-10", "word-50", "word-100",
    "phrase-10", "phrase-30", "phrase-50",
    "quiz-20", "quiz-100", "quiz-500",
    "quiz-accuracy", "ultimate", "comeback",
]

AWARDS = [
    {"id": "first_learn", "category": "learning", "target": 1, "file": "learning-1.webp"},
    {"id": "learn_10", "category": "learning", "target": 10, "file": "learning-10.webp"},
    {"id": "learn_30", "category": "learning", "target": 30, "file": "learning-30.webp"},
    {"id": "streak_3", "category": "streak", "target": 3, "file": "streak-3.webp"},
    {"id": "streak_7", "category": "streak", "target": 7, "file": "streak-7.webp"},
    {"id": "streak_14", "category": "streak", "target": 14, "file": "streak-14.webp"},
    {"id": "streak_30", "category": "streak", "target": 30, "file": "streak-30.webp"},
    {"id": "word_10", "category": "word", "target": 10, "file": "word-10.webp"},
    {"id": "word_50", "category": "word", "target": 50, "file": "word-50.webp"},
    {"id": "word_100", "category": "word", "target": 100, "file": "word-100.webp"},
    {"id": "phrase_10", "category": "phrase", "target": 10, "file": "phrase-10.webp"},
    {"id": "phrase_30", "category": "phrase", "target": 30, "file": "phrase-30.webp"},
    {"id": "phrase_50", "category": "phrase", "target": 50, "file": "phrase-50.webp"},
    {"id": "quiz_20", "category": "quiz", "target": 20, "file": "quiz-20.webp"},
    {"id": "quiz_100", "category": "quiz", "target": 100, "file": "quiz-100.webp"},
    {"id": "quiz_500", "category": "quiz", "target": 500, "file": "quiz-500.webp"},
    {"id": "quiz_accuracy", "category": "quiz", "target": 80, "file": "quiz-accuracy.webp"},
    {"id": "ultimate_all", "category": "ultimate", "target": 17, "file": "ultimate.webp"},
]


def normalize_comeback() -> Path:
    raw_path = RAW_DIR / "comeback.png"
    arr = _ensure_rgba_foreground(Image.open(raw_path))
    clusters = _extract_groups(arr, expected=1, layout="1x1")
    out_path = BADGES_DIR / "comeback.png"
    _normalize_badge(clusters[0], out_path)
    return out_path


def publish() -> None:
    normalize_comeback()
    PUBLIC_DIR.mkdir(parents=True, exist_ok=True)

    assets_meta = []
    hashes = set()
    total_bytes = 0

    for name in ASSET_NAMES:
        src_png = BADGES_DIR / f"{name}.png"
        assert src_png.exists(), f"Missing normalized badge: {src_png}"
        dst_webp = PUBLIC_DIR / f"{name}.webp"

        img = Image.open(src_png).convert("RGBA")
        assert img.size == (BADGE_SIZE, BADGE_SIZE)
        img.save(dst_webp, format="WEBP", quality=92, method=6)

        raw_bytes = dst_webp.read_bytes()
        assert len(raw_bytes) > 1000, f"WebP too small: {dst_webp}"
        assert raw_bytes[:4] == b"RIFF" and raw_bytes[8:12] == b"WEBP", f"Invalid WebP header: {dst_webp}"

        reloaded = Image.open(dst_webp)
        assert reloaded.size == (BADGE_SIZE, BADGE_SIZE), f"Bad WebP size: {dst_webp} {reloaded.size}"
        assert reloaded.mode == "RGBA", f"Expected RGBA WebP: {dst_webp} {reloaded.mode}"
        alpha = np.asarray(reloaded)[:, :, 3]
        assert alpha[0, 0] == 0 and alpha[0, -1] == 0 and alpha[-1, 0] == 0 and alpha[-1, -1] == 0, (
            f"Non-transparent corner in {dst_webp}"
        )
        assert int(alpha.max()) == 255, f"Missing opaque pixels in {dst_webp}"

        sha = hashlib.sha256(raw_bytes).hexdigest()
        assert sha not in hashes, f"Duplicate SHA-256 for {name}"
        hashes.add(sha)
        total_bytes += len(raw_bytes)

        assets_meta.append({
            "name": name,
            "file": f"{name}.webp",
            "width": BADGE_SIZE,
            "height": BADGE_SIZE,
            "bytes": len(raw_bytes),
            "sha256": sha,
        })

    manifest = {
        "artRoot": ART_ROOT,
        "assets": assets_meta,
        "achievements": AWARDS,
        "comeback": "comeback.webp",
    }
    manifest_path = Path(__file__).resolve().parent / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(f"Published {len(assets_meta)} WebP badges to {PUBLIC_DIR}")
    print(f"Total size: {total_bytes / 1024:.1f} KB ({total_bytes} bytes)")
    print(f"Manifest: {manifest_path}")


if __name__ == "__main__":
    publish()
