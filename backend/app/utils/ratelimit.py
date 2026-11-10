"""进程内滑动窗口频控（移植自 forjing saas 的 rateLimited）。

单进程 uvicorn 部署够用（与 TTS LRU 缓存同一前提）；
key 形如 "sms-send:ip:1.2.3.4"、"sms-target:13900000000"。
"""
import time

_buckets: dict[str, tuple[int, float]] = {}  # key -> (count, reset_at_monotonic)


def rate_limited(key: str, limit: int, window_ms: int, cost: int = 1) -> bool:
    """超过 limit 次/窗口返回 True（本次已计入）。"""
    now = time.monotonic()
    entry = _buckets.get(key)
    if entry is None or entry[1] < now:
        _buckets[key] = (cost, now + window_ms / 1000)
        return cost > limit
    count = entry[0] + max(1, cost)
    _buckets[key] = (count, entry[1])
    if len(_buckets) > 10_000:
        for k, v in list(_buckets.items()):
            if v[1] < now:
                _buckets.pop(k, None)
    return count > limit
