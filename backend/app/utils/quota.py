"""对话额度服务：懒发放、兑换、结算与对账差额修正（design.md §4）。

约束（realtime-conversation spec）：不记录上游响应体/密钥，失败只记状态码或异常类型；
浏览器计时器不作为计费依据——服务端核实的 call_duration_secs 才是权威。
"""
import logging
from datetime import datetime, timezone
from typing import Optional

import httpx
from sqlalchemy.orm import Session, sessionmaker

from app.config import get_settings
from app.models.quota import ConversationSession, QuotaTransaction, RedeemCode, UserQuota
from app.utils.activity import is_active_conversation_session
from app.utils.provider import get_setting

logger = logging.getLogger("easyspeak.quota")
_CONVERSATION_DETAIL_PATH = "/v1/convai/conversations/"


class _PrivateConversationDetailFilter(logging.Filter):
    def filter(self, record):
        # HTTPX normally logs the full URL at INFO, including the bound vendor ID.
        return _CONVERSATION_DETAIL_PATH not in record.getMessage()


logging.getLogger("httpx").addFilter(_PrivateConversationDetailFilter())

# 客户端上报时长的 clamp 上限：Agent 云端 600s 封顶，留 60s 余量兜住计时误差
CLIENT_DURATION_CLAMP = (0, 660)

GIFT_MINUTES_KEY = "conversation_gift_minutes"
MAX_ADMIN_ADJUST_SECONDS = 600_000  # 10000 分钟上限


class RedeemError(ValueError):
    """兑换失败（信息可直接展示给用户；不区分「不存在」与「已使用」以防探测）。"""


class QuotaAdjustError(ValueError):
    """管理员调额校验失败（直接返回给前端展示）。"""


class SessionNotFound(Exception):
    """conversation_id 不存在或不属于当前用户（路由层统一映射 403）。"""


def get_gift_minutes(db: Optional[Session]) -> int:
    """赠送分钟数：DB 设置 conversation_gift_minutes > env/默认 CONVERSATION_GIFT_MINUTES。"""
    raw = get_setting(db, GIFT_MINUTES_KEY)
    if raw:
        try:
            minutes = int(str(raw).strip())
            if minutes >= 0:
                return minutes
        except ValueError:
            pass
    return get_settings().CONVERSATION_GIFT_MINUTES


def _quota_insert_stmt(db: Session, openid: str, gift_seconds: int):
    """方言相关的 INSERT ... ON CONFLICT DO NOTHING（PostgreSQL 与 SQLite 均支持）。"""
    dialect = db.get_bind().dialect.name
    values = {
        "openid": openid,
        "balance_seconds": gift_seconds,
        "gifted_seconds": gift_seconds,
        "consumed_seconds": 0,
    }
    if dialect == "postgresql":
        from sqlalchemy.dialects.postgresql import insert as dialect_insert
    elif dialect == "sqlite":
        from sqlalchemy.dialects.sqlite import insert as dialect_insert
    else:
        return None
    return dialect_insert(UserQuota).values(**values).on_conflict_do_nothing(index_elements=["openid"])


def ensure_quota(db: Session, openid: str, *, commit: bool = True) -> UserQuota:
    """懒初始化额度账户：首次触达发放赠送额度并写 grant 流水，重复触达幂等。

    ``commit=False`` lets a larger transaction (learning reward) include the
    lazy grant without committing before its own writes are complete.
    """
    quota = db.query(UserQuota).filter(UserQuota.openid == openid).first()
    if quota:
        return quota

    gift_minutes = get_gift_minutes(db)
    gift_seconds = gift_minutes * 60
    stmt = _quota_insert_stmt(db, openid, gift_seconds)
    if stmt is not None:
        # 并发首访靠 ON CONFLICT DO NOTHING 防重：rowcount==1 说明本请求完成插入
        inserted = db.execute(stmt).rowcount == 1
    else:
        db.add(UserQuota(openid=openid, balance_seconds=gift_seconds,
                         gifted_seconds=gift_seconds, consumed_seconds=0))
        inserted = True
    if inserted:
        db.add(QuotaTransaction(
            openid=openid, kind="grant", amount_seconds=gift_seconds,
            balance_after=gift_seconds, note=f"内测赠送 {gift_minutes} 分钟",
        ))
    if commit:
        db.commit()
    else:
        db.flush()

    quota = db.query(UserQuota).filter(UserQuota.openid == openid).first()
    if quota is None:  # 理论上不可达：插入与冲突双方都保证行存在
        db.rollback()
        raise SessionNotFound(openid)
    return quota


def redeem_code(db: Session, openid: str, raw_code: str) -> tuple[UserQuota, int]:
    """兑换码入账：有效码加余额、标记 used_by/used_at、写 redeem 流水。失败抛 RedeemError。

    并发：先建好额度账户（ensure_quota 内含 commit），再对码行加 FOR UPDATE 行锁，
    避免同码并发请求都读到 used_by IS NULL 而重复入账（与 publication/achievements 同一锁模式；
    SQLite 测试忽略 FOR UPDATE，PostgreSQL 生产串行化同码兑换）。
    """
    code = (raw_code or "").strip().upper()
    quota = ensure_quota(db, openid)
    row = (
        db.query(RedeemCode)
        .filter(RedeemCode.code == code)
        .with_for_update()
        .first()
    )
    if row is None or row.used_by:
        # 统一文案，防止枚举探测哪些码存在
        raise RedeemError("兑换码无效或已被使用")

    added = (row.minutes or 0) * 60
    row.used_by = openid
    row.used_at = datetime.now(timezone.utc)
    quota.balance_seconds += added
    quota.gifted_seconds += added
    db.add(QuotaTransaction(
        openid=openid, kind="redeem", amount_seconds=added,
        balance_after=quota.balance_seconds,
        note=f"兑换码批次 {row.batch}" if row.batch else "兑换码",
    ))
    db.commit()
    db.refresh(quota)
    return quota, added


def _format_seconds_zh(seconds: int) -> str:
    minutes, rem = divmod(abs(seconds), 60)
    if rem == 0:
        return f"{minutes} 分钟"
    return f"{minutes} 分 {rem} 秒"


def admin_adjust_quota(
    db: Session,
    openid: str,
    *,
    mode: str,
    seconds: int,
    note: Optional[str] = None,
) -> dict:
    """管理员直接增减或设置用户 AI 对话额度，并写 admin_adjust 流水。

    对于尚未触发懒赠送的用户，不调用 ensure_quota，避免额外叠加 15 分钟新手赠送；
    若校验失败，先 rollback 再抛错，防止残留 0 余额行吞掉未来的新手懒赠送。
    """
    if mode not in ("delta", "set"):
        raise QuotaAdjustError("不支持的调整方式")
    if isinstance(seconds, bool) or not isinstance(seconds, int):
        raise QuotaAdjustError("调整时长必须是整数秒")
    if mode == "set" and (seconds < 0 or seconds > MAX_ADMIN_ADJUST_SECONDS):
        raise QuotaAdjustError("目标余额须在 0 到 10000 分钟之间")
    if mode == "delta" and (seconds == 0 or abs(seconds) > MAX_ADMIN_ADJUST_SECONDS):
        raise QuotaAdjustError("调整时长不能为 0，且单次不超过 10000 分钟")

    stmt = _quota_insert_stmt(db, openid, 0)
    if stmt is not None:
        db.execute(stmt)
    elif db.query(UserQuota).filter(UserQuota.openid == openid).first() is None:
        db.add(UserQuota(
            openid=openid,
            balance_seconds=0,
            gifted_seconds=0,
            consumed_seconds=0,
        ))
    db.flush()

    from app.utils.conversation_sessions import lock_quota
    quota = lock_quota(db, openid)

    old_balance = quota.balance_seconds
    new_balance = old_balance + seconds if mode == "delta" else seconds
    diff = new_balance - old_balance

    if new_balance < 0:
        db.rollback()
        raise QuotaAdjustError(
            f"扣减超出当前余额（当前 {old_balance // 60} 分 {old_balance % 60} 秒）"
        )
    if new_balance > MAX_ADMIN_ADJUST_SECONDS:
        db.rollback()
        raise QuotaAdjustError("调整后的余额超出允许上限（10000 分钟）")
    if diff == 0:
        db.rollback()
        raise QuotaAdjustError("调整后的余额与当前一致，无需变更")

    quota.balance_seconds = new_balance
    if diff > 0:
        quota.gifted_seconds += diff

    cleaned = " ".join((note or "").split())[:200]
    if cleaned:
        final_note = cleaned if cleaned.startswith("管理员") else f"管理员调整：{cleaned}"
    elif mode == "delta":
        sign = "+" if diff > 0 else "-"
        final_note = f"管理员调整：{sign}{_format_seconds_zh(abs(diff))}"
    else:
        final_note = f"管理员设置余额：{_format_seconds_zh(old_balance)} → {_format_seconds_zh(new_balance)}"

    txn = QuotaTransaction(
        openid=openid,
        kind="admin_adjust",
        amount_seconds=diff,
        balance_after=new_balance,
        note=final_note,
    )
    db.add(txn)
    db.flush()
    db.commit()
    db.refresh(quota)
    return {
        "previous_balance_seconds": old_balance,
        "delta_seconds": diff,
        "balance_seconds": quota.balance_seconds,
        "gifted_seconds": quota.gifted_seconds,
        "transaction_id": txn.id,
    }


class TranscriptAccessUnavailable(Exception):
    def __init__(self, status: int):
        self.status = status


async def fetch_conversation_detail(api_base: str, api_key: str, conversation_id: str, *,
                                    transcript: bool = False) -> Optional[dict]:
    """GET /v1/convai/conversations/{id} 取权威用量；失败/未就绪返回 None（只记状态或类型）。"""
    from urllib.parse import quote
    if not conversation_id or conversation_id in (".", ".."):
        return None
    url = f"{api_base.rstrip('/')}{_CONVERSATION_DETAIL_PATH}{quote(conversation_id, safe='')}"
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            response = await client.get(url, headers={"xi-api-key": api_key})
            response.raise_for_status()
            data = response.json()
    except httpx.HTTPStatusError as exc:
        logger.warning("ElevenLabs conversation detail failed: status=%s", exc.response.status_code)
        if transcript and exc.response.status_code in (401, 403, 404):
            raise TranscriptAccessUnavailable(exc.response.status_code) from exc
        return None
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning("ElevenLabs conversation detail failed: %s", type(exc).__name__)
        return None
    return data if isinstance(data, dict) else None


def parse_server_duration(data: Optional[dict]) -> Optional[int]:
    """从会话详情取 call_duration_secs（秒，取整）；缺失/非法返回 None。"""
    if not isinstance(data, dict):
        return None
    value = data.get("call_duration_secs")
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value < 0:
        return None
    return int(round(value))


def net_deducted_seconds(db: Session, openid: str, conversation_id: str) -> int:
    """该会话已净扣减的秒数（consume + adjust 流水求和取反）。"""
    rows = (
        db.query(QuotaTransaction.amount_seconds)
        .filter(
            QuotaTransaction.openid == openid,
            QuotaTransaction.conversation_id == conversation_id,
            QuotaTransaction.kind.in_(["consume", "adjust"]),
        )
        .all()
    )
    return -sum(row[0] for row in rows)


def apply_deduction(db: Session, quota: UserQuota, seconds: int, kind: str,
                    conversation_id: Optional[str], verified: Optional[bool],
                    note: Optional[str] = None) -> int:
    """扣减 seconds（余额 clamp 到 0，超出部分记入流水 note），写流水；调用方 commit。"""
    deduct = max(0, min(seconds, quota.balance_seconds))
    quota.balance_seconds -= deduct
    quota.consumed_seconds += deduct
    if seconds > deduct:
        extra = f"超出余额 {seconds - deduct} 秒未扣"
        note = f"{note}；{extra}" if note else extra
    db.add(QuotaTransaction(
        openid=quota.openid, kind=kind, amount_seconds=-deduct,
        balance_after=quota.balance_seconds, conversation_id=conversation_id,
        verified=verified, note=note,
    ))
    return deduct


def apply_adjustment(db: Session, quota: UserQuota, diff_seconds: int,
                     conversation_id: Optional[str], note: str) -> int:
    """对账差额修正（多退少补）：diff>0 补扣（clamp 到余额），diff<0 退还（clamp 到已消耗）。

    返回实际变更秒数（正=补扣，负=退还）；写 adjust 流水，调用方 commit。
    """
    if diff_seconds == 0:
        return 0
    if diff_seconds > 0:
        actual = min(diff_seconds, quota.balance_seconds)
        quota.balance_seconds -= actual
        quota.consumed_seconds += actual
    else:
        actual = max(diff_seconds, -quota.consumed_seconds)
        quota.balance_seconds -= actual  # actual 为负 → 余额回补
        quota.consumed_seconds += actual
    if actual == 0:
        return 0
    db.add(QuotaTransaction(
        openid=quota.openid, kind="adjust", amount_seconds=-actual,
        balance_after=quota.balance_seconds, conversation_id=conversation_id,
        verified=True, note=note,
    ))
    return actual


def _clamp_client_duration(value: Optional[int]) -> Optional[int]:
    if value is None:
        return None
    low, high = CLIENT_DURATION_CLAMP
    return max(low, min(int(value), high))


async def settle_session(db: Session, openid: str, conversation_id: str,
                         client_duration_seconds: Optional[int],
                         *, api_base: str, api_key: str) -> dict:
    """结算一次会话（幂等）：服务端权威时长 > 客户端暂扣 > 保持 pending 等对账。

    返回 {consumed_seconds, verified, balance_seconds}。conversation_id 不存在或
    不属于该用户时抛 SessionNotFound（路由层映射 403，不区分两者防探测）。
    """
    session = (
        db.query(ConversationSession)
        .filter(ConversationSession.conversation_id == conversation_id)
        .first()
    )
    if session is None or session.openid != openid:
        raise SessionNotFound(conversation_id)

    if session.status == "settled":
        quota = ensure_quota(db, openid)
        return {"consumed_seconds": net_deducted_seconds(db, openid, conversation_id),
                "verified": True, "balance_seconds": quota.balance_seconds}

    if session.provider != "elevenlabs":
        from app.utils.conversation_sessions import now, session_result
        session.stop_requested_at = now()
        db.commit()
        return session_result(db, session)

    # Network work precedes the database write lock; re-read all accounting under it.
    detail = await fetch_conversation_detail(api_base, api_key, conversation_id)
    if (session.transcript_status in ("pending", "failed", "unavailable")
            and session.provider_session_id == conversation_id):
        from app.utils.conversation_transcripts import queue_elevenlabs_snapshot
        queue_elevenlabs_snapshot(sessionmaker(bind=db.get_bind()), session.session_id, openid,
                                  conversation_id, session.provider_model, detail)
    server_duration = parse_server_duration(detail)
    from app.utils.conversation_sessions import lock_quota, release_lease
    ensure_quota(db, openid)
    quota = lock_quota(db, openid)
    db.refresh(session)
    client_duration = _clamp_client_duration(client_duration_seconds)
    if client_duration is not None:
        session.client_duration_seconds = client_duration
    previous = net_deducted_seconds(db, openid, conversation_id)
    release_lease(db, session)
    if session.status == "settled":
        db.commit()
        return {"consumed_seconds": previous, "verified": True,
                "balance_seconds": quota.balance_seconds}

    if session.status == "settled_unverified":
        # 暂扣过的会话：只有拿到权威数据才修正（多退少补），否则维持既有结果
        if server_duration is None:
            db.commit()
            return {"consumed_seconds": previous, "verified": False,
                    "balance_seconds": quota.balance_seconds}
        adjusted = apply_adjustment(
            db, quota, server_duration - previous, conversation_id,
            note=f"对账修正：暂扣 {previous}s → 权威 {server_duration}s",
        )
        _mark_settled(session, server_duration, detail)
        should_sync_activity = is_active_conversation_session(session)
        balance = quota.balance_seconds
        db.commit()
        if should_sync_activity:
            from app.utils.achievements import safe_sync_user_activity_by_openid

            safe_sync_user_activity_by_openid(db, openid)
        return {"consumed_seconds": previous + adjusted, "verified": True,
                "balance_seconds": balance}

    # pending：三分支结算
    if server_duration is not None:
        consumed = apply_deduction(db, quota, server_duration, "consume",
                                   conversation_id, verified=True)
        _mark_settled(session, server_duration, detail)
    elif client_duration is not None:
        consumed = apply_deduction(db, quota, client_duration, "consume",
                                   conversation_id, verified=False,
                                   note="服务端数据未就绪，按客户端上报暂扣")
        session.server_duration_seconds = None
        session.status = "settled_unverified"
        session.duration_source = "client_unverified"
        session.settled_at = datetime.now(timezone.utc)
    else:
        # 两边都没有时长：保持 pending 不扣，等对账脚本兜底
        db.commit()
        return {"consumed_seconds": 0, "verified": False,
                "balance_seconds": quota.balance_seconds}

    should_sync_activity = is_active_conversation_session(session)
    verified = session.status == "settled"
    db.commit()
    db.refresh(quota)
    balance = quota.balance_seconds
    if should_sync_activity:
        from app.utils.achievements import safe_sync_user_activity_by_openid

        safe_sync_user_activity_by_openid(db, openid)
    return {"consumed_seconds": consumed,
            "verified": verified,
            "balance_seconds": balance}


def _mark_settled(session: ConversationSession, server_duration: int,
                  detail: Optional[dict]) -> None:
    """把权威时长/费用写回会话行并置为 settled（不 commit）。"""
    session.server_duration_seconds = server_duration
    session.duration_source = "provider_reported"
    if isinstance(detail, dict):
        cost = detail.get("cost")
        if isinstance(cost, (int, float)) and not isinstance(cost, bool):
            session.credits_cost = int(cost)
        fiat = detail.get("cost_fiat")
        if isinstance(fiat, (int, float)) and not isinstance(fiat, bool):
            session.cost_fiat = float(fiat)
    session.status = "settled"
    session.settled_at = datetime.now(timezone.utc)
