"""用户对话额度：查询余额/流水（懒初始化）与兑换码兑换。"""
import logging

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.quota import QuotaTransaction
from app.models.user import User
from app.routers.auth import get_current_user
from app.utils.activity import utc_iso
from app.utils.camp import CAMP_SLUG, CampRedeemError, redeem_camp_code
from app.utils.client_platform import detect_client_platform
from app.utils.quota import RedeemError, ensure_quota, get_gift_minutes, redeem_code
from app.utils.ratelimit import rate_limited

router = APIRouter()
logger = logging.getLogger("easyspeak.quota")


class RedeemRequest(BaseModel):
    code: str


class RedeemResponse(BaseModel):
    balance_seconds: int
    added_seconds: int
    camp_slug: Optional[str] = None


@router.get("/me")
async def get_my_quota(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """余额 + 累计赠送/消耗 + 最近 10 条流水；首次触达懒发放赠送额度。"""
    quota = ensure_quota(db, user.openid)
    transactions = (
        db.query(QuotaTransaction)
        .filter(QuotaTransaction.openid == user.openid)
        .order_by(QuotaTransaction.created_at.desc(), QuotaTransaction.id.desc())
        .limit(10)
        .all()
    )
    return {
        "balance_seconds": quota.balance_seconds,
        "gifted_seconds": quota.gifted_seconds,
        "consumed_seconds": quota.consumed_seconds,
        "gift_minutes": get_gift_minutes(db),
        "active_session_id": quota.active_session_id,
        "transactions": [
            {
                "id": t.id,
                "kind": t.kind,
                "amount_seconds": t.amount_seconds,
                "balance_after": t.balance_after,
                "conversation_id": t.conversation_id,
                "verified": t.verified,
                "note": t.note,
                "created_at": utc_iso(t.created_at),
            }
            for t in transactions
        ],
    }


@router.post("/redeem", response_model=RedeemResponse, response_model_exclude_none=True)
async def redeem_quota_code(
    payload: RedeemRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """兑换码入账（限频 5 次/分钟/用户，防暴力枚举）。"""
    if rate_limited(f"quota-redeem:{user.openid}", 5, 60_000):
        raise HTTPException(status_code=429, detail="尝试过于频繁，请稍后再试")
    normalized = (payload.code or "").strip().upper()
    if normalized.startswith("CAMP-"):
        try:
            enrollment, _ = redeem_camp_code(
                db,
                user,
                normalized,
                slug=None,
                client_platform=detect_client_platform(request),
            )
        except CampRedeemError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        quota = ensure_quota(db, user.openid)
        return RedeemResponse(
            balance_seconds=quota.balance_seconds,
            added_seconds=0,
            camp_slug=enrollment.camp_slug,
        )
    try:
        quota, added = redeem_code(db, user.openid, payload.code)
    except RedeemError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return RedeemResponse(balance_seconds=quota.balance_seconds, added_seconds=added)
