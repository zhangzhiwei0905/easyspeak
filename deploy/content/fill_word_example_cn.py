#!/usr/bin/env python3
"""一次性回填 words.example_cn（例句中文翻译），服务器端运行。

用法：
    python3 fill_word_example_cn.py            # 全量（example_cn 为空的词）
    python3 fill_word_example_cn.py --dry-run  # 只看会处理多少条

用 GLM 批量翻译（每批 20 个例句），UPDATE 经 docker exec psql 写回。
键值用 word id 定位，避免同名单词错配。
"""
import json
import os
import subprocess
import sys
import urllib.request

BATCH = 20
PROMPT = """把下面每个英语例句翻译成自然的中文。输入是 JSON 数组，每项形如 {{"id": 单词id, "example": "例句"}}。
只输出 JSON 对象：{{"单词id": "中文翻译"}}，不要任何其他文字。"""


def read_env(path):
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
GLM_KEY = ENV.get("GLM_API_KEY", "")
GLM_BASE = (ENV.get("GLM_API_BASE") or "https://open.bigmodel.cn/api/paas/v4").rstrip("/")
GLM_MODEL = ENV.get("GLM_MODEL", "glm-4.7")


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
    if "$$" in value:
        raise ValueError("value contains $$")
    return f"$${value}$$"


def fetch_missing() -> list[tuple[int, str, str]]:
    rows = psql(
        "SELECT id, word, coalesce(example,'') FROM words "
        "WHERE example IS NOT NULL AND example <> '' "
        "AND (example_cn IS NULL OR example_cn = '') ORDER BY id;"
    )
    out = []
    for line in rows.splitlines():
        parts = line.split("|")
        if len(parts) == 3:
            out.append((int(parts[0]), parts[1], parts[2]))
    return out


def translate(batch: list[tuple[int, str, str]]) -> dict[str, str]:
    payload = [{"id": wid, "example": ex} for wid, _, ex in batch]
    req = urllib.request.Request(
        f"{GLM_BASE}/chat/completions",
        data=json.dumps({
            "model": GLM_MODEL,
            "messages": [{"role": "user", "content": PROMPT + "\n" + json.dumps(payload, ensure_ascii=False)}],
            "temperature": 0.2,
        }).encode(),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {GLM_KEY}"},
    )
    with urllib.request.urlopen(req, timeout=120) as r:
        resp = json.loads(r.read())
    text = resp["choices"][0]["message"]["content"].strip()
    if text.startswith("```"):
        text = text.strip("`").lstrip("json\n")
    data = json.loads(text)
    return {str(k): str(v).strip() for k, v in data.items() if str(v).strip()}


def main():
    dry = "--dry-run" in sys.argv
    if not GLM_KEY:
        print("FATAL: GLM_API_KEY 未配置", file=sys.stderr)
        sys.exit(1)

    missing = fetch_missing()
    print(f"待翻译: {len(missing)} 条")
    if dry or not missing:
        return

    done = failed = 0
    for start in range(0, len(missing), BATCH):
        batch = missing[start:start + BATCH]
        try:
            result = translate(batch)
        except Exception as e:  # noqa: BLE001
            print(f"[batch {start//BATCH}] FAILED: {e}", file=sys.stderr)
            failed += len(batch)
            continue
        stmts = []
        for wid, word, _ in batch:
            cn = result.get(str(wid))
            if cn:
                stmts.append(f"UPDATE words SET example_cn={esc(cn)} WHERE id={wid};")
        if stmts:
            psql("\n".join(stmts))
            done += len(stmts)
        print(f"[ok] {start + len(batch)}/{len(missing)}")
    print(f"done: filled {done}, failed {failed}")


if __name__ == "__main__":
    main()
