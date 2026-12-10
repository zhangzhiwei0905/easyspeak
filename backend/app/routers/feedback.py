"""User feedback submission, multi-turn conversation, images, and admin reward endpoints."""
from datetime import datetime
import json
from pathlib import Path
import re
from typing import Optional
import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse, Response
import httpx
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db
from app.models.feedback import UserFeedback, UserFeedbackMessage
from app.models.quota import QuotaTransaction, UserQuota
from app.models.user import User
from app.routers.admin import verify_admin
from app.routers.auth import get_current_user
from app.schemas.feedback import (
    AdminFeedbackAcceptResponse,
    AdminFeedbackActionRequest,
    AdminFeedbackItem,
    AdminFeedbackListResponse,
    AdminFeedbackRejectResponse,
    AdminFeedbackSummary,
    FeedbackCreateRequest,
    FeedbackImageUploadResponse,
    FeedbackMessageCreateRequest,
    FeedbackMessageOut,
    FeedbackUnreadSummary,
    UserFeedbackItem,
    UserFeedbackListResponse,
)
from app.utils import image_gen, oss
from app.utils.activity import utc_iso
from app.utils.push_notifications import notify_user_feedback_reply
from app.utils.quota import ensure_quota
from app.utils.ratelimit import rate_limited
from app.utils.user_identity import identity_from_openid

FEEDBACK_REWARD_SECONDS = 10 * 60
FEEDBACK_MIN_LENGTH = 5
FEEDBACK_MAX_LENGTH = 1000
MAX_FEEDBACK_IMAGE_BYTES = 5 * 1024 * 1024
MAX_FEEDBACK_IMAGES_PER_MSG = 3
FEEDBACK_IMAGE_NAME = re.compile(r"^fb_[a-f0-9]{32}\.(webp|png|jpg|jpeg)$")
VALID_STATUSES = {"pending", "accepted", "rejected"}
MEDIA_SUFFIX = {"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp"}

router = APIRouter()
admin_router = APIRouter()


def _feedback_image_root() -> Path:
    return Path(get_settings().DAILY_IMAGE_DIR).resolve() / "feedback"


def _feedback_image_url(filename: str) -> str:
    return f"/api/v1/feedback/images/{filename}"


def _parse_image_paths(raw: Optional[str]) -> list[str]:
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
    except (TypeError, ValueError):
        return []
    if not isinstance(parsed, list):
        return []
    return [
        _feedback_image_url(item)
        for item in parsed
        if isinstance(item, str) and FEEDBACK_IMAGE_NAME.fullmatch(item)
    ]


def _validate_image_paths(paths: list[str]) -> list[str]:
    cleaned: list[str] = []
    seen: set[str] = set()
    for raw in paths or []:
        name = raw.strip()
        if not name:
            continue
        if not FEEDBACK_IMAGE_NAME.fullmatch(name):
            raise HTTPException(status_code=422, detail="附图文件名无效")
        if name not in seen:
            seen.add(name)
            cleaned.append(name)
    if len(cleaned) > MAX_FEEDBACK_IMAGES_PER_MSG:
        raise HTTPException(
            status_code=422,
            detail=f"单条消息最多附带 {MAX_FEEDBACK_IMAGES_PER_MSG} 张图片",
        )
    return cleaned


def _serialize_message(msg: UserFeedbackMessage) -> FeedbackMessageOut:
    role = msg.sender_role if msg.sender_role in ("user", "admin") else "user"
    return FeedbackMessageOut(
        id=msg.id,
        sender_role=role,
        content=msg.content or "",
        image_urls=_parse_image_paths(msg.image_paths),
        created_at=utc_iso(msg.created_at),
    )


def _load_messages_map(
    db: Session,
    feedback_ids: list[int],
) -> dict[int, list[FeedbackMessageOut]]:
    if not feedback_ids:
        return {}
    rows = (
        db.query(UserFeedbackMessage)
        .filter(UserFeedbackMessage.feedback_id.in_(feedback_ids))
        .order_by(UserFeedbackMessage.created_at.asc(), UserFeedbackMessage.id.asc())
        .all()
    )
    grouped: dict[int, list[FeedbackMessageOut]] = {}
    for msg in rows:
        grouped.setdefault(msg.feedback_id, []).append(_serialize_message(msg))
    return grouped


def _serialize_user_item(
    row: UserFeedback,
    messages: Optional[list[FeedbackMessageOut]] = None,
) -> UserFeedbackItem:
    last_role = row.last_sender_role if getattr(row, "last_sender_role", None) in ("user", "admin") else "user"
    return UserFeedbackItem(
        id=row.id,
        content=row.content,
        image_urls=_parse_image_paths(getattr(row, "image_paths", None)),
        status=row.status,
        reward_seconds=row.reward_seconds or 0,
        admin_note=row.admin_note,
        messages=messages if messages is not None else [],
        user_unread_count=getattr(row, "user_unread_count", 0) or 0,
        admin_unread_count=getattr(row, "admin_unread_count", 0) or 0,
        last_sender_role=last_role,
        last_message_at=utc_iso(getattr(row, "last_message_at", None) or row.reviewed_at or row.created_at),
        created_at=utc_iso(row.created_at),
        reviewed_at=utc_iso(row.reviewed_at),
    )


def _serialize_admin_item(
    row: UserFeedback,
    messages: Optional[list[FeedbackMessageOut]] = None,
) -> AdminFeedbackItem:
    last_role = row.last_sender_role if getattr(row, "last_sender_role", None) in ("user", "admin") else "user"
    return AdminFeedbackItem(
        id=row.id,
        openid=row.openid,
        account_type=row.account_type,
        account_label=row.account_label,
        phone=row.phone,
        content=row.content,
        image_urls=_parse_image_paths(getattr(row, "image_paths", None)),
        status=row.status,
        reward_seconds=row.reward_seconds or 0,
        admin_note=row.admin_note,
        messages=messages if messages is not None else [],
        user_unread_count=getattr(row, "user_unread_count", 0) or 0,
        admin_unread_count=getattr(row, "admin_unread_count", 0) or 0,
        last_sender_role=last_role,
        last_message_at=utc_iso(getattr(row, "last_message_at", None) or row.reviewed_at or row.created_at),
        created_at=utc_iso(row.created_at),
        reviewed_at=utc_iso(row.reviewed_at),
    )


def _clean_note(raw: Optional[str], max_len: int = FEEDBACK_MAX_LENGTH) -> Optional[str]:
    if raw is None:
        return None
    cleaned = raw.strip()
    return cleaned[:max_len] if cleaned else None


def _save_feedback_image(raw: bytes) -> FeedbackImageUploadResponse:
    if not raw:
        raise HTTPException(status_code=422, detail="图片文件为空")
    if len(raw) > MAX_FEEDBACK_IMAGE_BYTES:
        raise HTTPException(status_code=422, detail="单张图片不能超过 5 MB")
    media_type = image_gen.sniff_image_type(raw)
    if not media_type:
        raise HTTPException(status_code=422, detail="仅支持 PNG、JPG、WebP 格式图片")

    optimized, final_media = image_gen.optimize_image(raw, media_type)
    suffix = MEDIA_SUFFIX.get(final_media)
    if not suffix:
        raise HTTPException(status_code=422, detail="不支持的图片格式")
    filename = f"fb_{uuid.uuid4().hex}{suffix}"

    if oss.oss_configured():
        oss.oss_put(oss.feedback_key(filename), optimized, final_media)
    else:
        root = _feedback_image_root()
        root.mkdir(parents=True, exist_ok=True)
        temporary = root / f".{uuid.uuid4().hex}.tmp"
        try:
            temporary.write_bytes(optimized)
            temporary.replace(root / filename)
        finally:
            temporary.unlink(missing_ok=True)

    return FeedbackImageUploadResponse(
        filename=filename,
        url=_feedback_image_url(filename),
    )


async def _read_upload_bytes(file: UploadFile) -> bytes:
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await file.read(256 * 1024)
        if not chunk:
            break
        total += len(chunk)
        if total > MAX_FEEDBACK_IMAGE_BYTES:
            raise HTTPException(status_code=422, detail="单张图片不能超过 5 MB")
        chunks.append(chunk)
    return b"".join(chunks)


@router.post("/images", response_model=FeedbackImageUploadResponse, status_code=201)
async def upload_feedback_image(
    file: UploadFile = File(...),
    user: User = Depends(get_current_user),
):
    """用户上传反馈图片（单张 <= 5MB，支持 PNG/JPG/WebP）。"""
    if rate_limited(f"user-feedback-img:{user.openid}", 15, 300_000):
        raise HTTPException(status_code=429, detail="图片上传过于频繁，请稍后再试")
    raw = await _read_upload_bytes(file)
    return _save_feedback_image(raw)


@admin_router.post("/feedback/images", response_model=FeedbackImageUploadResponse, status_code=201)
async def admin_upload_feedback_image(
    file: UploadFile = File(...),
    _: str = Depends(verify_admin),
):
    """管理员回复时上传图片。"""
    raw = await _read_upload_bytes(file)
    return _save_feedback_image(raw)


@router.get("/images/{filename}")
async def get_feedback_image(filename: str):
    """读取反馈附图（不可猜测随机文件名 + 严格格式校验）。"""
    if not FEEDBACK_IMAGE_NAME.fullmatch(filename):
        raise HTTPException(status_code=404, detail="Image not found")
    root = _feedback_image_root()
    image_path = (root / filename).resolve()
    headers = {
        "Cache-Control": "public, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
    }
    if root in image_path.parents and image_path.is_file():
        return FileResponse(image_path, headers=headers)
    if not oss.oss_configured():
        raise HTTPException(status_code=404, detail="Image not found")
    url = oss.oss_get_url(oss.feedback_key(filename), expires_sec=300)
    try:
        async with httpx.AsyncClient(timeout=30.0, follow_redirects=False) as client:
            async with client.stream("GET", url) as resp:
                if resp.status_code != 200:
                    raise HTTPException(status_code=404, detail="Image not found")
                chunks, size = [], 0
                async for chunk in resp.aiter_bytes():
                    size += len(chunk)
                    if size > MAX_FEEDBACK_IMAGE_BYTES * 2:
                        raise HTTPException(status_code=502, detail="Image too large")
                    chunks.append(chunk)
    except httpx.HTTPError:
        raise HTTPException(status_code=502, detail="Image fetch failed") from None
    data = b"".join(chunks)
    media_type = image_gen.sniff_image_type(data)
    if not media_type:
        raise HTTPException(status_code=502, detail="Invalid image payload")
    return Response(content=data, media_type=media_type, headers=headers)


@router.post("", response_model=UserFeedbackItem, status_code=201)
def submit_feedback(
    payload: FeedbackCreateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """用户提交意见反馈（限频 5 次 / 5 分钟 / 用户）。"""
    if rate_limited(f"user-feedback:{user.openid}", 5, 300_000):
        raise HTTPException(status_code=429, detail="反馈提交过于频繁，请稍后再试")

    clean_images = _validate_image_paths(payload.image_paths)
    text = payload.content.strip()
    if not clean_images and len(text) < FEEDBACK_MIN_LENGTH:
        raise HTTPException(status_code=422, detail=f"反馈内容至少 {FEEDBACK_MIN_LENGTH} 个字")
    if len(text) > FEEDBACK_MAX_LENGTH:
        raise HTTPException(status_code=422, detail=f"反馈内容不能超过 {FEEDBACK_MAX_LENGTH} 字")

    now = datetime.utcnow()
    snapshot = identity_from_openid(user.openid)
    row = UserFeedback(
        openid=user.openid,
        account_type=snapshot.account_type,
        account_label=snapshot.account_label,
        phone=snapshot.phone,
        content=text,
        image_paths=json.dumps(clean_images) if clean_images else None,
        status="pending",
        reward_seconds=0,
        user_unread_count=0,
        admin_unread_count=1,
        last_sender_role="user",
        last_message_at=now,
        created_at=now,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return _serialize_user_item(row, [])


@router.get("/mine", response_model=UserFeedbackListResponse)
def list_my_feedback(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """返回当前用户最近 20 条意见反馈及多轮对话记录。"""
    rows = (
        db.query(UserFeedback)
        .filter(UserFeedback.openid == user.openid)
        .order_by(UserFeedback.last_message_at.desc(), UserFeedback.id.desc())
        .limit(20)
        .all()
    )
    msg_map = _load_messages_map(db, [row.id for row in rows])
    unread_count = sum((row.user_unread_count or 0) for row in rows)
    return UserFeedbackListResponse(
        items=[_serialize_user_item(row, msg_map.get(row.id, [])) for row in rows],
        reward_minutes=FEEDBACK_REWARD_SECONDS // 60,
        unread_count=unread_count,
    )


@router.get("/unread", response_model=FeedbackUnreadSummary)
def get_unread_feedback_summary(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """轻量轮询：返回当前用户未读的管理员回复数与最新一条预览。"""
    unread_rows = (
        db.query(UserFeedback)
        .filter(UserFeedback.openid == user.openid, UserFeedback.user_unread_count > 0)
        .order_by(UserFeedback.last_message_at.desc(), UserFeedback.id.desc())
        .all()
    )
    if not unread_rows:
        return FeedbackUnreadSummary()

    latest = unread_rows[0]
    latest_admin_msg = (
        db.query(UserFeedbackMessage)
        .filter(
            UserFeedbackMessage.feedback_id == latest.id,
            UserFeedbackMessage.sender_role == "admin",
        )
        .order_by(UserFeedbackMessage.created_at.desc(), UserFeedbackMessage.id.desc())
        .first()
    )
    preview: Optional[str] = None
    if latest_admin_msg:
        msg_text = (latest_admin_msg.content or "").strip()
        if msg_text:
            preview = msg_text[:80]
        elif _parse_image_paths(latest_admin_msg.image_paths):
            preview = "[管理员发送了图片]"
    if not preview and latest.admin_note:
        preview = latest.admin_note[:80]
    if not preview and latest.status == "accepted":
        mins = max(1, (latest.reward_seconds or FEEDBACK_REWARD_SECONDS) // 60)
        preview = f"反馈已采纳，赠送 {mins} 分钟对话额度"
    elif not preview and latest.status == "rejected":
        preview = "反馈已处理完成，点击查看详情"

    return FeedbackUnreadSummary(
        unread_count=sum((r.user_unread_count or 0) for r in unread_rows),
        unread_threads=len(unread_rows),
        latest_feedback_id=latest.id,
        latest_status=latest.status,
        latest_reward_seconds=latest.reward_seconds or 0,
        latest_preview=preview,
        latest_at=utc_iso(latest.last_message_at or latest.reviewed_at or latest.created_at),
    )


@router.post("/{feedback_id}/messages", response_model=UserFeedbackItem, status_code=201)
def user_post_feedback_message(
    feedback_id: int,
    payload: FeedbackMessageCreateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """用户在反馈会话中继续补充文字或图片。"""
    if rate_limited(f"user-feedback-reply:{user.openid}", 20, 300_000):
        raise HTTPException(status_code=429, detail="发送过于频繁，请稍后再试")

    row = (
        db.query(UserFeedback)
        .filter(UserFeedback.id == feedback_id, UserFeedback.openid == user.openid)
        .with_for_update()
        .first()
    )
    if row is None:
        raise HTTPException(status_code=404, detail="反馈记录不存在")
    if row.status != "pending":
        raise HTTPException(status_code=409, detail="该反馈已结束沟通，如需补充请提交新反馈")

    clean_images = _validate_image_paths(payload.image_paths)
    text = payload.content.strip()
    if not text and not clean_images:
        raise HTTPException(status_code=422, detail="请填写回复内容或上传图片")
    if len(text) > FEEDBACK_MAX_LENGTH:
        raise HTTPException(status_code=422, detail=f"回复内容不能超过 {FEEDBACK_MAX_LENGTH} 字")

    now = datetime.utcnow()
    db.add(UserFeedbackMessage(
        feedback_id=row.id,
        sender_role="user",
        content=text,
        image_paths=json.dumps(clean_images) if clean_images else None,
        created_at=now,
    ))
    row.user_unread_count = 0
    row.admin_unread_count = (row.admin_unread_count or 0) + 1
    row.last_sender_role = "user"
    row.last_message_at = now

    db.commit()
    db.refresh(row)
    messages = _load_messages_map(db, [row.id]).get(row.id, [])
    return _serialize_user_item(row, messages)


@router.post("/{feedback_id}/read")
def user_mark_feedback_read(
    feedback_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """用户查看反馈会话后标记已读。"""
    row = (
        db.query(UserFeedback)
        .filter(UserFeedback.id == feedback_id, UserFeedback.openid == user.openid)
        .first()
    )
    if row is None:
        raise HTTPException(status_code=404, detail="反馈记录不存在")
    if (row.user_unread_count or 0) > 0:
        row.user_unread_count = 0
        db.commit()

    remaining = (
        db.query(UserFeedback)
        .filter(UserFeedback.openid == user.openid, UserFeedback.user_unread_count > 0)
        .all()
    )
    return {
        "ok": True,
        "unread_count": sum((r.user_unread_count or 0) for r in remaining),
    }


@admin_router.get("/feedback/summary", response_model=AdminFeedbackSummary)
def admin_feedback_summary(
    response: Response,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """管理员侧栏轻量统计：待处理反馈总数与含用户未读新消息的反馈条数。"""
    response.headers["Cache-Control"] = "no-store"
    pending_count = db.query(UserFeedback).filter(UserFeedback.status == "pending").count()
    unread_admin_count = (
        db.query(UserFeedback)
        .filter(UserFeedback.status == "pending", UserFeedback.admin_unread_count > 0)
        .count()
    )
    return AdminFeedbackSummary(
        pending_count=pending_count,
        unread_admin_count=unread_admin_count,
    )


@admin_router.get("/feedback", response_model=AdminFeedbackListResponse)
def admin_list_feedback(
    status: str = Query(default="all"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """管理员查看用户反馈列表（含多轮对话与附图，批量加载无 N+1）。"""
    if status != "all" and status not in VALID_STATUSES:
        raise HTTPException(status_code=422, detail="不支持的状态筛选")

    query = db.query(UserFeedback)
    if status != "all":
        query = query.filter(UserFeedback.status == status)

    total = query.count()
    pending_count = db.query(UserFeedback).filter(UserFeedback.status == "pending").count()
    unread_admin_count = (
        db.query(UserFeedback)
        .filter(UserFeedback.status == "pending", UserFeedback.admin_unread_count > 0)
        .count()
    )
    rows = (
        query.order_by(UserFeedback.last_message_at.desc(), UserFeedback.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )
    msg_map = _load_messages_map(db, [row.id for row in rows])
    return AdminFeedbackListResponse(
        items=[_serialize_admin_item(row, msg_map.get(row.id, [])) for row in rows],
        total=total,
        pending_count=pending_count,
        unread_admin_count=unread_admin_count,
        page=page,
        page_size=page_size,
        reward_minutes=FEEDBACK_REWARD_SECONDS // 60,
    )


@admin_router.post("/feedback/{feedback_id}/messages", response_model=AdminFeedbackItem, status_code=201)
def admin_post_feedback_message(
    feedback_id: int,
    payload: FeedbackMessageCreateRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """管理员在反馈会话中持续回复用户（不关闭工单，等待用户继续反馈或确认）。"""
    row = (
        db.query(UserFeedback)
        .filter(UserFeedback.id == feedback_id)
        .with_for_update()
        .first()
    )
    if row is None:
        raise HTTPException(status_code=404, detail="反馈记录不存在")
    if row.status != "pending":
        raise HTTPException(status_code=409, detail="该反馈已结束处理，不能继续回复")

    clean_images = _validate_image_paths(payload.image_paths)
    text = payload.content.strip()
    if not text and not clean_images:
        raise HTTPException(status_code=422, detail="请填写回复内容或上传图片")
    if len(text) > FEEDBACK_MAX_LENGTH:
        raise HTTPException(status_code=422, detail=f"回复内容不能超过 {FEEDBACK_MAX_LENGTH} 字")

    now = datetime.utcnow()
    admin_msg = UserFeedbackMessage(
        feedback_id=row.id,
        sender_role="admin",
        content=text,
        image_paths=json.dumps(clean_images) if clean_images else None,
        created_at=now,
    )
    db.add(admin_msg)
    row.user_unread_count = (row.user_unread_count or 0) + 1
    row.admin_unread_count = 0
    row.last_sender_role = "admin"
    row.last_message_at = now

    db.commit()
    db.refresh(row)
    background_tasks.add_task(
        notify_user_feedback_reply,
        row.openid,
        feedback_id=row.id,
        event_type="message",
        text=text,
        has_images=bool(clean_images),
        message_id=admin_msg.id,
    )
    messages = _load_messages_map(db, [row.id]).get(row.id, [])
    return _serialize_admin_item(row, messages)


@admin_router.post("/feedback/{feedback_id}/read")
def admin_mark_feedback_read(
    feedback_id: int,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """管理员标记用户消息为已读。"""
    row = db.query(UserFeedback).filter(UserFeedback.id == feedback_id).first()
    if row is None:
        raise HTTPException(status_code=404, detail="反馈记录不存在")
    if (row.admin_unread_count or 0) > 0:
        row.admin_unread_count = 0
        db.commit()
    return {"ok": True}


@admin_router.post("/feedback/{feedback_id}/accept", response_model=AdminFeedbackAcceptResponse)
def admin_accept_feedback(
    feedback_id: int,
    background_tasks: BackgroundTasks,
    payload: Optional[AdminFeedbackActionRequest] = None,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """管理员采纳用户反馈，并原子增加对话时长（默认 10 分钟，支持自定义）。"""
    row = (
        db.query(UserFeedback)
        .filter(UserFeedback.id == feedback_id)
        .with_for_update()
        .first()
    )
    if row is None:
        raise HTTPException(status_code=404, detail="反馈记录不存在")
    if row.status == "accepted":
        raise HTTPException(status_code=409, detail="该反馈已采纳并发放奖励，请勿重复操作")
    if row.status != "pending":
        raise HTTPException(status_code=409, detail="该反馈已处理，无法重复操作")

    reward_minutes = (
        payload.reward_minutes
        if payload and payload.reward_minutes is not None
        else FEEDBACK_REWARD_SECONDS // 60
    )
    reward_seconds = reward_minutes * 60

    ensure_quota(db, row.openid, commit=False)
    quota = (
        db.query(UserQuota)
        .filter(UserQuota.openid == row.openid)
        .with_for_update()
        .first()
    )
    if quota is None:
        raise HTTPException(status_code=500, detail="用户额度账户初始化失败")

    quota.balance_seconds += reward_seconds
    quota.gifted_seconds += reward_seconds
    db.add(QuotaTransaction(
        openid=row.openid,
        kind="feedback",
        amount_seconds=reward_seconds,
        balance_after=quota.balance_seconds,
        note=f"意见反馈采纳奖励 {reward_minutes} 分钟（#{row.id}）",
    ))

    now = datetime.utcnow()
    full_note = _clean_note(payload.note if payload else None)
    if full_note:
        db.add(UserFeedbackMessage(
            feedback_id=row.id,
            sender_role="admin",
            content=full_note,
            image_paths=None,
            created_at=now,
        ))

    row.status = "accepted"
    row.reward_seconds = reward_seconds
    row.admin_note = full_note[:240] if full_note else None
    row.reviewed_at = now
    row.user_unread_count = (row.user_unread_count or 0) + 1
    row.admin_unread_count = 0
    row.last_sender_role = "admin"
    row.last_message_at = now

    db.commit()
    db.refresh(row)
    db.refresh(quota)
    background_tasks.add_task(
        notify_user_feedback_reply,
        row.openid,
        feedback_id=row.id,
        event_type="accepted",
        text=full_note,
        reward_minutes=reward_minutes,
    )
    messages = _load_messages_map(db, [row.id]).get(row.id, [])
    return AdminFeedbackAcceptResponse(
        item=_serialize_admin_item(row, messages),
        added_seconds=reward_seconds,
        balance_seconds=quota.balance_seconds,
    )


@admin_router.post("/feedback/{feedback_id}/reject", response_model=AdminFeedbackRejectResponse)
def admin_reject_feedback(
    feedback_id: int,
    background_tasks: BackgroundTasks,
    payload: Optional[AdminFeedbackActionRequest] = None,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """管理员标记反馈为未采纳（不发放奖励）。"""
    row = (
        db.query(UserFeedback)
        .filter(UserFeedback.id == feedback_id)
        .with_for_update()
        .first()
    )
    if row is None:
        raise HTTPException(status_code=404, detail="反馈记录不存在")
    if row.status != "pending":
        raise HTTPException(status_code=409, detail="该反馈已处理，无法重复操作")

    now = datetime.utcnow()
    full_note = _clean_note(payload.note if payload else None)
    if full_note:
        db.add(UserFeedbackMessage(
            feedback_id=row.id,
            sender_role="admin",
            content=full_note,
            image_paths=None,
            created_at=now,
        ))

    row.status = "rejected"
    row.reward_seconds = 0
    row.admin_note = full_note[:240] if full_note else None
    row.reviewed_at = now
    row.user_unread_count = (row.user_unread_count or 0) + 1
    row.admin_unread_count = 0
    row.last_sender_role = "admin"
    row.last_message_at = now

    db.commit()
    db.refresh(row)
    background_tasks.add_task(
        notify_user_feedback_reply,
        row.openid,
        feedback_id=row.id,
        event_type="rejected",
        text=full_note,
    )
    messages = _load_messages_map(db, [row.id]).get(row.id, [])
    return AdminFeedbackRejectResponse(item=_serialize_admin_item(row, messages))
