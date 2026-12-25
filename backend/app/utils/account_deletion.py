"""Shared account deletion feedback validation, snapshot capture, FK-safe purge, and analytics."""
from collections import Counter
from datetime import datetime, timedelta, timezone
import hashlib
import json
from typing import Optional

from sqlalchemy import and_, func, or_
from sqlalchemy.orm import Session

from app.models.account_deletion import AccountDeletionRecord
from app.models.camp import (
    CampAttempt,
    CampDayProgress,
    CampEnrollment,
    CampOrder,
    CampRedeemCode,
    CampRoleplaySession,
)
from app.models.checkin import LearningCheckIn
from app.models.conversation_experience import (
    ConversationRecap,
    ConversationTranslation,
    UserConversationPreference,
)
from app.models.email_otp import EmailOtp
from app.models.favorite import Favorite, FavoriteSentence
from app.models.learn_session import LearnSession, LearnSessionDraft
from app.models.learning_funnel import LearningFunnelEvent
from app.models.memory import (
    MemoryActivityReceipt,
    MemoryAssessment,
    MemoryEvent,
    MemoryState,
)
from app.models.memory_activity import MemoryActivity, MemoryActivityAnswer
from app.models.quiz import QuizRecord
from app.models.quota import (
    ConversationSession,
    ConversationStartAttempt,
    QuotaTransaction,
    RedeemCode,
    UserQuota,
)
from app.models.review_log import ReviewLog
from app.models.speaking import SpeakingAttempt, SpeakingSession
from app.models.user import (
    User,
    UserAchievement,
    UserNotificationLog,
    UserProgress,
    UserPushToken,
)
from app.utils.activity import (
    _as_utc_datetime,
    _shanghai_date,
    activity_snapshot,
    conversation_active_filter,
)
from app.utils.client_platform import normalize_platform
from app.utils.memory_projection import memory_enabled
from app.utils.user_identity import identity_from_openid

DELETION_REASON_OPTIONS: tuple[tuple[str, str], ...] = (
    ("not_enough_time", "没时间坚持学习"),
    ("difficulty_mismatch", "内容难度不太合适"),
    ("ai_voice_experience", "AI 对话/口语体验不佳"),
    ("quota_or_cost", "AI 对话时长或额度不够用"),
    ("found_alternative", "换用其他学习工具了"),
    ("bugs_or_stability", "遇到卡顿或功能异常"),
    ("privacy_or_multi_account", "隐私考虑/切换其他账号"),
    ("other", "其他原因"),
)
DELETION_REASON_LABELS: dict[str, str] = dict(DELETION_REASON_OPTIONS)
MAX_DELETION_COMMENT_LEN = 500


def compute_account_hash(openid: str, email: Optional[str] = None) -> str:
    """Compute a stable one-way identifier so re-registration can be detected without raw PII."""
    clean_email = (email or "").strip().lower()
    canonical = f"email:{clean_email}" if clean_email else openid
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def normalize_deletion_feedback(
    reasons: Optional[list[str]],
    comment: Optional[str],
) -> tuple[list[str], Optional[str]]:
    """Validate and deduplicate optional deletion feedback reasons and comment."""
    deduped: list[str] = []
    seen: set[str] = set()
    for raw in reasons or []:
        key = str(raw).strip()
        if not key:
            continue
        if key not in DELETION_REASON_LABELS:
            raise ValueError("包含不支持的注销原因选项")
        if key not in seen:
            seen.add(key)
            deduped.append(key)

    clean_comment = (comment or "").strip() or None
    if clean_comment is not None and len(clean_comment) > MAX_DELETION_COMMENT_LEN:
        raise ValueError(f"补充说明最多 {MAX_DELETION_COMMENT_LEN} 字")
    return deduped, clean_comment


def parse_deletion_reasons(raw: Optional[str]) -> list[str]:
    """Safely parse persisted JSON reason key arrays."""
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
    except (TypeError, ValueError):
        return []
    if not isinstance(parsed, list):
        return []
    return [item for item in parsed if isinstance(item, str) and item in DELETION_REASON_LABELS]


def has_live_conversation_lock(
    db: Session,
    openid: str,
    now_naive: Optional[datetime] = None,
) -> bool:
    """Return True when the user has an active AI conversation lease, transport, or fresh start."""
    stamp = now_naive if now_naive is not None else datetime.utcnow()
    quota = db.query(UserQuota).filter(UserQuota.openid == openid).first()
    live_lease = bool(
        quota
        and quota.active_session_id
        and quota.active_session_expires_at
        and quota.active_session_expires_at > stamp
    )
    if live_lease:
        return True

    live_transport = (
        db.query(ConversationSession.id)
        .filter(
            ConversationSession.openid == openid,
            ConversationSession.ended_at.is_(None),
            or_(
                ConversationSession.transport_expires_at > stamp,
                and_(
                    ConversationSession.ticket_consumed_at.is_(None),
                    ConversationSession.ticket_expires_at > stamp,
                ),
            ),
        )
        .first()
    )
    if live_transport is not None:
        return True

    pending_start = (
        db.query(ConversationStartAttempt.openid)
        .filter(
            ConversationStartAttempt.openid == openid,
            ConversationStartAttempt.cancelled_at.is_(None),
            ConversationStartAttempt.session_id.is_(None),
            ConversationStartAttempt.created_at >= stamp - timedelta(seconds=60),
        )
        .first()
    )
    return pending_start is not None


def _max_utc_naive(candidates: list[Optional[datetime]]) -> Optional[datetime]:
    best: Optional[datetime] = None
    for ts in candidates:
        if ts is None:
            continue
        utc_ts = _as_utc_datetime(ts).replace(tzinfo=None)
        if best is None or utc_ts > best:
            best = utc_ts
    return best


def build_account_deletion_record(
    db: Session,
    user: User,
    *,
    reasons: list[str],
    comment: Optional[str],
    delete_platform: Optional[str],
    now_utc: datetime,
) -> AccountDeletionRecord:
    """Capture an anonymized/masked operational snapshot immediately before purging user data."""
    identity = identity_from_openid(user.openid, email=user.email)
    now_utc_aware = _as_utc_datetime(now_utc)
    now_naive = now_utc_aware.replace(tzinfo=None)
    snap = activity_snapshot(user.openid, db, now_utc_aware)

    if memory_enabled(db):
        learned_items = int(
            db.query(func.count(MemoryState.id))
            .filter(MemoryState.openid == user.openid)
            .scalar()
            or 0
        )
    else:
        learned_items = int(
            db.query(func.count(UserProgress.id))
            .filter(UserProgress.openid == user.openid)
            .scalar()
            or 0
        )

    learn_sessions, learn_seconds, last_learn_at = (
        db.query(
            func.count(LearnSession.id),
            func.coalesce(func.sum(LearnSession.duration_seconds), 0),
            func.max(LearnSession.created_at),
        )
        .filter(LearnSession.openid == user.openid)
        .one()
    )
    quiz_answers, last_quiz_at = (
        db.query(func.count(QuizRecord.id), func.max(QuizRecord.answered_at))
        .filter(QuizRecord.openid == user.openid)
        .one()
    )
    review_count, last_review_at = (
        db.query(func.count(ReviewLog.id), func.max(ReviewLog.reviewed_at))
        .filter(ReviewLog.openid == user.openid)
        .one()
    )
    speaking_attempts, last_speaking_at = (
        db.query(func.count(SpeakingAttempt.id), func.max(SpeakingAttempt.created_at))
        .filter(SpeakingAttempt.openid == user.openid)
        .one()
    )
    checkin_days, last_checkin_at = (
        db.query(func.count(LearningCheckIn.id), func.max(LearningCheckIn.created_at))
        .filter(LearningCheckIn.openid == user.openid)
        .one()
    )
    conv_sessions, last_conv_started, last_conv_issued = (
        db.query(
            func.count(ConversationSession.id),
            func.max(ConversationSession.started_at),
            func.max(ConversationSession.token_issued_at),
        )
        .filter(
            ConversationSession.openid == user.openid,
            conversation_active_filter(),
        )
        .one()
    )
    quota = db.query(UserQuota).filter(UserQuota.openid == user.openid).first()
    conversation_seconds = int(quota.consumed_seconds or 0) if quota else 0
    remaining_quota_seconds = int(quota.balance_seconds or 0) if quota else 0
    camp_enrolled = (
        db.query(CampEnrollment.id).filter(CampEnrollment.openid == user.openid).first() is not None
    )

    last_active_at = _max_utc_naive([
        last_learn_at,
        last_quiz_at,
        last_review_at,
        last_speaking_at,
        last_checkin_at,
        last_conv_started or last_conv_issued,
    ])
    user_created_utc = _as_utc_datetime(user.created_at) if user.created_at is not None else None
    user_created_naive = user_created_utc.replace(tzinfo=None) if user_created_utc else None
    lifetime_days = max(0, (now_utc_aware - user_created_utc).days) if user_created_utc else 0
    total_study_days = max(int(user.total_study_days or 0), len(snap.active_dates))

    return AccountDeletionRecord(
        account_hash=compute_account_hash(user.openid, email=user.email),
        account_type=identity.account_type,
        account_label=identity.account_label,
        source="self",
        reasons_json=json.dumps(reasons, ensure_ascii=False),
        comment=comment,
        has_feedback=bool(reasons or comment),
        register_platform=normalize_platform(user.register_platform),
        delete_platform=normalize_platform(delete_platform),
        last_study_platform=normalize_platform(user.last_study_platform),
        difficulty_preference=user.difficulty_preference,
        client_native_version=user.client_native_version,
        client_ota_version=user.client_ota_version,
        user_created_at=user_created_naive,
        last_active_at=last_active_at,
        lifetime_days=lifetime_days,
        total_study_days=total_study_days,
        active_streak_days=snap.current_streak,
        checkin_days=int(checkin_days or 0),
        learned_items=learned_items,
        learn_sessions=int(learn_sessions or 0),
        learn_seconds=int(learn_seconds or 0),
        quiz_answers=int(quiz_answers or 0),
        review_count=int(review_count or 0),
        speaking_attempts=int(speaking_attempts or 0),
        conversation_sessions=int(conv_sessions or 0),
        conversation_seconds=conversation_seconds,
        remaining_quota_seconds=remaining_quota_seconds,
        camp_enrolled=camp_enrolled,
        deleted_at=now_naive,
    )


def purge_user_owned_data(db: Session, user: User) -> dict[str, int]:
    """Delete all user-owned rows in strict child-before-parent order for PostgreSQL FK safety.

    Preserves anonymized/audit tables: RedeemCode.used_at, CampRedeemCode.used_at,
    UserFeedback, UserFeedbackMessage, UserExceptionLog, and AccountDeletionRecord.
    """
    user_id = user.openid
    user_email = user.email

    # 1. Unlink camp redeem codes (keep redemption fact).
    camp_redeem_links_cleared = (
        db.query(CampRedeemCode)
        .filter(CampRedeemCode.used_by == user_id)
        .update({CampRedeemCode.used_by: None}, synchronize_session=False)
    )

    deleted_rows = 0

    # 2-3. Camp child tables -> enrollments -> orders.
    enrollment_ids = [
        row[0]
        for row in db.query(CampEnrollment.id).filter(CampEnrollment.openid == user_id).all()
    ]
    if enrollment_ids:
        for camp_child in (CampRoleplaySession, CampAttempt, CampDayProgress):
            deleted_rows += (
                db.query(camp_child)
                .filter(camp_child.enrollment_id.in_(enrollment_ids))
                .delete(synchronize_session=False)
            )
    deleted_rows += (
        db.query(CampEnrollment)
        .filter(CampEnrollment.openid == user_id)
        .delete(synchronize_session=False)
    )
    deleted_rows += (
        db.query(CampOrder)
        .filter(CampOrder.openid == user_id)
        .delete(synchronize_session=False)
    )

    # 4-5. Conversation experience tables -> start attempts -> conversation sessions.
    session_ids = [
        row[0]
        for row in db.query(ConversationSession.session_id)
        .filter(ConversationSession.openid == user_id)
        .all()
    ]
    if session_ids:
        for conv_child in (ConversationTranslation, ConversationRecap):
            deleted_rows += (
                db.query(conv_child)
                .filter(
                    or_(
                        conv_child.openid == user_id,
                        conv_child.session_id.in_(session_ids),
                    )
                )
                .delete(synchronize_session=False)
            )
    else:
        for conv_child in (ConversationTranslation, ConversationRecap):
            deleted_rows += (
                db.query(conv_child)
                .filter(conv_child.openid == user_id)
                .delete(synchronize_session=False)
            )
    for model in (UserConversationPreference, ConversationStartAttempt, ConversationSession):
        deleted_rows += (
            db.query(model)
            .filter(model.openid == user_id)
            .delete(synchronize_session=False)
        )

    # 6. Unlink AI quota redeem codes (keep redemption fact).
    redeem_links_cleared = (
        db.query(RedeemCode)
        .filter(RedeemCode.used_by == user_id)
        .update({RedeemCode.used_by: None}, synchronize_session=False)
    )

    # 7. Check-ins (FK -> quota_transactions) -> quota transactions -> quota account.
    for model in (LearningCheckIn, QuotaTransaction, UserQuota):
        deleted_rows += (
            db.query(model)
            .filter(model.openid == user_id)
            .delete(synchronize_session=False)
        )

    # 8-9. Unified memory activity answers -> activities -> events -> assessments -> receipts -> states.
    activity_pks = [
        row[0]
        for row in db.query(MemoryActivity.id).filter(MemoryActivity.openid == user_id).all()
    ]
    if activity_pks:
        deleted_rows += (
            db.query(MemoryActivityAnswer)
            .filter(MemoryActivityAnswer.activity_pk.in_(activity_pks))
            .delete(synchronize_session=False)
        )
    for model in (
        MemoryActivity,
        MemoryEvent,
        MemoryAssessment,
        MemoryActivityReceipt,
        MemoryState,
    ):
        deleted_rows += (
            db.query(model)
            .filter(model.openid == user_id)
            .delete(synchronize_session=False)
        )

    # 10. Speaking attempts (FK -> speaking_sessions) -> speaking sessions.
    for model in (SpeakingAttempt, SpeakingSession):
        deleted_rows += (
            db.query(model)
            .filter(model.openid == user_id)
            .delete(synchronize_session=False)
        )

    # 11. Core learning, favorites, notifications, achievements, and progress.
    for model in (
        Favorite,
        FavoriteSentence,
        ReviewLog,
        QuizRecord,
        LearnSessionDraft,
        LearnSession,
        LearningFunnelEvent,
        UserNotificationLog,
        UserPushToken,
        UserAchievement,
        UserProgress,
    ):
        deleted_rows += (
            db.query(model)
            .filter(model.openid == user_id)
            .delete(synchronize_session=False)
        )

    # 12. Pending email OTP rows.
    if user_email:
        deleted_rows += (
            db.query(EmailOtp)
            .filter(EmailOtp.email == user_email)
            .delete(synchronize_session=False)
        )

    # 13. Delete User directly via query DELETE to avoid ORM relationship nullification
    # and detach dirty instance (e.g. client_version/platform updates from get_current_user)
    # so commit does not emit a stale UPDATE against the deleted row.
    if user in db:
        db.expunge(user)
    deleted_rows += (
        db.query(User)
        .filter(User.openid == user_id)
        .delete(synchronize_session=False)
    )

    return {
        "deleted_rows": deleted_rows,
        "redeem_links_cleared": redeem_links_cleared,
        "camp_redeem_links_cleared": camp_redeem_links_cleared,
    }


def build_admin_deletion_summary(
    db: Session,
    *,
    now_utc: datetime,
    trend_days: int = 14,
    active_hashes: Optional[set[str]] = None,
) -> tuple[dict, list[AccountDeletionRecord], set[str]]:
    """Aggregate operational churn/deletion metrics for admin user management."""
    today = _shanghai_date(_as_utc_datetime(now_utc))
    day_7_start = today - timedelta(days=6)
    day_30_start = today - timedelta(days=29)
    trend_start = today - timedelta(days=trend_days - 1)

    rows = (
        db.query(AccountDeletionRecord)
        .filter(AccountDeletionRecord.source == "self")
        .order_by(AccountDeletionRecord.deleted_at.desc(), AccountDeletionRecord.id.desc())
        .all()
    )
    if active_hashes is None:
        active_hashes = {
            compute_account_hash(openid, email=email)
            for openid, email in db.query(User.openid, User.email).all()
        }

    total_deleted = len(rows)
    deleted_today = 0
    deleted_7d = 0
    deleted_30d = 0
    with_feedback_count = 0
    same_day_count = 0
    re_registered_count = 0
    no_reason_count = 0
    lifetime_sum = 0

    reason_counter: Counter[str] = Counter()
    lifetime_buckets = {"same_day": 0, "d1_7": 0, "d8_30": 0, "d30_plus": 0}
    platform_counts = {"ios": 0, "android": 0, "web": 0, "wechat": 0, "unknown": 0}
    daily_counts: Counter = Counter()

    for record in rows:
        del_utc = _as_utc_datetime(record.deleted_at) if record.deleted_at is not None else _as_utc_datetime(now_utc)
        del_day = _shanghai_date(del_utc)
        if del_day == today:
            deleted_today += 1
        if day_7_start <= del_day <= today:
            deleted_7d += 1
        if day_30_start <= del_day <= today:
            deleted_30d += 1
        if trend_start <= del_day <= today:
            daily_counts[del_day] += 1

        if record.has_feedback:
            with_feedback_count += 1
        if record.account_hash in active_hashes:
            re_registered_count += 1

        life = max(0, int(record.lifetime_days or 0))
        lifetime_sum += life
        if life == 0:
            same_day_count += 1
            lifetime_buckets["same_day"] += 1
        elif life <= 7:
            lifetime_buckets["d1_7"] += 1
        elif life <= 30:
            lifetime_buckets["d8_30"] += 1
        else:
            lifetime_buckets["d30_plus"] += 1

        plat = normalize_platform(record.delete_platform or record.register_platform)
        if plat in platform_counts:
            platform_counts[plat] += 1
        else:
            platform_counts["unknown"] += 1

        reasons = parse_deletion_reasons(record.reasons_json)
        if not reasons:
            no_reason_count += 1
        else:
            for key in reasons:
                reason_counter[key] += 1

    reason_counts = [
        {
            "key": key,
            "label": label,
            "count": reason_counter[key],
            "share": round(reason_counter[key] / total_deleted * 100) if total_deleted > 0 else 0,
        }
        for key, label in DELETION_REASON_OPTIONS
    ]
    canonical_order = {key: idx for idx, (key, _) in enumerate(DELETION_REASON_OPTIONS)}
    reason_counts.sort(key=lambda item: (-item["count"], canonical_order[item["key"]]))

    daily_trend = [
        {
            "date": (today - timedelta(days=offset)).isoformat(),
            "deleted_count": daily_counts[today - timedelta(days=offset)],
        }
        for offset in range(trend_days - 1, -1, -1)
    ]

    summary = {
        "total_deleted": total_deleted,
        "deleted_today": deleted_today,
        "deleted_7d": deleted_7d,
        "deleted_30d": deleted_30d,
        "with_feedback_count": with_feedback_count,
        "feedback_rate": round(with_feedback_count / total_deleted * 100) if total_deleted > 0 else 0,
        "same_day_count": same_day_count,
        "avg_lifetime_days": round(lifetime_sum / total_deleted, 1) if total_deleted > 0 else 0.0,
        "re_registered_count": re_registered_count,
        "no_reason_count": no_reason_count,
        "reason_counts": reason_counts,
        "lifetime_buckets": lifetime_buckets,
        "platform_counts": platform_counts,
        "daily_trend": daily_trend,
    }
    return summary, rows, active_hashes
