"""Build compact read-only ECDICT SQLite DB for offline EasySpeak dictionary lookups.

Source: https://github.com/skywind3000/ECDICT (MIT License)

Usage:
    backend/.venv/bin/python backend/scripts/build_ecdict.py --verify
    backend/.venv/bin/python backend/scripts/build_ecdict.py --csv /path/to/ecdict.csv --verify
    backend/.venv/bin/python backend/scripts/build_ecdict.py --stardict-db /path/to/stardict.db --verify
"""
from __future__ import annotations

import argparse
import csv
import os
import re
import sqlite3
import sys
import tempfile
import time
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable, Mapping, Optional

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.utils.ecdict import (  # noqa: E402
    close_ecdict_connections,
    format_phonetic,
    lookup_ecdict,
    normalize_lookup_word,
    parse_ecdict_translation,
    parse_exchange,
)

DEFAULT_OUTPUT = ROOT / "data" / "dict" / "ecdict.sqlite"
MAX_LOOKUP_LENGTH = 64
WORD_RE = re.compile(r"^[a-z][a-z'\-]*(?: [a-z][a-z'\-]*){0,5}$")
DOWNLOAD_CANDIDATES = (
    "https://github.com/skywind3000/ECDICT/releases/download/1.0.28/ecdict-sqlite-28.zip",
    "https://raw.githubusercontent.com/skywind3000/ECDICT/master/ecdict.csv",
)
VERIFY_SAMPLES = ("barista", "boarding", "check-in", "as soon as", "march", "serendipity")


def _is_valid_query(word: str) -> bool:
    return 0 < len(word) <= MAX_LOOKUP_LENGTH and bool(WORD_RE.match(word))


def _to_int(val: object) -> int:
    try:
        return int(val) if val not in (None, "") else 0
    except (TypeError, ValueError):
        return 0


def _priority(item: dict) -> tuple[int, int, int, int, int, int]:
    return (
        1 if item["raw_word"] == item["norm"] else 0,
        1 if item["lines"] else 0,
        1 if item["frq"] > 0 else 0,
        1 if item["bnc"] > 0 else 0,
        1 if item["phonetic"] else 0,
        len(item["lines"]),
    )


def _merge_candidate(existing: dict, incoming: dict) -> dict:
    if _priority(incoming) > _priority(existing):
        primary, secondary = incoming, existing
    else:
        primary, secondary = existing, incoming

    merged_lines = list(primary["lines"])
    seen = set(merged_lines)
    if len(merged_lines) < 6 and secondary["lines"]:
        added = 0
        for line in secondary["lines"]:
            if line not in seen:
                merged_lines.append(line)
                seen.add(line)
                added += 1
                if added >= 2 or len(merged_lines) >= 8:
                    break

    return {
        "norm": primary["norm"],
        "raw_word": primary["raw_word"],
        "phonetic": primary["phonetic"] or secondary["phonetic"],
        "lines": merged_lines,
        "exchange": primary["exchange"] or secondary["exchange"],
        "bnc": max(primary["bnc"], secondary["bnc"]),
        "frq": max(primary["frq"], secondary["frq"]),
    }


def build_ecdict_from_rows(rows_iter: Iterable[Mapping[str, object]], output_path: Path) -> dict:
    """Filter, deduplicate, and write a compact WITHOUT ROWID SQLite dictionary atomically."""
    started = time.perf_counter()
    entries: dict[str, dict] = {}
    input_rows = 0

    for row in rows_iter:
        input_rows += 1
        raw_word = str(row.get("word") or "").strip()
        if not raw_word:
            continue
        norm = normalize_lookup_word(raw_word)
        if not _is_valid_query(norm):
            continue
        lines = parse_ecdict_translation(str(row.get("translation") or ""))
        exchange = str(row.get("exchange") or "").strip()
        has_lemma = bool(parse_exchange(exchange).get("0")) if exchange else False
        if not lines and not has_lemma:
            continue
        candidate = {
            "norm": norm,
            "raw_word": raw_word,
            "phonetic": format_phonetic(str(row.get("phonetic") or "")),
            "lines": lines,
            "exchange": exchange,
            "bnc": _to_int(row.get("bnc")),
            "frq": _to_int(row.get("frq")),
        }
        prev = entries.get(norm)
        entries[norm] = candidate if prev is None else _merge_candidate(prev, candidate)

    output_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = output_path.with_suffix(output_path.suffix + ".tmp")
    if tmp_path.exists():
        tmp_path.unlink()

    conn = sqlite3.connect(str(tmp_path))
    try:
        conn.execute("PRAGMA journal_mode = OFF")
        conn.execute("PRAGMA synchronous = OFF")
        conn.execute(
            "CREATE TABLE entries ("
            "word TEXT PRIMARY KEY, "
            "phonetic TEXT, "
            "translation TEXT NOT NULL, "
            "exchange TEXT"
            ") WITHOUT ROWID"
        )
        conn.execute(
            "CREATE TABLE meta ("
            "key TEXT PRIMARY KEY, "
            "value TEXT NOT NULL"
            ") WITHOUT ROWID"
        )
        batch = []
        for norm in sorted(entries):
            item = entries[norm]
            batch.append((
                norm,
                item["phonetic"],
                "\n".join(item["lines"]),
                item["exchange"] or None,
            ))
            if len(batch) >= 10000:
                conn.executemany(
                    "INSERT INTO entries (word, phonetic, translation, exchange) VALUES (?, ?, ?, ?)",
                    batch,
                )
                batch.clear()
        if batch:
            conn.executemany(
                "INSERT INTO entries (word, phonetic, translation, exchange) VALUES (?, ?, ?, ?)",
                batch,
            )
        meta_rows = [
            ("source", "https://github.com/skywind3000/ECDICT"),
            ("license", "MIT"),
            ("built_at", datetime.now(timezone.utc).isoformat()),
            ("entry_count", str(len(entries))),
            ("schema_version", "1"),
        ]
        conn.executemany("INSERT INTO meta (key, value) VALUES (?, ?)", meta_rows)
        conn.commit()
        conn.execute("ANALYZE")
        conn.execute("VACUUM")
    finally:
        conn.close()

    close_ecdict_connections()
    os.replace(tmp_path, output_path)
    elapsed = time.perf_counter() - started
    return {
        "input_rows": input_rows,
        "kept_entries": len(entries),
        "size_bytes": output_path.stat().st_size,
        "elapsed_seconds": round(elapsed, 2),
    }


def build_ecdict_from_csv(csv_path: Path, output_path: Path) -> dict:
    with csv_path.open("r", encoding="utf-8-sig", newline="") as fh:
        reader = csv.DictReader(fh)
        return build_ecdict_from_rows(reader, output_path)


def build_ecdict_from_stardict(stardict_path: Path, output_path: Path) -> dict:
    src = sqlite3.connect(f"file:{stardict_path}?mode=ro", uri=True)
    try:
        cur = src.execute("SELECT word, phonetic, translation, exchange, bnc, frq FROM stardict")
        def _iter():
            for word, phonetic, translation, exchange, bnc, frq in cur:
                yield {
                    "word": word,
                    "phonetic": phonetic,
                    "translation": translation,
                    "exchange": exchange,
                    "bnc": bnc,
                    "frq": frq,
                }
        return build_ecdict_from_rows(_iter(), output_path)
    finally:
        src.close()


def download_source(dest_dir: Path, *, url: Optional[str] = None, proxy: Optional[str] = None) -> Path:
    import httpx

    candidates = (url,) if url else DOWNLOAD_CANDIDATES
    last_error: Optional[Exception] = None
    client_kwargs: dict = {"follow_redirects": True, "timeout": 120, "headers": {"User-Agent": "EasySpeak-ECDICT-Builder/1.0"}}
    if proxy:
        client_kwargs["proxy"] = proxy

    for candidate_url in candidates:
        try:
            print(f"Downloading {candidate_url} ...", flush=True)
            filename = Path(candidate_url.split("?", 1)[0]).name or "ecdict_source"
            target = dest_dir / filename
            with httpx.Client(**client_kwargs) as client:
                with client.stream("GET", candidate_url) as resp:
                    resp.raise_for_status()
                    downloaded = 0
                    with target.open("wb") as out:
                        for chunk in resp.iter_bytes(chunk_size=1024 * 256):
                            out.write(chunk)
                            downloaded += len(chunk)
            print(f"Downloaded {downloaded / (1024 * 1024):.1f} MB -> {target}", flush=True)
            if target.suffix.lower() == ".zip":
                with zipfile.ZipFile(target) as zf:
                    members = [m for m in zf.namelist() if m.lower().endswith((".db", ".sqlite", ".csv"))]
                    if not members:
                        raise RuntimeError(f"No .db/.sqlite/.csv found inside {target}")
                    chosen = members[0]
                    zf.extract(chosen, dest_dir)
                    return dest_dir / chosen
            return target
        except Exception as exc:
            last_error = exc
            print(f"Failed from {candidate_url}: {exc}", file=sys.stderr, flush=True)

    raise RuntimeError(f"Unable to download ECDICT source: {last_error}")


def verify_database(output_path: Path) -> None:
    print(f"\nVerifying {output_path}:", flush=True)
    total_ms = 0.0
    for sample in VERIFY_SAMPLES:
        t0 = time.perf_counter()
        result = lookup_ecdict(sample, db_path=output_path)
        ms = (time.perf_counter() - t0) * 1000
        total_ms += ms
        if result:
            head = " | ".join(result["translation"][:2])
            print(f"  OK  {sample:14s} ({ms:.2f} ms) {result['phonetic'] or ''} -> {head}", flush=True)
        else:
            print(f"  MISS {sample:13s} ({ms:.2f} ms)", flush=True)
    print(f"Average lookup latency: {total_ms / len(VERIFY_SAMPLES):.3f} ms", flush=True)


def main() -> int:
    parser = argparse.ArgumentParser(description="Build offline ECDICT SQLite DB for EasySpeak")
    parser.add_argument("--csv", type=Path, help="Local ecdict.csv file")
    parser.add_argument("--stardict-db", type=Path, help="Local stardict.db SQLite file")
    parser.add_argument("--url", help="Custom download URL (.zip or .csv)")
    parser.add_argument("--proxy", help="HTTP/HTTPS proxy URL for downloading")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT, help=f"Output SQLite path (default: {DEFAULT_OUTPUT})")
    parser.add_argument("--verify", action="store_true", help="Spot-check sample lookups after building")
    args = parser.parse_args()

    if args.csv and args.stardict_db:
        parser.error("Specify at most one of --csv and --stardict-db")

    if args.csv:
        stats = build_ecdict_from_csv(args.csv, args.output)
    elif args.stardict_db:
        stats = build_ecdict_from_stardict(args.stardict_db, args.output)
    else:
        with tempfile.TemporaryDirectory(prefix="easyspeak-ecdict-") as tmp:
            source = download_source(Path(tmp), url=args.url, proxy=args.proxy)
            if source.suffix.lower() == ".csv":
                stats = build_ecdict_from_csv(source, args.output)
            else:
                stats = build_ecdict_from_stardict(source, args.output)

    size_mb = stats["size_bytes"] / (1024 * 1024)
    print(
        f"Built {args.output}: {stats['kept_entries']:,} entries "
        f"(from {stats['input_rows']:,} rows), {size_mb:.1f} MB in {stats['elapsed_seconds']}s",
        flush=True,
    )
    if args.verify:
        verify_database(args.output)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
