"""手机号短信验证码登录/注册（阿里云号码认证服务，移植自 forjing saas）。

老用户直接登录；新用户验证通过即自动注册（openid = "sms:{phone}"，
复用现有 User.openid 唯一键，无 schema 变更）。频控双层：按 IP 与按手机号。
"""
import logging
import re
import secrets

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db
from app.models.user import User
from app.schemas.user import (
    SmsLoginRequest,
    SmsLoginResponse,
    SmsSendRequest,
    SmsSendResponse,
)
from app.utils import aliyun_sms
from app.utils.bark import schedule_bark_registration_notification
from app.utils.client_platform import detect_client_platform
from app.utils.difficulty import needs_level_survey, normalize_difficulty
from app.utils.ratelimit import rate_limited
from app.utils.user_identity import identity_from_preauth_phone

from .auth import create_token

logger = logging.getLogger("easyspeak.sms")

router = APIRouter()
settings = get_settings()

PHONE_RE = re.compile(r"^1[3-9]\d{9}$")


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def _sms_openid(phone: str) -> str:
    return f"sms:{phone}"


def _is_review_test_phone(phone: str) -> bool:
    test_phone = settings.REVIEW_TEST_PHONE.strip()
    test_code = settings.REVIEW_TEST_CODE.strip()
    return bool(test_phone and test_code and phone == test_phone)


@router.post("/sms/send", response_model=SmsSendResponse)
async def sms_send(request: Request, body: SmsSendRequest, db: Session = Depends(get_db)):
    """发送短信验证码。响应带 registered：老用户直接发码，新号发码即预备注册。"""
    phone = body.phone.strip()
    request.state.preauth_identity = identity_from_preauth_phone(phone)
    if rate_limited(f"sms-send:{_client_ip(request)}", 10, 3600_000):
        raise HTTPException(status_code=429, detail="发送太频繁了，稍后再试")

    if not PHONE_RE.match(phone):
        raise HTTPException(status_code=400, detail="手机号格式不对")
    if rate_limited(f"sms-target:{phone}", 8, 24 * 3600_000):
        raise HTTPException(status_code=429, detail="今天这个手机号收的验证码有点多了，明天再试")

    known = db.query(User).filter(User.openid == _sms_openid(phone)).first()
    if _is_review_test_phone(phone):
        return SmsSendResponse(ok=True, registered=known is not None)
    sent = await aliyun_sms.send_otp_sms(phone)
    if not sent.get("ok"):
        error = sent.get("error", "发送失败")
        # 频控类给 429，其他失败给 503（从状态码就能分辨原因）
        raise HTTPException(status_code=429 if "频繁" in error else 503, detail=error)

    return SmsSendResponse(ok=True, registered=known is not None, dev_code=sent.get("dev_code"))


@router.post("/sms/login", response_model=SmsLoginResponse)
async def sms_login(
    request: Request,
    body: SmsLoginRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    """验证码一键登录/注册：核验通过后老用户发 token，新用户自动建号。"""
    phone = body.phone.strip()
    code = body.code.strip()
    request.state.preauth_identity = identity_from_preauth_phone(phone)
    if rate_limited(f"sms-login:{_client_ip(request)}", 20, 15 * 60_000):
        raise HTTPException(status_code=429, detail="试的次数有点多，稍后再来")

    if not phone or not code:
        raise HTTPException(status_code=400, detail="请填手机号和验证码")
    if not PHONE_RE.match(phone):
        raise HTTPException(status_code=400, detail="手机号格式不对")

    # 审核专用测试账号：固定手机号 + 固定验证码，仅放行该单号
    review_hit = (
        _is_review_test_phone(phone)
        and secrets.compare_digest(code, settings.REVIEW_TEST_CODE.strip())
    )
    # 万能验证码（OTP_MASTER_CODE）：只放行已注册账号，不触发注册；
    # 每次使用记日志，环境变量一删就彻底关闭
    master = settings.OTP_MASTER_CODE.strip()
    master_hit = bool(master and secrets.compare_digest(code, master))
    passed = review_hit or master_hit or await aliyun_sms.verify_otp_sms(phone, code)
    if not passed:
        raise HTTPException(status_code=401, detail="验证码不对或已过期")
    if review_hit:
        logger.warning("[otp] 审核测试账号登录：%s", phone[:3] + "****" + phone[-4:])
    elif master_hit:
        logger.warning("[otp] 万能验证码登录：%s", phone[:3] + "****" + phone[-4:])

    openid = _sms_openid(phone)
    user = db.query(User).filter(User.openid == openid).first()
    is_new = user is None
    if is_new:
        if master_hit and not review_hit:
            raise HTTPException(
                status_code=403,
                detail="万能验证码只能登录已注册的账号，这个手机号还没注册",
            )
        user = User(openid=openid, register_platform=detect_client_platform(request))
        db.add(user)
        db.commit()
        db.refresh(user)
        schedule_bark_registration_notification(db, background_tasks, user)

    token = create_token(openid)
    return SmsLoginResponse(
        token=token,
        openid=openid,
        phone=phone,
        is_new_user=is_new,
        needs_onboarding=needs_level_survey(user),
        difficulty_preference=normalize_difficulty(user.difficulty_preference),
    )
