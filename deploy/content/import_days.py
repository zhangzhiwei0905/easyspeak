#!/usr/bin/env python3
"""把按结构生成的 day JSON 导入后端（服务器端运行）。

用法：
    python3 import_days.py /tmp/easyspeak-days.json

JSON 格式：单个 day 对象或数组。结构校验（10 短语 + 20 单词、必填字段）
通过后才导入，按日期 upsert 幂等。ADMIN_API_KEY 从 backend/.env 读取。
"""
import json
import os
import sys
import urllib.request

API = os.environ.get("EASYSPEAK_API", "http://127.0.0.1:8000/api/v1")


def read_key():
    with open(os.path.expanduser("~/apps/easyspeak/backend/.env")) as f:
        for line in f:
            if line.startswith("ADMIN_API_KEY="):
                return line.split("=", 1)[1].strip()
    raise SystemExit("ADMIN_API_KEY not found")


def validate(day):
    d = day["date"]
    assert len(day["phrases"]) == 10, f"{d}: phrases != 10"
    assert len(day["words"]) == 20, f"{d}: words != 20"
    assert day.get("theme_zh") and day.get("introduction") and day.get("practice_tips"), f"{d}: meta missing"
    for p in day["phrases"]:
        for f in ("phrase", "meaning", "explanation", "source"):
            assert p.get(f), f"{d}: phrase missing {f}"
        assert p["examples"] and p["examples"][0].get("en") and p["examples"][0].get("cn"), \
            f"{d}: example missing for {p['phrase']}"
    for w in day["words"]:
        for f in ("word", "phonetic", "meaning", "example"):
            assert w.get(f), f"{d}: word missing {f}"


def main():
    path = sys.argv[1]
    with open(path) as f:
        data = json.load(f)
    days = data if isinstance(data, list) else [data]
    key = read_key()
    for day in days:
        validate(day)
        req = urllib.request.Request(
            API + "/admin/content/import",
            data=json.dumps(day).encode(),
            headers={"Content-Type": "application/json", "X-API-Key": key},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=60) as r:
            json.loads(r.read())
        print(f"[ok] {day['date']} {day['theme_zh']} "
              f"({len(day['phrases'])}短语+{len(day['words'])}单词)")
    print(f"done: {len(days)} day(s)")


if __name__ == "__main__":
    main()
