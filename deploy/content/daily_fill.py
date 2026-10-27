#!/usr/bin/env python3
"""每日内容补货（crontab 每天 09:00 运行）。

规则：保证从今天起连续 31 天（含今天）都有内容。
- Day 1-30（2026-10-27 起）来自 library.py 内容库；
- Day 31 起由 GLM 生成（需在 ~/apps/easyspeak/backend/.env 配置：
      GLM_API_KEY=xxx
      GLM_API_BASE=https://open.bigmodel.cn/api/paas/v4   # 或自建网关
      GLM_MODEL=glm-4.7                                   # 模型名按网关实际填写
  未配置时跳过生成并记录警告，不影响已有内容）。

用法（服务器）：
    cd ~/apps/easyspeak/content && python3 daily_fill.py
crontab：
    0 9 * * * cd $HOME/apps/easyspeak/content && python3 daily_fill.py >> cron.log 2>&1
"""
import json
import os
import sys
import urllib.request
from datetime import date, timedelta

from library import CONTENT, EPOCH, ROTATION

API = os.environ.get("EASYSPEAK_API", "http://127.0.0.1:8000/api/v1")
RUNWAY = 30  # 今天之后保有的天数


def read_env(path):
    """极简 .env 读取（KEY=VALUE，忽略注释）。"""
    out = {}
    try:
        with open(path) as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    k, v = line.split("=", 1)
                    out[k.strip()] = v.strip()
    except FileNotFoundError:
        pass
    return out


ENV = {**read_env(os.path.expanduser("~/apps/easyspeak/backend/.env")), **os.environ}
KEY = ENV.get("ADMIN_API_KEY", "")
GLM_KEY = ENV.get("GLM_API_KEY", "")
GLM_BASE = (ENV.get("GLM_API_BASE") or "https://open.bigmodel.cn/api/paas/v4").rstrip("/")
GLM_MODEL = ENV.get("GLM_MODEL", "glm-4.7")


def api_get(path):
    req = urllib.request.Request(API + path, headers={"X-API-Key": KEY})
    with urllib.request.urlopen(req, timeout=15) as r:
        return json.loads(r.read())


def api_import(day):
    req = urllib.request.Request(
        API + "/admin/content/import",
        data=json.dumps(day).encode(),
        headers={"Content-Type": "application/json", "X-API-Key": KEY},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=60) as r:
        json.loads(r.read())


def validate(day):
    assert len(day["phrases"]) == 10, "phrases != 10"
    assert len(day["words"]) == 20, "words != 20"
    for p in day["phrases"]:
        for f in ("phrase", "meaning", "explanation", "source"):
            assert p.get(f), f"phrase missing {f}"
        assert p["examples"] and p["examples"][0].get("en")
    for w in day["words"]:
        for f in ("word", "phonetic", "meaning", "example"):
            assert w.get(f), f"word missing {f}"


PROMPT = """你是英语学习内容编辑。为中文母语的进阶学习者生成一天的学习内容。

大主题：{big}
小主题：{sub_zh}（{sub_en}）
日期：{date_str}
{variation}

要求：
1. phrases：恰好 10 条，全部是地道、常用、有深度的口语表达（禁止 I'm ok 这类过简表达）。
   其中 3-4 条来自知名影视剧的真实台词或标志性表达，source 字段写 "《剧名》·角色名"；
   其余 source 写 "场景编写"。每条含：phrase(英文), meaning(中文), explanation(用法/语境深度解析,
   中文, 不超过60字), examples(1条英中对照), source。
2. words：恰好 20 个与小主题相关、B2-C1 难度的单词，含：word, phonetic(国际音标),
   part_of_speech, meaning(中文), example(英文例句), usage_note(中文用法注记),
   context_meanings(1条: context+meaning)。
3. introduction(中文一句) 和 practice_tips(中文一句)。
4. 影视台词必须真实存在，不确定的一律用 "场景编写"，严禁编造出处。
5. 只输出 JSON 对象：{{"date":"{date_str}","theme_zh":"{sub_zh}","theme_en":"{sub_en}",
   "category":"{cat}","category_zh":"{cat_zh}","introduction":"...","practice_tips":"...",
   "phrases":[...],"words":[...]}}"""


def generate_with_glm(d, idx):
    day_n = (idx - 1) % 30
    loop = (idx - 1) // 30
    n, big, sub_zh, sub_en, cat, cat_zh = ROTATION[day_n]
    variation = (
        f"这是该小主题的第 {loop + 1} 次循环，请全部换用新的表达和词条，避免与往期重复。"
        if loop else ""
    )
    prompt = PROMPT.format(big=big, sub_zh=sub_zh, sub_en=sub_en, date_str=d.isoformat(),
                           cat=cat, cat_zh=cat_zh, variation=variation)
    req = urllib.request.Request(
        f"{GLM_BASE}/chat/completions",
        data=json.dumps({
            "model": GLM_MODEL,
            "messages": [{"role": "user", "content": prompt}],
            "temperature": 0.8,
        }).encode(),
        headers={"Content-Type": "application/json",
                 "Authorization": f"Bearer {GLM_KEY}"},
    )
    with urllib.request.urlopen(req, timeout=180) as r:
        resp = json.loads(r.read())
    text = resp["choices"][0]["message"]["content"].strip()
    if text.startswith("```"):
        text = text.strip("`").lstrip("json\n")  # 剥掉 markdown 围栏
    day = json.loads(text)
    day["date"] = d.isoformat()
    day["theme_zh"], day["theme_en"] = sub_zh, sub_en
    day["category"], day["category_zh"] = cat, cat_zh
    validate(day)
    return day


def main():
    if not KEY:
        print("FATAL: ADMIN_API_KEY 未配置", file=sys.stderr)
        sys.exit(1)
    existing = {c["date"] for c in api_get("/admin/content/all")}
    target_last = date.today() + timedelta(days=RUNWAY)
    filled, skipped = 0, 0
    d = date.today()
    while d <= target_last:
        ds = d.isoformat()
        if ds in existing:
            d += timedelta(days=1)
            continue
        idx = (d - EPOCH).days + 1
        if 1 <= idx <= len(CONTENT):
            day = CONTENT[idx - 1]
        elif GLM_KEY:
            try:
                day = generate_with_glm(d, idx)
                print(f"[glm] day {idx} ({ds}) generated")
            except Exception as e:  # noqa: BLE001
                print(f"[glm] day {idx} ({ds}) FAILED: {e}", file=sys.stderr)
                break
        else:
            print(f"[warn] day {idx} ({ds}) 需要生成但未配置 GLM_API_KEY，跳过")
            break
        validate(day)
        api_import(day)
        print(f"[ok] {ds} <- {'library' if 1 <= idx <= len(CONTENT) else 'glm'} "
              f"({day['theme_zh']})")
        filled += 1
        d += timedelta(days=1)
    print(f"done: filled {filled}, runway ok" if filled or existing else "done")


if __name__ == "__main__":
    main()
