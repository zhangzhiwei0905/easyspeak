"""Read-only offline ECDICT SQLite lookup engine (zero external dependencies)."""
from __future__ import annotations

import logging
import re
import sqlite3
import threading
from pathlib import Path
from typing import Optional, Union
from urllib.parse import quote

from app.config import get_settings

logger = logging.getLogger("easyspeak.ecdict")

MAX_PHONETIC_LENGTH = 64
_DUP_POS_RE = re.compile(r"^(conj|prep|adv|adj|n|v|vt|vi)\.\s+\1\.\s+")
_MORPH_LABELS = {
    "p": "过去式",
    "d": "过去分词",
    "i": "现在分词",
    "3": "第三人称单数",
    "s": "复数",
    "r": "比较级",
    "t": "最高级",
}

_local = threading.local()
_warned_paths: set[str] = set()
_warn_lock = threading.Lock()


def normalize_lookup_word(raw: str) -> str:
    return re.sub(r"\s+", " ", (raw or "").strip()).lower().replace("’", "'")


def clean_sense(raw: object) -> str:
    text = str(raw).strip()
    if not text:
        return ""
    return _DUP_POS_RE.sub(r"\1. ", text)


def format_phonetic(raw: Optional[str]) -> Optional[str]:
    text = (raw or "").strip()
    if not text:
        return None
    inner = text.strip("/").strip()
    if not inner:
        return None
    if len(inner) + 2 > MAX_PHONETIC_LENGTH:
        for part in re.split(r"[;,]", inner):
            candidate = part.strip()
            if candidate and len(candidate) + 2 <= MAX_PHONETIC_LENGTH:
                inner = candidate
                break
        else:
            inner = inner[: MAX_PHONETIC_LENGTH - 2].rstrip()
    return f"/{inner}/" if inner else None


def parse_ecdict_translation(raw: Optional[str]) -> list[str]:
    if not raw:
        return []
    normalized = str(raw).replace("\\n", "\n").replace("\r\n", "\n")
    lines = [cleaned for line in normalized.split("\n") if (cleaned := clean_sense(line))]
    return list(dict.fromkeys(lines))[:8]


def parse_exchange(raw: Optional[str]) -> dict[str, str]:
    out: dict[str, str] = {}
    if not raw:
        return out
    for part in str(raw).split("/"):
        if ":" not in part:
            continue
        tag, val = part.split(":", 1)
        tag = tag.strip()
        val = val.strip()
        if tag and val:
            out[tag] = val
    return out


def format_morph_label(code: str) -> str:
    labels: list[str] = []
    for ch in code or "":
        label = _MORPH_LABELS.get(ch)
        if label and label not in labels:
            labels.append(label)
    return "/".join(labels) if labels else "变形"


def resolve_ecdict_path(configured: Optional[Union[str, Path]] = None) -> Optional[Path]:
    raw = configured if configured is not None else get_settings().ECDICT_DB_PATH
    text = str(raw).strip() if raw is not None else ""
    if not text:
        return None
    candidate = Path(text).expanduser()
    if candidate.is_file():
        return candidate.resolve()
    if not candidate.is_absolute():
        backend_relative = Path(__file__).resolve().parents[2] / candidate
        if backend_relative.is_file():
            return backend_relative.resolve()
    return None


def _warn_once(key: str, message: str, *args) -> None:
    with _warn_lock:
        if key in _warned_paths:
            return
        _warned_paths.add(key)
    logger.warning(message, *args)


def _get_thread_conns() -> dict[str, tuple[int, sqlite3.Connection, str]]:
    conns = getattr(_local, "ecdict_conns", None)
    if conns is None:
        conns = {}
        _local.ecdict_conns = conns
    return conns


def _open_conn(path: Path) -> Optional[tuple[int, sqlite3.Connection, str]]:
    path_key = str(path)
    try:
        mtime_ns = path.stat().st_mtime_ns
    except OSError:
        return None

    conns = _get_thread_conns()
    cached = conns.get(path_key)
    if cached and cached[0] == mtime_ns:
        return cached
    if cached:
        try:
            cached[1].close()
        except sqlite3.Error:
            pass
        conns.pop(path_key, None)

    uri = f"file:{quote(str(path))}?mode=ro&immutable=1"
    conn: Optional[sqlite3.Connection] = None
    try:
        conn = sqlite3.connect(uri, uri=True, check_same_thread=True)
        tables = {
            row[0]
            for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        }
        if "entries" in tables:
            table_kind = "entries"
        elif "stardict" in tables:
            table_kind = "stardict"
        else:
            conn.close()
            _warn_once(path_key, "ECDICT database %s missing entries/stardict table", path_key)
            return None
        entry = (mtime_ns, conn, table_kind)
        conns[path_key] = entry
        return entry
    except sqlite3.Error as exc:
        if conn is not None:
            try:
                conn.close()
            except sqlite3.Error:
                pass
        _warn_once(path_key, "Failed to open ECDICT database %s: %s", path_key, exc)
        return None


def _query_raw(conn: sqlite3.Connection, table_kind: str, word: str):
    if table_kind == "entries":
        return conn.execute(
            "SELECT word, phonetic, translation, exchange FROM entries WHERE word = ? LIMIT 1",
            (word,),
        ).fetchone()
    return conn.execute(
        "SELECT word, phonetic, translation, exchange FROM stardict WHERE word = ? COLLATE NOCASE LIMIT 1",
        (word,),
    ).fetchone()


def lookup_ecdict(word: str, *, db_path: Optional[Union[str, Path]] = None) -> Optional[dict]:
    """Look up a normalized English word/phrase in the offline ECDICT SQLite DB."""
    w = normalize_lookup_word(word)
    if not w:
        return None
    path = resolve_ecdict_path(db_path)
    if path is None:
        return None
    handle = _open_conn(path)
    if handle is None:
        return None
    _, conn, table_kind = handle

    try:
        row = _query_raw(conn, table_kind, w)
        if row is not None:
            _, raw_phonetic, raw_translation, raw_exchange = row
            phonetic = format_phonetic(raw_phonetic)
            lines = parse_ecdict_translation(raw_translation)
            ex = parse_exchange(raw_exchange)
            lemma_raw = ex.get("0")
            lemma = normalize_lookup_word(lemma_raw) if lemma_raw else ""
            if lines:
                if lemma and lemma != w:
                    lemma_row = _query_raw(conn, table_kind, lemma)
                    if lemma_row is not None:
                        lemma_lines = parse_ecdict_translation(lemma_row[2])
                        if lemma_lines:
                            label = format_morph_label(ex.get("1", ""))
                            note = f"原形 {lemma}（{label}）：{'；'.join(lemma_lines[:2])}"
                            lines = [*lines[:5], note]
                return {"phonetic": phonetic, "translation": lines}
            if lemma and lemma != w:
                lemma_row = _query_raw(conn, table_kind, lemma)
                if lemma_row is not None:
                    lemma_lines = parse_ecdict_translation(lemma_row[2])
                    if lemma_lines:
                        prefix = f"（{lemma} 的{format_morph_label(ex.get('1', ''))}）"
                        return {
                            "phonetic": phonetic,
                            "translation": [prefix, *lemma_lines][:8],
                        }

        # Fallback between hyphenated and spaced two-word forms (e.g. "check in" <-> "check-in")
        variant: Optional[str] = None
        if "-" in w:
            variant = re.sub(r"\s+", " ", w.replace("-", " ").strip())
        elif " " in w and w.count(" ") == 1:
            variant = w.replace(" ", "-")
        if variant and variant != w:
            alt = _query_raw(conn, table_kind, variant)
            if alt is not None:
                alt_lines = parse_ecdict_translation(alt[2])
                if alt_lines:
                    return {
                        "phonetic": format_phonetic(alt[1]),
                        "translation": alt_lines,
                    }
    except sqlite3.Error as exc:
        _warn_once(f"{path}:query", "ECDICT query failed on %s: %s", path, exc)
    return None


def close_ecdict_connections() -> None:
    conns = _get_thread_conns()
    for _, conn, _ in list(conns.values()):
        try:
            conn.close()
        except sqlite3.Error:
            pass
    conns.clear()


def ecdict_status(db_path: Optional[Union[str, Path]] = None) -> dict:
    path = resolve_ecdict_path(db_path)
    if path is None:
        return {"available": False, "path": None, "entries": 0}
    handle = _open_conn(path)
    if handle is None:
        return {"available": False, "path": str(path), "entries": 0}
    _, conn, table_kind = handle
    table_name = "entries" if table_kind == "entries" else "stardict"
    try:
        count = int(conn.execute(f"SELECT COUNT(*) FROM {table_name}").fetchone()[0])
    except sqlite3.Error:
        count = 0
    return {"available": True, "path": str(path), "entries": count}
