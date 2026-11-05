"""短信验证码通道：阿里云「号码认证服务 · 短信认证」（移植自 forjing saas）。

SendSmsVerifyCode / CheckSmsVerifyCode（dypnsapi，零 SDK 手写 RPC V1 签名）：
个人实名即可开通，控制台勾选赠送签名+模板，验证码由阿里云生成托管
（##code## 占位符），服务端不接触验证码明文 —— 核验必须走
CheckSmsVerifyCode，本地不存码（配置了真通道时）。

环境变量：ALIYUN_PNS_KEY_ID / ALIYUN_PNS_KEY_SECRET / ALIYUN_PNS_SIGN_NAME。
模板跟着赠送模板走、服务不变就是常量：100001 =
「您的验证码为${code}…以上验证码${min}分钟内有效」，变量 code 填 ##code##，
min=5 与 ValidTime=300 秒一致。阿里云若改赠送模板，同步改这两个常量。

未配置通道时：生产报错；DEBUG（或 OTP_DEV_ALLOW=1）回退本地验证码，
/dev 联调用，dev_code 直接带回响应体，生产绝不返回。
"""
import base64
import hashlib
import hmac
import logging
import random
import time
from typing import Optional
from urllib.parse import quote

import httpx

from app.config import get_settings

logger = logging.getLogger("easyspeak.sms")

PNS_ENDPOINT = "dypnsapi.aliyuncs.com"
PNS_TEMPLATE_CODE = "100001"
PNS_TEMPLATE_PARAM = '{"code":"##code##","min":"5"}'

# 本地回退的验证码策略（与 forjing 一致）
OTP_RESEND_MS = 60_000
OTP_TTL_MS = 300_000
OTP_MAX_ATTEMPTS = 5

_client: Optional[httpx.AsyncClient] = None
# 本地回退存储：phone -> {code, expires_at, sent_at, attempts}（仅未配置真通道时使用）
_local_otp: dict[str, dict] = {}


def _get_client() -> httpx.AsyncClient:
    global _client
    if _client is None or _client.is_closed:
        _client = httpx.AsyncClient(timeout=5)
    return _client


def sms_configured() -> bool:
    s = get_settings()
    return bool(s.ALIYUN_PNS_KEY_ID and s.ALIYUN_PNS_KEY_SECRET and s.ALIYUN_PNS_SIGN_NAME)


def _dev_fallback() -> bool:
    s = get_settings()
    return bool(s.OTP_DEV_ALLOW or s.DEBUG)


def _pct_encode(s: str) -> str:
    """阿里云 RPC 风格 percentEncode（RFC3986：+ → %20，* → %2A，~ 不编码）。"""
    return (
        quote(s, safe="")
        .replace("+", "%20")
        .replace("*", "%2A")
        .replace("%7E", "~")
    )


async def _aliyun_rpc(params: dict[str, str]) -> dict:
    s = get_settings()
    sorted_query = "&".join(
        f"{_pct_encode(k)}={_pct_encode(params[k])}" for k in sorted(params)
    )
    string_to_sign = f"POST&{_pct_encode('/')}&{_pct_encode(sorted_query)}"
    signature = base64.b64encode(
        hmac.new(
            f"{s.ALIYUN_PNS_KEY_SECRET}&".encode(),
            string_to_sign.encode(),
            hashlib.sha1,
        ).digest()
    ).decode()
    resp = await _get_client().post(
        f"https://{PNS_ENDPOINT}/",
        content=f"{sorted_query}&Signature={_pct_encode(signature)}",
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    return resp.json()


def _issue_local_otp(phone: str) -> Optional[str]:
    """本地发码（开发回退）：60s 内重发返回 None，成功返回明文验证码。"""
    now = int(time.time() * 1000)
    prev = _local_otp.get(phone)
    if prev and now - prev["sent_at"] < OTP_RESEND_MS:
        return None
    code = str(100000 + random.randint(0, 899999))
    _local_otp[phone] = {
        "code": code,
        "expires_at": now + OTP_TTL_MS,
        "sent_at": now,
        "attempts": 0,
    }
    return code


def _verify_local_otp(phone: str, code: str) -> bool:
    now = int(time.time() * 1000)
    entry = _local_otp.get(phone)
    if entry is None:
        return False
    if entry["expires_at"] < now or entry["attempts"] >= OTP_MAX_ATTEMPTS:
        _local_otp.pop(phone, None)
        return False
    if entry["code"] != code.strip():
        entry["attempts"] += 1
        return False
    _local_otp.pop(phone, None)  # 一次性使用
    return True


async def send_otp_sms(phone: str) -> dict:
    """发送验证码。返回 {ok, dev_code?} 或 {ok: False, error}。"""
    if not sms_configured():
        if _dev_fallback():
            code = _issue_local_otp(phone)
            if code is None:
                return {"ok": False, "error": "刚刚已经发过一条了，60 秒后再点"}
            return {"ok": True, "dev_code": code}
        return {"ok": False, "error": "短信通道未配置（ALIYUN_PNS_*）"}

    s = get_settings()
    params = {
        "AccessKeyId": s.ALIYUN_PNS_KEY_ID,
        "Action": "SendSmsVerifyCode",
        "Format": "JSON",
        "PhoneNumber": phone,
        "RegionId": "cn-hangzhou",
        "SignatureMethod": "HMAC-SHA1",
        "SignatureNonce": f"{random.randint(0, 1 << 128):032x}",
        "SignatureVersion": "1.0",
        "SignName": s.ALIYUN_PNS_SIGN_NAME,
        "TemplateCode": PNS_TEMPLATE_CODE,
        "TemplateParam": PNS_TEMPLATE_PARAM,
        "Timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "Version": "2017-05-25",
        "CodeLength": "6",
        "CodeType": "1",
        "ValidTime": "300",
        "Interval": "60",
        "DuplicatePolicy": "1",
    }
    if s.OTP_DEV_ALLOW:
        params["ReturnVerifyCode"] = "true"  # 联调用；生产绝不打开 OTP_DEV_ALLOW

    try:
        j = await _aliyun_rpc(params)
    except httpx.HTTPError as exc:
        return {"ok": False, "error": f"短信服务暂时不可用：{exc.__class__.__name__}"}

    if j.get("Code") != "OK":
        msg = str(j.get("Message") or j.get("Code") or "发送失败")
        logger.warning(
            "[短信认证] 发送失败 Code=%s Message=%s RequestId=%s Phone=%s****%s",
            j.get("Code"), msg, j.get("RequestId", "-"), phone[:3], phone[-4:],
        )
        if j.get("Code") in ("FREQUENCY_FAIL", "BUSINESS_LIMIT_CONTROL") or "frequency" in msg.lower() or "限制" in msg:
            return {"ok": False, "error": "发送太频繁了：验证码短信每个手机号 1 分钟 1 条、1 小时 5 条、1 天 10 条，稍等再试"}
        return {"ok": False, "error": f"短信发送失败：{msg}"}

    model = j.get("Model") or {}
    if s.OTP_DEV_ALLOW and isinstance(model, dict) and model.get("VerifyCode"):
        return {"ok": True, "dev_code": str(model["VerifyCode"])}
    return {"ok": True}


async def verify_otp_sms(phone: str, code: str) -> bool:
    """核验验证码：配置了通道走阿里云（VerifyResult=PASS），否则本地回退。"""
    if not sms_configured():
        return _verify_local_otp(phone, code) if _dev_fallback() else False

    params = {
        "AccessKeyId": get_settings().ALIYUN_PNS_KEY_ID,
        "Action": "CheckSmsVerifyCode",
        "Format": "JSON",
        "PhoneNumber": phone,
        "RegionId": "cn-hangzhou",
        "SignatureMethod": "HMAC-SHA1",
        "SignatureNonce": f"{random.randint(0, 1 << 128):032x}",
        "SignatureVersion": "1.0",
        "Timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "Version": "2017-05-25",
        "VerifyCode": code.strip(),
    }
    try:
        j = await _aliyun_rpc(params)
    except httpx.HTTPError:
        return False
    if j.get("Code") != "OK":
        return False
    model = j.get("Model") or {}
    return isinstance(model, dict) and model.get("VerifyResult") == "PASS"
