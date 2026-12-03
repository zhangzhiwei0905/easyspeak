"""邮箱验证码服务 — 基于标准库 smtplib（适配 163 / 126 / QQ / Gmail SMTP）与持久化一次性 OTP。"""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import logging
import secrets
import smtplib
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from email.utils import formataddr, formatdate, make_msgid

from sqlalchemy.orm import Session

from app.config import get_settings
from app.models.email_otp import EmailOtp
from app.utils.activity import _as_utc_datetime

logger = logging.getLogger("easyspeak.email")

OTP_RESEND_SEC = 60
OTP_TTL_SEC = 300
OTP_MAX_ATTEMPTS = 5


def resolve_smtp_host() -> str:
    s = get_settings()
    explicit = (s.SMTP_HOST or "").strip()
    if explicit:
        return explicit
    user = (s.SMTP_USER or "").strip().lower()
    if user.endswith("@163.com"):
        return "smtp.163.com"
    if user.endswith("@126.com"):
        return "smtp.126.com"
    if user.endswith("@qq.com"):
        return "smtp.qq.com"
    if user.endswith("@gmail.com"):
        return "smtp.gmail.com"
    return ""


def email_configured() -> bool:
    s = get_settings()
    return bool(resolve_smtp_host() and (s.SMTP_USER or "").strip() and (s.SMTP_PASSWORD or "").strip())


def _dev_fallback() -> bool:
    s = get_settings()
    return bool(s.OTP_DEV_ALLOW or s.DEBUG)


def _hash_code(code: str, salt: str) -> str:
    return hashlib.sha256(f"{salt}:{code}".encode("utf-8")).hexdigest()


def build_otp_message(
    to_email: str,
    code: str,
    purpose: str,
    from_user: str,
    from_name: str = "EasySpeak",
) -> EmailMessage:
    """构造符合 RFC 5322 规范的验证码邮件（含 Date / Message-ID，提升跨服务商送达率）。"""
    action_label = "绑定邮箱" if purpose == "bind" else "登录 / 注册"
    domain = from_user.split("@", 1)[1].strip() if "@" in from_user else "easyspeak.local"

    msg = EmailMessage()
    msg["Subject"] = f"EasySpeak 邮箱验证码：{code}"
    msg["From"] = formataddr((from_name or "EasySpeak", from_user))
    msg["To"] = to_email
    msg["Reply-To"] = from_user
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid(domain=domain)
    msg["Auto-Submitted"] = "auto-generated"
    msg.set_content(
        f"你正在 {action_label} EasySpeak，本次验证码为：{code}\n"
        "验证码 5 分钟内有效，请勿泄露给他人。如非本人操作请忽略本邮件。"
    )
    msg.add_alternative(
        f"""
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; border: 1px solid #e0e0df; border-radius: 10px; color: #201f20; background: #ffffff;">
          <div style="font-size: 16px; font-weight: 600; margin-bottom: 8px;">EasySpeak 邮箱验证</div>
          <p style="font-size: 13px; color: #494949; margin: 0 0 18px;">你正在进行「{action_label}」操作，请在 5 分钟内输入下方 6 位验证码：</p>
          <div style="font-family: ui-monospace, monospace; font-size: 28px; font-weight: 700; letter-spacing: 6px; padding: 14px 18px; border-radius: 8px; background: #f7f6f6; border: 1px solid #e0e0df; text-align: center; color: #141314;">{code}</div>
          <p style="font-size: 12px; color: #606060; margin: 18px 0 0;">如非本人操作，请直接忽略此邮件，无需回复。</p>
        </div>
        """,
        subtype="html",
    )
    return msg


def _send_smtp_email(to_email: str, code: str, purpose: str) -> None:
    s = get_settings()
    host = resolve_smtp_host()
    port = int(s.SMTP_PORT or 465)
    user = (s.SMTP_USER or "").strip()
    password = (s.SMTP_PASSWORD or "").strip()
    from_name = (s.SMTP_FROM_NAME or "EasySpeak").strip()
    use_ssl = bool(s.SMTP_USE_SSL)

    msg = build_otp_message(
        to_email=to_email,
        code=code,
        purpose=purpose,
        from_user=user,
        from_name=from_name,
    )

    if use_ssl:
        with smtplib.SMTP_SSL(host, port, timeout=12) as server:
            server.login(user, password)
            refused = server.send_message(msg)
    else:
        with smtplib.SMTP(host, port, timeout=12) as server:
            server.ehlo()
            server.starttls()
            server.login(user, password)
            refused = server.send_message(msg)

    if refused:
        raise RuntimeError(f"SMTP 拒收: {refused}")
    logger.info("[email] 验证码邮件已投递至 %s (via %s)", to_email, host)


async def send_otp_email(db: Session, email: str, purpose: str = "login") -> dict:
    """发送邮箱验证码；返回 {ok, dev_code?} 或 {ok: False, error}。"""
    norm_email = (email or "").strip().lower()
    if not email_configured() and not _dev_fallback():
        return {"ok": False, "error": "邮箱通道尚未配置（请先设置 SMTP_* 环境变量）"}

    now = datetime.now(timezone.utc)
    existing = (
        db.query(EmailOtp)
        .filter(EmailOtp.email == norm_email, EmailOtp.purpose == purpose)
        .first()
    )
    if existing is not None:
        sent_at = _as_utc_datetime(existing.sent_at)
        if (now - sent_at).total_seconds() < OTP_RESEND_SEC:
            return {"ok": False, "error": "刚刚已经发送过验证码了，请 60 秒后再试"}

    code = f"{100000 + secrets.randbelow(900000)}"
    salt = secrets.token_hex(8)
    code_hash = _hash_code(code, salt)
    expires_at = now + timedelta(seconds=OTP_TTL_SEC)

    if existing is None:
        existing = EmailOtp(
            email=norm_email,
            purpose=purpose,
            code_hash=code_hash,
            salt=salt,
            expires_at=expires_at,
            sent_at=now,
            attempts=0,
        )
        db.add(existing)
    else:
        existing.code_hash = code_hash
        existing.salt = salt
        existing.expires_at = expires_at
        existing.sent_at = now
        existing.attempts = 0
    db.commit()

    if email_configured():
        try:
            await asyncio.to_thread(_send_smtp_email, norm_email, code, purpose)
        except Exception as exc:  # noqa: BLE001
            logger.warning("[email] SMTP 发送失败: %s: %s", exc.__class__.__name__, exc)
            db.query(EmailOtp).filter(
                EmailOtp.email == norm_email, EmailOtp.purpose == purpose,
            ).delete(synchronize_session=False)
            db.commit()
            return {"ok": False, "error": f"邮件发送失败，请检查 SMTP 配置：{exc.__class__.__name__}"}
        if get_settings().OTP_DEV_ALLOW:
            return {"ok": True, "dev_code": code}
        return {"ok": True}

    return {"ok": True, "dev_code": code}


def verify_otp_email(db: Session, email: str, code: str, purpose: str = "login") -> bool:
    """核验邮箱验证码（一次性使用，连续错误 5 次自动作废）。"""
    norm_email = (email or "").strip().lower()
    clean_code = (code or "").strip()
    if not norm_email or not clean_code:
        return False

    now = datetime.now(timezone.utc)
    row = (
        db.query(EmailOtp)
        .filter(EmailOtp.email == norm_email, EmailOtp.purpose == purpose)
        .first()
    )
    if row is None:
        return False

    expires_at = _as_utc_datetime(row.expires_at)
    if now > expires_at or int(row.attempts or 0) >= OTP_MAX_ATTEMPTS:
        db.delete(row)
        db.commit()
        return False

    expected = _hash_code(clean_code, str(row.salt))
    if not hmac.compare_digest(expected, str(row.code_hash)):
        next_attempts = int(row.attempts or 0) + 1
        if next_attempts >= OTP_MAX_ATTEMPTS:
            db.delete(row)
        else:
            row.attempts = next_attempts
        db.commit()
        return False

    db.delete(row)
    db.commit()
    return True
