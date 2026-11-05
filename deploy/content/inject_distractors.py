#!/usr/bin/env python3
"""把 LLM 生成的高质量干扰项注入 distractor_cache（服务器端运行）。

用法：
    python3 inject_distractors.py /tmp/distractors.json

JSON 数组，每条：
  {"date": "2026-11-27", "item_type": "phrase"|"word",
   "item": "We were on a break!",          # 短语原文或单词
   "question_type": "phrase_meaning_choice",
   "distractors": ["我们和好了", "我们在休假", "我们吵架了"]}   # 恰好 3 个，语言与题型匹配

写入的 cache key 与 backend/app/utils/distractors.py 的
quiz_hard:v2:{question_type}:{item_id} 完全一致，出题时优先命中。
后端读取时会再做清洗（语言/形态/去重/剔答案），注入侧允许宽松。
v2 = 干扰项形态过滤版：单词题的干扰项必须是单个单词，短语题必须是多词短语。
"""
import json
import subprocess
import sys

LANG_ZH_TYPES = {
    "phrase_meaning_choice", "phrase_listening_choice",
    "word_meaning_choice", "word_context_choice",
}
LANG_EN_TYPES = {
    "meaning_to_phrase_choice", "phrase_fill_input",
    "meaning_to_word_choice", "word_phonetic_choice",
}


def psql(sql: str) -> str:
    r = subprocess.run(
        ["docker", "exec", "easyspeak-db-1", "psql", "-U", "easyspeak",
         "-d", "easyspeak", "-t", "-A", "-c", sql],
        capture_output=True, text=True,
    )
    if r.returncode != 0:
        raise RuntimeError(r.stderr.strip())
    return r.stdout.strip()


def esc(value: str) -> str:
    """dollar-quoting，值里含 $$ 直接拒绝。"""
    if "$$" in value:
        raise ValueError("value contains $$")
    return f"$${value}$$"


def find_item_id(entry) -> int:
    date, item = entry["date"], entry["item"]
    if entry["item_type"] == "phrase":
        sql = ("SELECT p.id FROM phrases p JOIN daily_content d ON d.id=p.content_id "
               f"WHERE d.date='{date}' AND p.phrase={esc(item)} LIMIT 1")
    else:
        sql = ("SELECT w.id FROM words w JOIN daily_content d ON d.id=w.content_id "
               f"WHERE d.date='{date}' AND w.word={esc(item)} LIMIT 1")
    rid = psql(sql)
    if not rid.isdigit():
        raise LookupError(f"item not found: {date} {item}")
    return int(rid)


def main():
    with open(sys.argv[1]) as f:
        entries = json.load(f)
    ok = skip = 0
    for e in entries:
        qt = e["question_type"]
        ds = [str(d).strip() for d in e["distractors"] if str(d).strip()]
        if len(ds) != 3:
            print(f"[skip] {e['item'][:30]} {qt}: 需要 3 个干扰项，得到 {len(ds)}")
            skip += 1
            continue
        if qt not in LANG_ZH_TYPES and qt not in LANG_EN_TYPES:
            print(f"[skip] {qt}: 未知题型")
            skip += 1
            continue
        try:
            item_id = find_item_id(e)
        except (LookupError, RuntimeError, ValueError) as ex:
            print(f"[skip] {e['item'][:30]}: {ex}")
            skip += 1
            continue
        key = f"quiz_hard:v2:{qt}:{item_id}"
        val = json.dumps(ds, ensure_ascii=False)
        psql("INSERT INTO distractor_cache(cache_key, distractors_json, created_at) "
             f"VALUES ({esc(key)}, {esc(val)}, now()) "
             "ON CONFLICT (cache_key) DO UPDATE SET "
             "distractors_json=EXCLUDED.distractors_json, created_at=now()")
        ok += 1
    print(f"done: injected {ok}, skipped {skip}")


if __name__ == "__main__":
    main()
