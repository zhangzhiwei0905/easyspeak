"""邮箱验证码登录/注册（SMTP，适配 163 / 126 / QQ / Gmail）。

老用户直接登录；新用户验证通过即自动建号：
openid = "email:{uuid4().hex[:24]}"，邮箱规范化小写后存于 User.email（唯一索引）。
"""
import logging
import re
import secrets
import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db
from app.models.user import User
from app.schemas.user import (
    EmailLoginRequest,
    EmailLoginResponse,
    EmailSendRequest,
    EmailSendResponse,
)
from app.utils import email_otp
from app.utils.bark import schedule_bark_registration_notification
from app.utils.client_platform import detect_client_platform
from app.utils.difficulty import needs_level_survey, normalize_difficulty
from app.utils.ratelimit import rate_limited
from app.utils.user_identity import identity_from_preauth_email, mask_email

from .auth import create_token

logger = logging.getLogger("easyspeak.email")

router = APIRouter()
settings = get_settings()

EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$")


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


@router.post("/email/send", response_model=EmailSendResponse)
async def email_send(request: Request, body: EmailSendRequest, db: Session = Depends(get_db)):
    """发送邮箱验证码。响应带 registered：老用户直接发码，新邮箱发码即预备注册。"""
    email = body.email.strip().lower()
    request.state.preauth_identity = identity_from_preauth_email(email)
    if rate_limited(f"email-send:{_client_ip(request)}", 10, 3600_000):
        raise HTTPException(status_code=429, detail="发送太频繁了，稍后再试")

    if not EMAIL_RE.match(email):
        raise HTTPException(status_code=400, detail="邮箱格式不对")
    if rate_limited(f"email-target:{email}", 10, 24 * 3600_000):
        raise HTTPException(status_code=429, detail="今天这个邮箱收的验证码有点多了，明天再试")

    known = db.query(User).filter(User.email == email).first()
    sent = await email_otp.send_otp_email(db, email, purpose="login")
    if not sent.get("ok"):
        error = str(sent.get("error") or "发送失败")
        raise HTTPException(
            status_code=429 if ("频繁" in error or "60 秒" in error or "刚刚" in error) else 503,
            detail=error,
        )

    return EmailSendResponse(
        ok=True,
        registered=known is not None,
        dev_code=sent.get("dev_code"),
    )


@router.post("/email/login", response_model=EmailLoginResponse)
async def email_login(
    request: Request,
    body: EmailLoginRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    """邮箱验证码一键登录/注册：核验通过后老用户发 token，新用户自动建号。"""
    email = body.email.strip().lower()
    code = body.code.strip()
    request.state.preauth_identity = identity_from_preauth_email(email)
    if rate_limited(f"email-login:{_client_ip(request)}", 20, 15 * 60_000):
        raise HTTPException(status_code=429, detail="试的次数有点多，稍后再来")

    if not email or not code:
        raise HTTPException(status_code=400, detail="请填邮箱和验证码")
    if not EMAIL_RE.match(email):
        raise HTTPException(status_code=400, detail="邮箱格式不对")

    master = settings.OTP_MASTER_CODE.strip()
    master_hit = bool(master and secrets.compare_digest(code, master))
    passed = master_hit or email_otp.verify_otp_email(db, email, code, purpose="login")
    if not passed:
        raise HTTPException(status_code=401, detail="验证码不对或已过期")

    user = db.query(User).filter(User.email == email).first()
    is_new = user is None
    if master_hit:
        logger.warning("[otp] 万能验证码邮箱登录：%s", mask_email(email))
    if is_new:
        if master_hit:
            raise HTTPException(
                status_code=403,
                detail="万能验证码只能登录已注册的账号，这个邮箱还没注册",
            )
        user = User(
            openid=f"email:{uuid.uuid4().hex[:24]}",
            email=email,
            register_platform=detect_client_platform(request),
        )
        db.add(user)
        db.commit()
        db.refresh(user)
        schedule_bark_registration_notification(db, background_tasks, user)

    token = create_token(user.openid)
    return EmailLoginResponse(
        token=token,
        openid=user.openid,
        email=email,
        is_new_user=is_new,
        needs_onboarding=needs_level_survey(user),
        difficulty_preference=normalize_difficulty(user.difficulty_preference),
    )
