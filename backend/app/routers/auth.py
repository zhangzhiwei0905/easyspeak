"""WeChat login and JWT auth."""
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Header, Request
from sqlalchemy.orm import Session
from app.database import get_db
from app.models.user import User
from app.schemas.user import WxLoginResponse, WxLoginRequest, WebLoginRequest
from app.config import get_settings
from app.utils.difficulty import (
    cefr_for_difficulty,
    effective_difficulty_for_date,
    needs_level_survey,
    normalize_difficulty,
    parse_learning_scenarios,
)
from app.utils.publication import visible_before
from app.utils.bark import schedule_bark_registration_notification
from app.utils.client_platform import detect_client_platform, record_client_version, record_study_platform
from app.utils.user_identity import identity_from_openid, mask_email, mask_openid
from jose import jwt

from datetime import datetime, timedelta, timezone

import httpx

router = APIRouter()
settings = get_settings()


def get_current_user(
    request: Request,
    authorization: str = Header(..., alias="Authorization"),
    db: Session = Depends(get_db),
) -> User:
    """Dependency: extract user from JWT token in Authorization header."""
    token = authorization.replace("Bearer ", "") if authorization.startswith("Bearer ") else authorization
    try:
        payload = jwt.decode(token, settings.JWT_SECRET_KEY, algorithms=[settings.JWT_ALGORITHM])
        openid = payload.get("sub")
        if not openid:
            raise HTTPException(status_code=401, detail="Invalid token")
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid or expired token")

    user = db.query(User).filter(User.openid == openid).first()
    if not user:
        raise HTTPException(status_code=401, detail="User not found")
    request.state.identity = identity_from_openid(user.openid)
    record_study_platform(db, user, request)
    record_client_version(db, user, request)
    return user


def create_token(openid: str) -> str:
    """Create JWT token for user."""
    payload = {
        "sub": openid,
        "exp": datetime.now(timezone.utc) + timedelta(minutes=settings.JWT_EXPIRE_MINUTES),
    }
    return jwt.encode(payload, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


@router.get("/me")
def me(user: User = Depends(get_current_user)):
    """登录态探针：web 端启动时用它向服务端校验长效 token 是否仍有效。

    openid/email 打码返回，避免泄露完整手机号或邮箱。
    """
    snapshot = identity_from_openid(user.openid, email=user.email)
    pref = normalize_difficulty(user.difficulty_preference)
    today_biz = visible_before()
    eff_today = effective_difficulty_for_date(user, today_biz)
    eff_date = user.difficulty_effective_date
    pending_date = eff_date.isoformat() if (eff_date is not None and eff_date > today_biz) else None
    return {
        "authenticated": True,
        "openid": mask_openid(user.openid),
        "email": mask_email(user.email) if user.email else None,
        "account_type": snapshot.account_type,
        "difficulty_preference": pref,
        "cefr_level": cefr_for_difficulty(pref),
        "needs_onboarding": needs_level_survey(user),
        "difficulty_effective_date": pending_date,
        "effective_difficulty_today": eff_today,
        "learning_scenarios": parse_learning_scenarios(user.learning_scenarios),
    }


@router.post("/login", response_model=WxLoginResponse)
async def wx_login(
    request: WxLoginRequest,
    http_request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    """
    WeChat mini program login.
    Exchange code for openid via WeChat API, create user if new.
    """
    if not settings.WECHAT_APP_ID or not settings.WECHAT_APP_SECRET:
        # Dev mode: accept any code as openid for testing
        openid = f"dev_{request.code}"
    else:
        # Production: call WeChat API
        wx_url = "https://api.weixin.qq.com/sns/jscode2session"
        async with httpx.AsyncClient() as client:
            resp = await client.get(
                wx_url,
                params={
                    "appid": settings.WECHAT_APP_ID,
                    "secret": settings.WECHAT_APP_SECRET,
                    "js_code": request.code,
                    "grant_type": "authorization_code",
                },
            )
            data = resp.json()
            openid = data.get("openid")
            if not openid:
                raise HTTPException(
                    status_code=400,
                    detail=f"WeChat login failed: {data.get('errmsg', 'unknown error')}",
                )

    # Create or get user
    user = db.query(User).filter(User.openid == openid).first()
    is_new = user is None
    if is_new:
        user = User(
            openid=openid,
            register_platform=detect_client_platform(http_request, default="wechat"),
        )
        db.add(user)
        db.commit()
        db.refresh(user)
        schedule_bark_registration_notification(db, background_tasks, user)

    token = create_token(openid)
    return WxLoginResponse(token=token, openid=openid, is_new_user=is_new)


@router.post("/web-login", response_model=WxLoginResponse)
def web_login(
    request: WebLoginRequest,
    http_request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    """
    Access-code login for the web/PWA client (personal use).
    Disabled (404) unless WEB_ACCESS_CODE is configured.
    """
    if not settings.WEB_ACCESS_CODE:
        raise HTTPException(status_code=404, detail="Web login is not enabled")
    if request.access_code != settings.WEB_ACCESS_CODE:
        raise HTTPException(status_code=401, detail="访问码不正确")

    openid = settings.WEB_USER_OPENID or "web_owner"
    user = db.query(User).filter(User.openid == openid).first()
    is_new = user is None
    if is_new:
        user = User(
            openid=openid,
            register_platform=detect_client_platform(http_request, default="web"),
        )
        db.add(user)
        db.commit()
        db.refresh(user)
        schedule_bark_registration_notification(db, background_tasks, user)

    token = create_token(openid)
    return WxLoginResponse(token=token, openid=openid, is_new_user=is_new)
