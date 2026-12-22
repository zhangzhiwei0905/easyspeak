"""阿里云 OSS 存储：零依赖手写 V1 签名（移植自 forjing src/lib/storage.ts）。

四项 OSS_* env 齐全才启用（oss_configured），否则调用方回退本地目录。
桶为私有读写，读取走签名 URL（默认 1 小时有效），由后端 302 给客户端。
所有对象统一放在 easyspeak/ 前缀下（daily/ 每日封面、categories/ 大类默认图），
与 forjing 的 media/ 前缀互不影响。
"""

import base64
import hashlib
import hmac
import logging
import threading
import time
from email.utils import parsedate_to_datetime
from typing import Optional
from urllib.parse import quote

import httpx

from app.config import get_settings

logger = logging.getLogger("easyspeak.oss")

PREFIX = "easyspeak"
_REQUEST_TIMEOUT = 30.0

# 进程级共享客户端：封面页一次冷探测最多 30 个 HEAD，逐个新建客户端
# 意味着每次都付 DNS+TCP+TLS 握手，是 /admin/covers 秒级延迟的主因。
# httpx.Client 线程安全，连接池跨调用复用 keep-alive 连接。
_client: Optional[httpx.Client] = None
_client_lock = threading.Lock()


def _get_client() -> httpx.Client:
    global _client
    with _client_lock:
        if _client is None:
            _client = httpx.Client(timeout=_REQUEST_TIMEOUT, follow_redirects=False)
        return _client


def _reset_client() -> None:
    """关闭并丢弃共享客户端（测试注入 MockTransport 前后重置用）。"""
    global _client
    with _client_lock:
        client, _client = _client, None
    if client is not None:
        client.close()


class OssError(Exception):
    """OSS 上传/删除失败（信息可直接展示给管理页）。"""


def oss_configured() -> bool:
    s = get_settings()
    return bool(s.OSS_BUCKET and s.OSS_ENDPOINT and s.OSS_ACCESS_KEY_ID and s.OSS_ACCESS_KEY_SECRET)


def daily_key(filename: str) -> str:
    """每日封面对象键；image_path 列里存的是裸文件名。"""
    return f"{PREFIX}/daily/{filename}"


def category_key(filename: str) -> str:
    """大类默认图对象键；filename 形如 life.png（确定性文件名，重新生成即覆盖）。"""
    return f"{PREFIX}/categories/{filename}"


def feedback_key(filename: str) -> str:
    """用户/管理员反馈附图对象键。"""
    return f"{PREFIX}/feedback/{filename}"


def tts_key(filename: str) -> str:
    """TTS 持久化缓存音频对象键（easyspeak/tts/<tier>/<model>/<voice>/<hash>.mp3）。"""
    return f"{PREFIX}/tts/{filename}"


def _signature(verb: str, content_type: str, expires: int, key: str) -> str:
    s = get_settings()
    payload = f"{verb}\n\n{content_type}\n{expires}\n/{s.OSS_BUCKET}/{key}"
    digest = hmac.new(
        s.OSS_ACCESS_KEY_SECRET.encode("utf-8"), payload.encode("utf-8"), hashlib.sha1,
    ).digest()
    return base64.b64encode(digest).decode("utf-8")


def _host() -> str:
    s = get_settings()
    return f"https://{s.OSS_BUCKET}.{s.OSS_ENDPOINT}"


def _authed_url(verb: str, key: str, content_type: str, expires: int) -> str:
    s = get_settings()
    signature = quote(_signature(verb, content_type, expires, key), safe="")
    return (
        f"{_host()}/{key}"
        f"?OSSAccessKeyId={quote(s.OSS_ACCESS_KEY_ID, safe='')}"
        f"&Expires={expires}&Signature={signature}"
    )


def oss_get_url(key: str, expires_sec: int = 3600) -> str:
    """签名 GET URL（浏览器 <img> 直接加载，无需 CORS）。"""
    return _authed_url("GET", key, "", int(time.time()) + expires_sec)


def oss_get(key: str) -> Optional[bytes]:
    """服务端直读对象字节（GET 签名 URL）；不存在/过小/网络异常返回 None。"""
    url = _authed_url("GET", key, "", int(time.time()) + 60)
    try:
        resp = _get_client().get(url)
    except httpx.HTTPError:
        return None
    if resp.status_code != 200 or len(resp.content) <= 500:
        return None
    return bytes(resp.content)


def oss_put(key: str, data: bytes, content_type: str) -> None:
    """服务端直传（PUT 签名 URL）。失败抛 OssError。"""
    url = _authed_url("PUT", key, content_type, int(time.time()) + 300)
    try:
        resp = _get_client().put(url, content=data, headers={"Content-Type": content_type})
    except httpx.HTTPError as exc:
        raise OssError(f"OSS 上传连接失败：{exc}") from exc
    if resp.status_code != 200:
        raise OssError(f"OSS 上传失败（HTTP {resp.status_code}）：{resp.text[:200]}")


def oss_exists(key: str) -> bool:
    """HEAD 确认对象是否存在；网络/权限异常按不存在处理（调用方回退 404）。"""
    return oss_stat(key) is not None


def oss_stat(key: str) -> Optional[tuple[int, int]]:
    """HEAD 对象，返回 (size, mtime_epoch)；不存在或异常返回 None。

    mtime 取 Last-Modified（对象覆盖即变化），供大类图 URL 的缓存穿透版本号使用。
    """
    url = _authed_url("HEAD", key, "", int(time.time()) + 60)
    try:
        resp = _get_client().head(url)
    except httpx.HTTPError:
        return None
    if resp.status_code != 200:
        return None
    try:
        size = int(resp.headers.get("Content-Length", "0"))
    except ValueError:
        size = 0
    mtime = 0
    last_modified = resp.headers.get("Last-Modified")
    if last_modified:
        try:
            mtime = int(parsedate_to_datetime(last_modified).timestamp())
        except (TypeError, ValueError):
            mtime = 0
    return size, mtime


def oss_delete(key: str) -> None:
    """尽力删除；失败只记日志（对象留存不影响正确性，可手动清理）。"""
    url = _authed_url("DELETE", key, "", int(time.time()) + 60)
    try:
        _get_client().delete(url)
    except httpx.HTTPError:
        logger.warning("oss delete failed for %s", key)
