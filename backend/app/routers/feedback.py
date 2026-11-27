"""User feedback submission and admin review/reward endpoints."""
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.feedback import UserFeedback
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
    FeedbackCreateRequest,
    UserFeedbackItem,
    UserFeedbackListResponse,
)
from app.utils.activity import utc_iso
from app.utils.quota import ensure_quota
from app.utils.ratelimit import rate_limited
from app.utils.user_identity import identity_from_openid

FEEDBACK_REWARD_SECONDS = 10 * 60
FEEDBACK_MIN_LENGTH = 5
FEEDBACK_MAX_LENGTH = 1000
VALID_STATUSES = {"pending", "accepted", "rejected"}

router = APIRouter()
admin_router = APIRouter()


def _serialize_user_item(row: UserFeedback) -> UserFeedbackItem:
    return UserFeedbackItem(
        id=row.id,
        content=row.content,
        status=row.status,
        reward_seconds=row.reward_seconds or 0,
        admin_note=row.admin_note,
        created_at=utc_iso(row.created_at),
        reviewed_at=utc_iso(row.reviewed_at),
    )


def _serialize_admin_item(row: UserFeedback) -> AdminFeedbackItem:
    return AdminFeedbackItem(
        id=row.id,
        openid=row.openid,
        account_type=row.account_type,
        account_label=row.account_label,
        phone=row.phone,
        content=row.content,
        status=row.status,
        reward_seconds=row.reward_seconds or 0,
        admin_note=row.admin_note,
        created_at=utc_iso(row.created_at),
        reviewed_at=utc_iso(row.reviewed_at),
    )


def _clean_note(raw: Optional[str]) -> Optional[str]:
    if raw is None:
        return None
    cleaned = raw.strip()
    return cleaned[:240] if cleaned else None


@router.post("", response_model=UserFeedbackItem, status_code=201)
async def submit_feedback(
    payload: FeedbackCreateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """用户提交意见反馈（限频 5 次 / 5 分钟 / 用户）。"""
    if rate_limited(f"user-feedback:{user.openid}", 5, 300_000):
        raise HTTPException(status_code=429, detail="反馈提交过于频繁，请稍后再试")

    text = payload.content.strip()
    if len(text) < FEEDBACK_MIN_LENGTH:
        raise HTTPException(status_code=422, detail=f"反馈内容至少 {FEEDBACK_MIN_LENGTH} 个字")
    if len(text) > FEEDBACK_MAX_LENGTH:
        raise HTTPException(status_code=422, detail=f"反馈内容不能超过 {FEEDBACK_MAX_LENGTH} 字")

    snapshot = identity_from_openid(user.openid)
    row = UserFeedback(
        openid=user.openid,
        account_type=snapshot.account_type,
        account_label=snapshot.account_label,
        phone=snapshot.phone,
        content=text,
        status="pending",
        reward_seconds=0,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return _serialize_user_item(row)


@router.get("/mine", response_model=UserFeedbackListResponse)
async def list_my_feedback(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """返回当前用户最近 20 条意见反馈及处理状态。"""
    rows = (
        db.query(UserFeedback)
        .filter(UserFeedback.openid == user.openid)
        .order_by(UserFeedback.created_at.desc(), UserFeedback.id.desc())
        .limit(20)
        .all()
    )
    return UserFeedbackListResponse(
        items=[_serialize_user_item(row) for row in rows],
        reward_minutes=FEEDBACK_REWARD_SECONDS // 60,
    )


@admin_router.get("/feedback", response_model=AdminFeedbackListResponse)
async def admin_list_feedback(
    status: str = Query(default="all"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """管理员查看用户反馈列表（支持按状态筛选与分页）。"""
    if status != "all" and status not in VALID_STATUSES:
        raise HTTPException(status_code=422, detail="不支持的状态筛选")

    query = db.query(UserFeedback)
    if status != "all":
        query = query.filter(UserFeedback.status == status)

    total = query.count()
    pending_count = db.query(UserFeedback).filter(UserFeedback.status == "pending").count()
    rows = (
        query.order_by(UserFeedback.created_at.desc(), UserFeedback.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )
    return AdminFeedbackListResponse(
        items=[_serialize_admin_item(row) for row in rows],
        total=total,
        pending_count=pending_count,
        page=page,
        page_size=page_size,
        reward_minutes=FEEDBACK_REWARD_SECONDS // 60,
    )


@admin_router.post("/feedback/{feedback_id}/accept", response_model=AdminFeedbackAcceptResponse)
async def admin_accept_feedback(
    feedback_id: int,
    payload: Optional[AdminFeedbackActionRequest] = None,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """管理员采纳用户反馈，并原子增加 10 分钟（600 秒）AI 对话时长。"""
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

    ensure_quota(db, row.openid, commit=False)
    quota = (
        db.query(UserQuota)
        .filter(UserQuota.openid == row.openid)
        .with_for_update()
        .first()
    )
    if quota is None:
        raise HTTPException(status_code=500, detail="用户额度账户初始化失败")

    quota.balance_seconds += FEEDBACK_REWARD_SECONDS
    quota.gifted_seconds += FEEDBACK_REWARD_SECONDS
    db.add(QuotaTransaction(
        openid=row.openid,
        kind="feedback",
        amount_seconds=FEEDBACK_REWARD_SECONDS,
        balance_after=quota.balance_seconds,
        note=f"意见反馈采纳奖励 {FEEDBACK_REWARD_SECONDS // 60} 分钟（#{row.id}）",
    ))

    row.status = "accepted"
    row.reward_seconds = FEEDBACK_REWARD_SECONDS
    row.admin_note = _clean_note(payload.note if payload else None)
    row.reviewed_at = datetime.utcnow()

    db.commit()
    db.refresh(row)
    db.refresh(quota)
    return AdminFeedbackAcceptResponse(
        item=_serialize_admin_item(row),
        added_seconds=FEEDBACK_REWARD_SECONDS,
        balance_seconds=quota.balance_seconds,
    )


@admin_router.post("/feedback/{feedback_id}/reject", response_model=AdminFeedbackRejectResponse)
async def admin_reject_feedback(
    feedback_id: int,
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

    row.status = "rejected"
    row.reward_seconds = 0
    row.admin_note = _clean_note(payload.note if payload else None)
    row.reviewed_at = datetime.utcnow()

    db.commit()
    db.refresh(row)
    return AdminFeedbackRejectResponse(item=_serialize_admin_item(row))
