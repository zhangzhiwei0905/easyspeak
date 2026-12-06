#!/usr/bin/env python3
"""Controlled CLI helper for EasySpeak cross-model content auditing.

Pure Python 3 standard library. Reads API credentials from environment variables
or ~/.config/easyspeak/audit.env without ever printing secret values.
"""

import argparse
import copy
import fcntl
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Optional

DEFAULT_API_BASE = "https://easyspeak.amazingzz.xyz/api/v1"
DEFAULT_ENV_PATH = Path.home() / ".config" / "easyspeak" / "audit.env"
DEFAULT_LOCK_PATH = "/tmp/easyspeak-content-audit.lock"
_ZHI_PREFIX_RE = re.compile(r"^(?:指的是?|指(?=[:：\s、，,]))[:：\s、，,]*")


def normalize_text(text: str) -> str:
    return re.sub(r"[^\w\s]", "", (text or "").lower()).replace(" ", "").strip()


def load_config() -> tuple[str, str]:
    env_values: dict[str, str] = {}
    env_path = Path(os.environ.get("EASYSPEAK_AUDIT_ENV", str(DEFAULT_ENV_PATH)))
    if env_path.is_file():
        for raw_line in env_path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            env_values[k.strip()] = v.strip().strip('"').strip("'")

    base = (
        os.environ.get("EASYSPEAK_API_BASE")
        or env_values.get("EASYSPEAK_API_BASE")
        or DEFAULT_API_BASE
    ).rstrip("/")
    api_key = (
        os.environ.get("EASYSPEAK_ADMIN_API_KEY")
        or env_values.get("EASYSPEAK_ADMIN_API_KEY")
        or ""
    ).strip()
    if not api_key:
        raise RuntimeError(
            f"缺少 EASYSPEAK_ADMIN_API_KEY（请配置环境变量或 {env_path}）"
        )
    return base, api_key


@contextmanager
def nonblocking_lock(lock_path: Optional[str]):
    if not lock_path:
        yield
        return
    path = Path(lock_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fh = path.open("w", encoding="utf-8")
    try:
        try:
            fcntl.flock(fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise RuntimeError("LOCKED") from exc
        fh.write(str(os.getpid()))
        fh.flush()
        yield
    finally:
        try:
            fcntl.flock(fh.fileno(), fcntl.LOCK_UN)
        except OSError:
            pass
        fh.close()


def api_request(
    base: str,
    api_key: str,
    method: str,
    path: str,
    payload: Optional[dict] = None,
    timeout: int = 60,
) -> Any:
    url = f"{base}{path}"
    headers = {"X-API-Key": api_key, "Accept": "application/json"}
    data = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")[:500]
        raise RuntimeError(f"HTTP {exc.code}: {body}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"网络请求失败: {exc.reason}") from exc


def validate_result_payload(batch: dict, result: dict) -> list[str]:
    """Deterministic pre-submit validation matching backend rules."""
    errors: list[str] = []
    if not isinstance(result, dict):
        return ["结果文件必须是 JSON 对象"]

    batch_items = batch.get("items") or []
    by_rev = {item.get("revision_id"): item for item in batch_items if isinstance(item, dict)}

    auditor_model = str(result.get("auditor_model") or "").strip()
    if not auditor_model:
        errors.append("auditor_model 不能为空")

    entries = result.get("results")
    if not isinstance(entries, list) or not entries:
        errors.append("results 必须是非空数组")
        return errors

    seen_revs: set[str] = set()
    for idx, entry in enumerate(entries):
        prefix = f"results[{idx}]"
        if not isinstance(entry, dict):
            errors.append(f"{prefix} 必须是对象")
            continue
        rev_id = str(entry.get("revision_id") or "").strip()
        if not rev_id:
            errors.append(f"{prefix}.revision_id 不能为空")
            continue
        if rev_id in seen_revs:
            errors.append(f"{prefix}.revision_id 重复: {rev_id}")
            continue
        seen_revs.add(rev_id)

        batch_item = by_rev.get(rev_id)
        if batch_item is None:
            errors.append(f"{prefix}.revision_id ({rev_id}) 不在本次拉取批次中")
            continue

        expected_hash = str(entry.get("expected_payload_hash") or "").strip()
        if expected_hash != batch_item.get("payload_hash"):
            errors.append(f"{prefix} ({rev_id}) expected_payload_hash 与批次不一致")

        verdict = entry.get("verdict")
        if verdict not in ("pass", "revised", "flag"):
            errors.append(f"{prefix} ({rev_id}) verdict 必须是 pass/revised/flag")
            continue

        for score_field in ("overall_score",):
            val = entry.get(score_field)
            if not isinstance(val, int) or not (0 <= val <= 100):
                errors.append(f"{prefix}.{score_field} 必须是 0-100 整数")
        post_score = entry.get("post_revision_score")
        if post_score is not None and (not isinstance(post_score, int) or not (0 <= post_score <= 100)):
            errors.append(f"{prefix}.post_revision_score 必须是 0-100 整数或 null")

        dims = entry.get("dimension_scores")
        if not isinstance(dims, dict):
            errors.append(f"{prefix}.dimension_scores 必须是对象")
        else:
            for dim_key in ("topic_relevance", "difficulty_fit", "authenticity", "quiz_readiness", "accuracy"):
                d_val = dims.get(dim_key)
                if not isinstance(d_val, int) or not (0 <= d_val <= 100):
                    errors.append(f"{prefix}.dimension_scores.{dim_key} 必须是 0-100 整数")

        if not str(entry.get("summary") or "").strip():
            errors.append(f"{prefix}.summary 不能为空")

        orig_content = batch_item.get("content") or {}
        orig_phrases = orig_content.get("phrases") or []
        orig_words = orig_content.get("words") or []
        merged = copy.deepcopy(orig_content)

        p_reviews = entry.get("phrase_reviews") or []
        w_reviews = entry.get("word_reviews") or []
        if not isinstance(p_reviews, list) or not isinstance(w_reviews, list):
            errors.append(f"{prefix}.phrase_reviews / word_reviews 必须是数组")
            continue

        replaced_p_idx: set[int] = set()
        seen_p_idx: set[int] = set()
        for pr in p_reviews:
            p_idx = pr.get("index")
            if not isinstance(p_idx, int) or not (0 <= p_idx < len(orig_phrases)):
                errors.append(f"{prefix}.phrase_reviews index 越界: {p_idx}")
                continue
            if p_idx in seen_p_idx:
                errors.append(f"{prefix}.phrase_reviews index 重复: {p_idx}")
                continue
            seen_p_idx.add(p_idx)
            action = pr.get("action")
            if action not in ("keep", "replace"):
                errors.append(f"{prefix}.phrase_reviews[{p_idx}].action 无效: {action}")
                continue
            if action == "replace":
                rep = pr.get("replacement")
                if not isinstance(rep, dict):
                    errors.append(f"{prefix}.phrase_reviews[{p_idx}] action=replace 但缺少 replacement")
                else:
                    replaced_p_idx.add(p_idx)
                    merged["phrases"][p_idx] = copy.deepcopy(rep)

        replaced_w_idx: set[int] = set()
        seen_w_idx: set[int] = set()
        for wr in w_reviews:
            w_idx = wr.get("index")
            if not isinstance(w_idx, int) or not (0 <= w_idx < len(orig_words)):
                errors.append(f"{prefix}.word_reviews index 越界: {w_idx}")
                continue
            if w_idx in seen_w_idx:
                errors.append(f"{prefix}.word_reviews index 重复: {w_idx}")
                continue
            seen_w_idx.add(w_idx)
            action = wr.get("action")
            if action not in ("keep", "replace"):
                errors.append(f"{prefix}.word_reviews[{w_idx}].action 无效: {action}")
                continue
            if action == "replace":
                rep = wr.get("replacement")
                if not isinstance(rep, dict):
                    errors.append(f"{prefix}.word_reviews[{w_idx}] action=replace 但缺少 replacement")
                else:
                    replaced_w_idx.add(w_idx)
                    merged["words"][w_idx] = copy.deepcopy(rep)

        meta_updates = entry.get("meta_updates")
        has_meta_update = False
        if isinstance(meta_updates, dict):
            for field in ("introduction", "practice_tips"):
                val = meta_updates.get(field)
                if isinstance(val, str) and val.strip() and val.strip() != (orig_content.get(field) or "").strip():
                    has_meta_update = True

        has_change = bool(replaced_p_idx or replaced_w_idx or has_meta_update)
        if verdict in ("pass", "flag") and has_change:
            errors.append(f"{prefix} ({rev_id}) verdict={verdict} 不得包含替换条目或导语精修")
            continue
        if verdict == "revised" and not has_change:
            errors.append(f"{prefix} ({rev_id}) verdict=revised 至少需包含 1 处替换或导语精修")
            continue

        if verdict == "revised":
            recent_set = {normalize_text(p) for p in (batch_item.get("recent_phrases") or [])}
            locked_p = batch_item.get("locked_phrases") or []
            locked_w = batch_item.get("locked_words") or []
            merged_p_keys = {normalize_text(str(p.get("phrase") or "")) for p in merged.get("phrases") or []}
            merged_w_keys = {str(w.get("word") or "").strip().lower() for w in merged.get("words") or []}
            for lp in locked_p:
                if normalize_text(lp) not in merged_p_keys:
                    errors.append(f"{prefix} ({rev_id}) 锁定短语不可替换或删除: {lp}")
            for lw in locked_w:
                if lw.strip().lower() not in merged_w_keys:
                    errors.append(f"{prefix} ({rev_id}) 锁定单词不可替换或删除: {lw}")

            seen_day_phrases: set[str] = set()
            for p_idx, p in enumerate(merged.get("phrases") or []):
                text = re.sub(r"\s*[.!?。！？…]+\s*$", "", str(p.get("phrase") or "").strip())
                if not text:
                    errors.append(f"{prefix}.phrases[{p_idx}] phrase 为空")
                    continue
                for req_f in ("meaning", "explanation", "source"):
                    if not str(p.get(req_f) or "").strip():
                        errors.append(f"{prefix}.phrases[{p_idx}] 缺少 {req_f}")
                words_in_p = text.split()
                if not (2 <= len(words_in_p) <= 6):
                    errors.append(f"{prefix}.phrases[{p_idx}] 「{text}」词数为 {len(words_in_p)}，必须为 2-6 词")
                examples = p.get("examples") or []
                ex_en = str(examples[0].get("en") or "").strip() if examples and isinstance(examples[0], dict) else ""
                ex_cn = str(examples[0].get("cn") or "").strip() if examples and isinstance(examples[0], dict) else ""
                if not ex_en:
                    errors.append(f"{prefix}.phrases[{p_idx}] 缺少 examples[0].en")
                elif text.lower() == ex_en.lower():
                    errors.append(f"{prefix}.phrases[{p_idx}] phrase 不得与例句完全重复")
                if p_idx in replaced_p_idx:
                    if not ex_cn:
                        errors.append(f"{prefix}.phrases[{p_idx}] 替换短语缺少 examples[0].cn")
                    if ex_en:
                        blanked = re.sub(re.escape(text), "______", ex_en, flags=re.IGNORECASE)
                        if blanked == ex_en:
                            errors.append(f"{prefix}.phrases[{p_idx}] 「{text}」未原样出现在例句中，无法出填空题")
                        elif len(re.sub(r"[\s_]", "", blanked)) < 8:
                            errors.append(f"{prefix}.phrases[{p_idx}] 「{text}」例句挖空后语境少于 8 字符")
                    if normalize_text(text) in recent_set:
                        errors.append(f"{prefix}.phrases[{p_idx}] 「{text}」与近 90 天历史短语重复")
                norm_p = normalize_text(text)
                if norm_p in seen_day_phrases:
                    errors.append(f"{prefix}.phrases[{p_idx}] 篇内短语重复: {text}")
                seen_day_phrases.add(norm_p)

            seen_day_words: set[str] = set()
            for w_idx, w in enumerate(merged.get("words") or []):
                w_text = str(w.get("word") or "").strip()
                for req_f in ("word", "phonetic", "meaning", "example"):
                    if not str(w.get(req_f) or "").strip():
                        errors.append(f"{prefix}.words[{w_idx}] 缺少 {req_f}")
                if w_idx in replaced_w_idx:
                    for req_f in ("part_of_speech", "example_cn", "usage_note"):
                        if not str(w.get(req_f) or "").strip():
                            errors.append(f"{prefix}.words[{w_idx}] 替换单词「{w_text}」缺少 {req_f}")
                    cms = w.get("context_meanings") or []
                    if not isinstance(cms, list) or not cms:
                        errors.append(f"{prefix}.words[{w_idx}] 替换单词「{w_text}」至少需 1 条 context_meanings")
                    else:
                        for cm in cms:
                            cm_m = str(cm.get("meaning") or "").strip() if isinstance(cm, dict) else ""
                            if _ZHI_PREFIX_RE.match(cm_m):
                                errors.append(f"{prefix}.words[{w_idx}] 「{w_text}」context_meanings 释义不能以「指/指的是」开头")
                norm_w = w_text.lower()
                if norm_w in seen_day_words:
                    errors.append(f"{prefix}.words[{w_idx}] 篇内单词重复: {w_text}")
                seen_day_words.add(norm_w)

    return errors


def cmd_fetch(args: argparse.Namespace) -> int:
    try:
        base, api_key = load_config()
        with nonblocking_lock(args.lock_file):
            params = {"limit": str(args.limit)}
            if args.revision_id:
                params["revision_id"] = args.revision_id
            query = urllib.parse.urlencode(params)
            data = api_request(base, api_key, "GET", f"/admin/content/revisions/audit-queue?{query}")
    except RuntimeError as exc:
        if str(exc) == "LOCKED":
            print("另一轮审计任务正在运行，跳过本次")
            return 0
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")

    items = data.get("items") or []
    if not items:
        print(f"EMPTY: 暂无待审计草稿 (run_id={data.get('run_id')})")
        return 0

    print(
        f"FETCHED {len(items)} revision(s) (total_unaudited={data.get('total_unaudited')}, "
        f"run_id={data.get('run_id')}) -> {out_path}"
    )
    for item in items:
        print(
            f"  - {item.get('revision_id')} | {item.get('date')} | "
            f"{item.get('difficulty')} ({item.get('cefr_level')}) | "
            f"{(item.get('content') or {}).get('theme_zh', '')}"
        )
    return 0


def cmd_validate(args: argparse.Namespace) -> int:
    batch = json.loads(Path(args.batch).read_text(encoding="utf-8"))
    result = json.loads(Path(args.result).read_text(encoding="utf-8"))
    errors = validate_result_payload(batch, result)
    if errors:
        print("VALIDATION FAILED:", file=sys.stderr)
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1
    print(f"VALIDATION OK: {len(result.get('results') or [])} revision(s)")
    return 0


def cmd_submit(args: argparse.Namespace) -> int:
    batch = json.loads(Path(args.batch).read_text(encoding="utf-8"))
    result = json.loads(Path(args.result).read_text(encoding="utf-8"))
    errors = validate_result_payload(batch, result)
    if errors:
        print("VALIDATION FAILED:", file=sys.stderr)
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1

    try:
        base, api_key = load_config()
        with nonblocking_lock(args.lock_file):
            auditor_model = str(result.get("auditor_model") or "").strip()
            run_id = result.get("run_id") or batch.get("run_id")
            for entry in result.get("results") or []:
                rev_id = entry["revision_id"]
                body = {
                    "auditor_model": auditor_model,
                    "expected_payload_hash": entry["expected_payload_hash"],
                    "verdict": entry["verdict"],
                    "overall_score": entry["overall_score"],
                    "post_revision_score": entry.get("post_revision_score"),
                    "dimension_scores": entry["dimension_scores"],
                    "summary": entry["summary"],
                    "cross_tier_note": entry.get("cross_tier_note") or "",
                    "phrase_reviews": entry.get("phrase_reviews") or [],
                    "word_reviews": entry.get("word_reviews") or [],
                    "meta_updates": entry.get("meta_updates"),
                    "run_id": run_id,
                }
                resp = api_request(
                    base,
                    api_key,
                    "POST",
                    f"/admin/content/revisions/{urllib.parse.quote(rev_id)}/audit",
                    payload=body,
                )
                audit = resp.get("audit") or {}
                replaced = (audit.get("replaced_phrase_count") or 0) + (audit.get("replaced_word_count") or 0)
                print(
                    f"SUBMITTED {rev_id} | {resp.get('date')} [{resp.get('difficulty')}] | "
                    f"verdict={audit.get('verdict')} | score={audit.get('overall_score')}"
                    + (f"->{audit.get('post_revision_score')}" if audit.get("post_revision_score") is not None else "")
                    + f" | replaced={replaced}"
                )
    except RuntimeError as exc:
        if str(exc) == "LOCKED":
            print("另一轮审计任务正在运行，跳过提交")
            return 0
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    if not args.keep_files:
        for p_str in (args.batch, args.result):
            try:
                Path(p_str).unlink(missing_ok=True)
            except OSError:
                pass
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="EasySpeak 跨模型内容审计 CLI")
    sub = parser.add_subparsers(dest="command", required=True)

    p_fetch = sub.add_parser("fetch", help="拉取待审计草稿批次")
    p_fetch.add_argument("--limit", type=int, default=3)
    p_fetch.add_argument("--revision-id", default=None)
    p_fetch.add_argument("--out", default="/tmp/easyspeak-audit-batch.json")
    p_fetch.add_argument("--lock-file", default=DEFAULT_LOCK_PATH)
    p_fetch.set_defaults(func=cmd_fetch)

    p_val = sub.add_parser("validate", help="本地预校验审计结果 JSON")
    p_val.add_argument("--batch", default="/tmp/easyspeak-audit-batch.json")
    p_val.add_argument("--result", default="/tmp/easyspeak-audit-result.json")
    p_val.set_defaults(func=cmd_validate)

    p_sub = sub.add_parser("submit", help="校验并提交审计结果")
    p_sub.add_argument("--batch", default="/tmp/easyspeak-audit-batch.json")
    p_sub.add_argument("--result", default="/tmp/easyspeak-audit-result.json")
    p_sub.add_argument("--lock-file", default=DEFAULT_LOCK_PATH)
    p_sub.add_argument("--keep-files", action="store_true")
    p_sub.set_defaults(func=cmd_submit)

    return parser


def main(argv: Optional[list[str]] = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
