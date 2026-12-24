"""Learning funnel ingestion validation and admin summary/journey helpers."""
import json
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from typing import Any, Optional

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy import func

from app.models.camp import (
    CampAttempt,
    CampDayProgress,
    CampEnrollment,
    CampRoleplaySession,
)
from app.models.checkin import LearningCheckIn
from app.models.learn_session import LearnSession
from app.models.learning_funnel import LearningFunnelEvent
from app.models.quiz import QuizRecord
from app.models.quota import ConversationSession
from app.models.review_log import ReviewLog
from app.models.speaking import SpeakingAttempt
from app.models.user import User
from app.models.user_exception import UserExceptionLog
from app.schemas.learning_funnel import (
    AdminFunnelDailyPoint,
    AdminFunnelDropoff,
    AdminFunnelStep,
    AdminFunnelSummary,
    AdminJourneyProblem,
    AdminJourneyStop,
    AdminJourneyTimelineItem,
    AdminUserLearningJourney,
    FunnelEventIn,
)
from app.utils.activity import (
    _as_utc_datetime,
    _shanghai_date,
    _shanghai_day_range,
    camp_progress_active_filter,
    camp_roleplay_active_filter,
    conversation_active_filter,
    conversation_activity_ts_col,
    shanghai_today,
    utc_iso,
)
from app.utils.publication import study_business_date
from app.utils.user_exceptions import retention_cutoff

FUNNEL_EVENTS = {
    "onboarding_viewed",
    "onboarding_completed",
    "home_viewed",
    "lesson_started",
    "phase_entered",
    "lesson_backgrounded",
    "lesson_exited",
    "lesson_completed",
    "trial_offered",
    "trial_started",
    "trial_skipped",
    "trial_completed",
    "camp_ad_viewed",
    "camp_ad_clicked",
    "camp_ad_dismissed",
    "camp_landing_viewed",
    "camp_enroll_clicked",
    "camp_redeem_submitted",
    "camp_onboarding_step",
    "camp_day_opened",
    "camp_step_entered",
    "camp_step_completed",
    "camp_lesson_exited",
    "camp_card_shared",
    "camp_phrasebook_viewed",
    "camp_report_viewed",
}

ALLOWED_METADATA_KEYS = {
    "resumed",
    "mode",
    "duration_sec",
    "checked_in",
    "elapsed_sec",
    "step",
    "difficulty",
    "reason",
    "camp",
    "day",
    "camp_step",
    "channel",
    "source",
    "input_mode",
}
ALLOWED_MODES = {"today", "history", "practice"}
REVIEW_SESSION_GAP = timedelta(minutes=15)


def sanitize_funnel_metadata(raw: Optional[dict[str, Any]]) -> dict[str, Any]:
    if not isinstance(raw, dict):
        return {}
    clean: dict[str, Any] = {}
    for key, value in raw.items():
        if key not in ALLOWED_METADATA_KEYS:
            continue
        if isinstance(value, bool):
            clean[key] = value
        elif isinstance(value, int):
            clean[key] = value
        elif isinstance(value, str):
            text = value.replace("\r", " ").replace("\n", " ").strip()
            if not text:
                continue
            if key == "mode" and text not in ALLOWED_MODES:
                continue
            clean[key] = text[:40]
    return clean


def resolve_occurred_at(occurred_at_ms: Optional[int], now_utc: datetime) -> datetime:
    if occurred_at_ms is None:
        return now_utc
    try:
        candidate = datetime.fromtimestamp(occurred_at_ms / 1000.0, tz=timezone.utc)
    except (OverflowError, OSError, ValueError):
        return now_utc
    if now_utc - timedelta(days=7) <= candidate <= now_utc + timedelta(minutes=5):
        return candidate
    return now_utc


def ingest_funnel_events(db: Session, openid: str, events: list[FunnelEventIn]) -> int:
    if not events:
        return 0
    now_utc = datetime.now(timezone.utc)
    now_naive = now_utc.replace(tzinfo=None)

    seen_in_batch: set[str] = set()
    candidates: list[dict[str, Any]] = []
    for item in events:
        eid = item.event_id.strip()[:64]
        if not eid or eid in seen_in_batch:
            continue
        seen_in_batch.add(eid)
        occurred = resolve_occurred_at(item.occurred_at_ms, now_utc)
        biz_date = study_business_date(occurred)
        meta = sanitize_funnel_metadata(item.metadata)
        candidates.append({
            "event_id": eid,
            "openid": openid,
            "event": item.event,
            "business_date": biz_date,
            "occurred_at": occurred.replace(tzinfo=None),
            "received_at": now_naive,
            "attempt_key": item.attempt_key.strip()[:64] if item.attempt_key else None,
            "content_id": item.content_id,
            "learn_type": item.learn_type,
            "phase": item.phase,
            "item_index": item.item_index,
            "item_total": item.item_total,
            "metadata_json": json.dumps(meta, ensure_ascii=False, separators=(",", ":")) if meta else None,
        })

    if not candidates:
        return 0

    existing_ids = {
        eid for (eid,) in db.query(LearningFunnelEvent.event_id).filter(
            LearningFunnelEvent.event_id.in_([c["event_id"] for c in candidates]),
        ).all()
    }
    fresh = [c for c in candidates if c["event_id"] not in existing_ids]
    if not fresh:
        return 0

    try:
        db.add_all(LearningFunnelEvent(**row) for row in fresh)
        db.commit()
        return len(fresh)
    except IntegrityError:
        db.rollback()
        inserted = 0
        for row in fresh:
            try:
                db.add(LearningFunnelEvent(**row))
                db.commit()
                inserted += 1
            except IntegrityError:
                db.rollback()
        return inserted


def _parse_json(raw: Optional[str]) -> dict[str, Any]:
    if not raw:
        return {}
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, dict) else {}
    except (TypeError, ValueError):
        return {}


def _dropoff_position(phase: Optional[str], item_index: Optional[int], base_total: int) -> str:
    if item_index is None:
        return "未知位置"
    pos = item_index + 1
    if phase == "quiz":
        if base_total > 0 and item_index >= base_total * 2:
            return "重试"
        if pos <= 5:
            return "1-5"
        if pos <= 10:
            return "6-10"
        if pos <= 15:
            return "11-15"
        return "16-20" if pos <= 20 else "20+"
    if pos <= 3:
        return "1-3"
    if pos <= 6:
        return "4-6"
    return "7-10" if pos <= 10 else "10+"


def _compute_step_counts(
    target_openids: Optional[set[str]],
    funnel_rows: list[LearningFunnelEvent],
    learn_rows: list[LearnSession],
    checkin_rows: list[LearningCheckIn],
    all_study_days: dict[str, set[date]],
    window_start_day: date,
) -> dict[str, int]:
    home_users: set[str] = set()
    started_users: set[str] = set()
    quiz_users: set[str] = set()
    recall_users: set[str] = set()
    completed_users: set[str] = set()
    checkin_users: set[str] = set()

    for ev in funnel_rows:
        if target_openids is not None and ev.openid not in target_openids:
            continue
        meta = _parse_json(ev.metadata_json)
        if ev.event == "home_viewed":
            home_users.add(ev.openid)
        elif ev.event == "lesson_started" and ev.learn_type == "phrase" and meta.get("mode", "today") == "today":
            started_users.add(ev.openid)
        elif ev.learn_type == "phrase" or ev.learn_type is None:
            if ev.event == "phase_entered" and ev.phase == "quiz":
                quiz_users.add(ev.openid)
            elif ev.event == "phase_entered" and ev.phase == "recall":
                quiz_users.add(ev.openid)
                recall_users.add(ev.openid)
            elif ev.event in ("lesson_exited", "lesson_backgrounded"):
                if ev.phase == "quiz":
                    quiz_users.add(ev.openid)
                elif ev.phase == "recall":
                    quiz_users.add(ev.openid)
                    recall_users.add(ev.openid)
            elif ev.event == "lesson_completed" and ev.learn_type == "phrase":
                completed_users.add(ev.openid)

    for ls in learn_rows:
        if target_openids is not None and ls.openid not in target_openids:
            continue
        if ls.learn_type == "phrase":
            completed_users.add(ls.openid)

    for ci in checkin_rows:
        if target_openids is not None and ci.openid not in target_openids:
            continue
        checkin_users.add(ci.openid)

    retained_users: set[str] = set()
    candidate_openids = target_openids if target_openids is not None else set(all_study_days.keys())
    for oid in candidate_openids:
        days_for_user = all_study_days.get(oid)
        if not days_for_user:
            continue
        if target_openids is None:
            window_days = [d for d in days_for_user if d >= window_start_day]
            if not window_days:
                continue
            first_day = min(window_days)
        else:
            first_day = min(days_for_user)
        if (first_day + timedelta(days=1)) in days_for_user:
            retained_users.add(oid)

    return {
        "home_viewed": len(home_users),
        "lesson_started": len(started_users),
        "entered_quiz": len(quiz_users),
        "entered_recall": len(recall_users),
        "lesson_completed": len(completed_users),
        "checked_in": len(checkin_users),
        "d1_retained": len(retained_users),
    }


def build_funnel_summary(db: Session, days: int) -> AdminFunnelSummary:
    today = shanghai_today()
    start_day = today - timedelta(days=days - 1)
    start_utc, _ = _shanghai_day_range(start_day)
    _, end_utc = _shanghai_day_range(today)
    start_naive = start_utc.replace(tzinfo=None)
    end_naive = end_utc.replace(tzinfo=None)

    earliest = db.query(func.min(LearningFunnelEvent.occurred_at)).scalar()
    tracking_since = _shanghai_date(earliest).isoformat() if earliest else None

    all_users = db.query(User.openid, User.created_at, User.onboarding_completed_at).all()
    cohort_openids: set[str] = set()
    cohort_onboarded = 0
    for openid, created_at, onboarding_completed_at in all_users:
        if created_at is None:
            continue
        created_utc = _as_utc_datetime(created_at)
        if start_utc <= created_utc < end_utc:
            cohort_openids.add(openid)
            if onboarding_completed_at is not None:
                cohort_onboarded += 1

    funnel_rows = (
        db.query(LearningFunnelEvent)
        .filter(
            LearningFunnelEvent.business_date >= start_day,
            LearningFunnelEvent.business_date <= today,
        )
        .order_by(LearningFunnelEvent.occurred_at.asc(), LearningFunnelEvent.id.asc())
        .all()
    )
    learn_rows = (
        db.query(LearnSession)
        .filter(LearnSession.created_at >= start_naive, LearnSession.created_at < end_naive)
        .all()
    )
    checkin_rows = (
        db.query(LearningCheckIn)
        .filter(LearningCheckIn.local_date >= start_day, LearningCheckIn.local_date <= today)
        .all()
    )

    # Full study days per user for accurate D+1 calculation across window boundaries.
    all_study_days: dict[str, set[date]] = defaultdict(set)
    for oid, created_at in db.query(LearnSession.openid, LearnSession.created_at).all():
        if created_at is not None:
            all_study_days[oid].add(study_business_date(_as_utc_datetime(created_at)))
    for oid, local_date in db.query(LearningCheckIn.openid, LearningCheckIn.local_date).all():
        if local_date is not None:
            all_study_days[oid].add(local_date)

    cohort_counts = _compute_step_counts(
        cohort_openids, funnel_rows, learn_rows, checkin_rows, all_study_days, start_day,
    )
    activity_counts = _compute_step_counts(
        None, funnel_rows, learn_rows, checkin_rows, all_study_days, start_day,
    )

    cohort_steps = [
        AdminFunnelStep(key="registered", label="注册", count=len(cohort_openids)),
        AdminFunnelStep(key="onboarded", label="完成引导", count=cohort_onboarded),
        AdminFunnelStep(key="home_viewed", label="进入首页", count=cohort_counts["home_viewed"]),
        AdminFunnelStep(key="lesson_started", label="开始短语课", count=cohort_counts["lesson_started"]),
        AdminFunnelStep(key="entered_quiz", label="进入测验", count=cohort_counts["entered_quiz"]),
        AdminFunnelStep(key="entered_recall", label="进入回忆", count=cohort_counts["entered_recall"]),
        AdminFunnelStep(key="lesson_completed", label="完成短语课", count=cohort_counts["lesson_completed"]),
        AdminFunnelStep(key="checked_in", label="获得打卡", count=cohort_counts["checked_in"]),
        AdminFunnelStep(key="d1_retained", label="次日回访", count=cohort_counts["d1_retained"]),
    ]

    activity_steps = [
        AdminFunnelStep(key="home_viewed", label="进入首页", count=activity_counts["home_viewed"]),
        AdminFunnelStep(key="lesson_started", label="开始短语课", count=activity_counts["lesson_started"]),
        AdminFunnelStep(key="entered_quiz", label="进入测验", count=activity_counts["entered_quiz"]),
        AdminFunnelStep(key="entered_recall", label="进入回忆", count=activity_counts["entered_recall"]),
        AdminFunnelStep(key="lesson_completed", label="完成短语课", count=activity_counts["lesson_completed"]),
        AdminFunnelStep(key="checked_in", label="获得打卡", count=activity_counts["checked_in"]),
        AdminFunnelStep(key="d1_retained", label="次日回访", count=activity_counts["d1_retained"]),
    ]

    # Dropoffs: per (openid, content_id, learn_type, business_date) attempt with lesson_started and no lesson_completed
    attempts: dict[tuple[str, int, str, date], list[LearningFunnelEvent]] = defaultdict(list)
    for ev in funnel_rows:
        if ev.content_id is None or ev.learn_type not in ("phrase", "word"):
            continue
        attempts[(ev.openid, ev.content_id, ev.learn_type, ev.business_date)].append(ev)

    dropoff_users: dict[tuple[str, str, str], set[str]] = defaultdict(set)
    for (openid, _cid, learn_type, _bdate), evs in attempts.items():
        has_started = any(e.event == "lesson_started" for e in evs)
        has_completed = any(e.event == "lesson_completed" for e in evs)
        if not has_started or has_completed:
            continue
        base_total = next(
            (e.item_total for e in evs if e.event == "lesson_started" and e.item_total),
            10,
        )
        progress_evs = [
            e for e in evs
            if e.event in ("phase_entered", "lesson_exited", "lesson_backgrounded")
        ]
        last_ev = progress_evs[-1] if progress_evs else evs[-1]
        phase = last_ev.phase or "exposure"
        position = _dropoff_position(phase, last_ev.item_index, base_total)
        dropoff_users[(learn_type, phase, position)].add(openid)

    dropoffs = sorted(
        (
            AdminFunnelDropoff(
                learn_type=lt,
                phase=ph,
                position=pos,
                users=len(oids),
            )
            for (lt, ph, pos), oids in dropoff_users.items()
        ),
        key=lambda d: (-d.users, d.learn_type, d.phase, d.position),
    )

    daily_home: dict[date, set[str]] = defaultdict(set)
    daily_started: dict[date, set[str]] = defaultdict(set)
    daily_completed: dict[date, set[str]] = defaultdict(set)
    daily_checkins: dict[date, set[str]] = defaultdict(set)

    for ev in funnel_rows:
        if ev.event == "home_viewed":
            daily_home[ev.business_date].add(ev.openid)
        elif ev.event == "lesson_started":
            daily_started[ev.business_date].add(ev.openid)
        elif ev.event == "lesson_completed":
            daily_completed[ev.business_date].add(ev.openid)

    for ls in learn_rows:
        if ls.created_at is not None:
            bdate = study_business_date(_as_utc_datetime(ls.created_at))
            if start_day <= bdate <= today:
                daily_completed[bdate].add(ls.openid)

    for ci in checkin_rows:
        daily_checkins[ci.local_date].add(ci.openid)

    daily = [
        AdminFunnelDailyPoint(
            date=(start_day + timedelta(days=offset)).isoformat(),
            home_viewed=len(daily_home[start_day + timedelta(days=offset)]),
            lesson_started=len(daily_started[start_day + timedelta(days=offset)]),
            lesson_completed=len(daily_completed[start_day + timedelta(days=offset)]),
            checkins=len(daily_checkins[start_day + timedelta(days=offset)]),
        )
        for offset in range(days)
    ]

    return AdminFunnelSummary(
        days=days,
        tracking_since=tracking_since,
        cohort_steps=cohort_steps,
        activity_steps=activity_steps,
        dropoffs=dropoffs,
        daily=daily,
    )


def build_user_learning_journey(db: Session, user: User) -> AdminUserLearningJourney:
    openid = user.openid
    funnel_rows = (
        db.query(LearningFunnelEvent)
        .filter(LearningFunnelEvent.openid == openid)
        .order_by(LearningFunnelEvent.occurred_at.asc(), LearningFunnelEvent.id.asc())
        .all()
    )
    learn_rows = (
        db.query(LearnSession)
        .filter(LearnSession.openid == openid)
        .order_by(LearnSession.created_at.asc(), LearnSession.id.asc())
        .all()
    )
    checkin_rows = (
        db.query(LearningCheckIn)
        .filter(LearningCheckIn.openid == openid)
        .order_by(LearningCheckIn.local_date.asc(), LearningCheckIn.id.asc())
        .all()
    )
    review_rows = (
        db.query(ReviewLog)
        .filter(ReviewLog.openid == openid)
        .order_by(ReviewLog.reviewed_at.asc(), ReviewLog.id.asc())
        .all()
    )
    cutoff = retention_cutoff()
    exception_rows = (
        db.query(UserExceptionLog)
        .filter(UserExceptionLog.user_id == openid, UserExceptionLog.occurred_at >= cutoff)
        .order_by(UserExceptionLog.occurred_at.desc(), UserExceptionLog.id.desc())
        .all()
    )

    first_lesson_at = utc_iso(learn_rows[0].created_at) if learn_rows else None
    activity_times: list[datetime] = []
    for ev in funnel_rows:
        if ev.occurred_at:
            activity_times.append(_as_utc_datetime(ev.occurred_at))
    for ls in learn_rows:
        if ls.created_at:
            activity_times.append(_as_utc_datetime(ls.created_at))
    for ci in checkin_rows:
        if ci.created_at:
            activity_times.append(_as_utc_datetime(ci.created_at))
    review_groups: list[list[ReviewLog]] = []
    prev_review_dt: Optional[datetime] = None
    for rl in review_rows:
        if rl.reviewed_at is None:
            continue
        dt = _as_utc_datetime(rl.reviewed_at)
        activity_times.append(dt)
        if (
            not review_groups
            or prev_review_dt is None
            or dt - prev_review_dt > REVIEW_SESSION_GAP
            or _shanghai_date(dt) != _shanghai_date(prev_review_dt)
        ):
            review_groups.append([rl])
        else:
            review_groups[-1].append(rl)
        prev_review_dt = dt
    for (answered_at,) in db.query(QuizRecord.answered_at).filter(QuizRecord.openid == openid, QuizRecord.answered_at.isnot(None)).all():
        activity_times.append(_as_utc_datetime(answered_at))
    for (created_at,) in (
        db.query(CampAttempt.created_at)
        .join(CampEnrollment, CampAttempt.enrollment_id == CampEnrollment.id)
        .filter(CampEnrollment.openid == openid, CampAttempt.created_at.isnot(None))
        .all()
    ):
        activity_times.append(_as_utc_datetime(created_at))
    for started_at, completed_at in (
        db.query(CampDayProgress.started_at, CampDayProgress.completed_at)
        .join(CampEnrollment, CampDayProgress.enrollment_id == CampEnrollment.id)
        .filter(CampEnrollment.openid == openid, camp_progress_active_filter())
        .all()
    ):
        if started_at is not None:
            activity_times.append(_as_utc_datetime(started_at))
        if completed_at is not None:
            activity_times.append(_as_utc_datetime(completed_at))
    for created_at, ended_at in (
        db.query(CampRoleplaySession.created_at, CampRoleplaySession.ended_at)
        .join(CampEnrollment, CampRoleplaySession.enrollment_id == CampEnrollment.id)
        .filter(CampEnrollment.openid == openid, camp_roleplay_active_filter())
        .all()
    ):
        if created_at is not None:
            activity_times.append(_as_utc_datetime(created_at))
        if ended_at is not None:
            activity_times.append(_as_utc_datetime(ended_at))
    for (created_at,) in (
        db.query(SpeakingAttempt.created_at)
        .filter(
            SpeakingAttempt.openid == openid,
            SpeakingAttempt.status == "ready",
            SpeakingAttempt.created_at.isnot(None),
        )
        .all()
    ):
        activity_times.append(_as_utc_datetime(created_at))
    conv_ts_col = conversation_activity_ts_col()
    for (conv_ts,) in (
        db.query(conv_ts_col)
        .filter(
            ConversationSession.openid == openid,
            conversation_active_filter(),
            conv_ts_col.isnot(None),
        )
        .all()
    ):
        activity_times.append(_as_utc_datetime(conv_ts))
    last_active_at = utc_iso(max(activity_times)) if activity_times else (
        user.last_study_date.isoformat() if user.last_study_date else None
    )

    # Determine last_stop from the latest incomplete attempt
    attempts: dict[tuple[Optional[int], Optional[str], date], list[LearningFunnelEvent]] = defaultdict(list)
    for ev in funnel_rows:
        if ev.event in ("lesson_started", "phase_entered", "lesson_backgrounded", "lesson_exited", "lesson_completed"):
            attempts[(ev.content_id, ev.learn_type, ev.business_date)].append(ev)

    last_stop: Optional[AdminJourneyStop] = None
    best_stop_at: Optional[datetime] = None
    for (_cid, _lt, bdate), evs in attempts.items():
        if not any(e.event == "lesson_started" for e in evs):
            continue
        if any(e.event == "lesson_completed" for e in evs):
            continue
        stop_candidates = [
            e for e in evs
            if e.event in ("phase_entered", "lesson_exited", "lesson_backgrounded", "lesson_started")
        ]
        last_ev = stop_candidates[-1]
        ev_at = _as_utc_datetime(last_ev.occurred_at)
        if best_stop_at is None or ev_at > best_stop_at:
            best_stop_at = ev_at
            last_stop = AdminJourneyStop(
                business_date=bdate.isoformat(),
                learn_type=last_ev.learn_type,
                phase=last_ev.phase,
                item_index=last_ev.item_index,
                item_total=last_ev.item_total,
                at=utc_iso(ev_at) or "",
            )

    timeline_entries: list[tuple[datetime, AdminJourneyTimelineItem]] = []
    for ev in funnel_rows:
        dt = _as_utc_datetime(ev.occurred_at)
        fields = _parse_json(ev.metadata_json)
        if ev.content_id is not None:
            fields["content_id"] = ev.content_id
        if ev.learn_type:
            fields["learn_type"] = ev.learn_type
        if ev.phase:
            fields["phase"] = ev.phase
        if ev.item_index is not None:
            fields["item_index"] = ev.item_index
        if ev.item_total is not None:
            fields["item_total"] = ev.item_total
        timeline_entries.append((
            dt,
            AdminJourneyTimelineItem(
                at=utc_iso(dt) or "",
                kind="funnel",
                event=ev.event,
                fields=fields,
            ),
        ))

    for ls in learn_rows:
        if ls.created_at is None:
            continue
        dt = _as_utc_datetime(ls.created_at)
        timeline_entries.append((
            dt,
            AdminJourneyTimelineItem(
                at=utc_iso(dt) or "",
                kind="session",
                event="learn_session",
                fields={
                    "content_id": ls.content_id,
                    "learn_type": ls.learn_type,
                    "total_items": ls.total_items,
                    "duration_seconds": ls.duration_seconds,
                    "first_pass_correct": ls.first_pass_correct,
                },
            ),
        ))

    for ci in checkin_rows:
        ts = ci.created_at or datetime.combine(ci.local_date, datetime.min.time(), tzinfo=timezone.utc)
        dt = _as_utc_datetime(ts)
        timeline_entries.append((
            dt,
            AdminJourneyTimelineItem(
                at=utc_iso(dt) or "",
                kind="checkin",
                event="check_in",
                fields={
                    "local_date": ci.local_date.isoformat(),
                    "streak_day": ci.streak_day,
                    "reward_seconds": ci.reward_seconds,
                },
            ),
        ))

    for group in review_groups:
        start_dt = _as_utc_datetime(group[0].reviewed_at)
        end_dt = _as_utc_datetime(group[-1].reviewed_at)
        latest_by_item: dict[tuple[str, int], ReviewLog] = {}
        for row in group:
            latest_by_item[(row.item_type, row.item_id)] = row
        total_items = len(latest_by_item)
        phrase_count = sum(1 for (kind, _) in latest_by_item if kind == "phrase")
        word_count = sum(1 for (kind, _) in latest_by_item if kind == "word")
        passed_count = sum(1 for row in latest_by_item.values() if (row.mastery or 0) >= 3)
        failed_count = total_items - passed_count
        duration_seconds = max(0, int((end_dt - start_dt).total_seconds()))
        timeline_entries.append((
            end_dt,
            AdminJourneyTimelineItem(
                at=utc_iso(end_dt) or "",
                kind="review",
                event="review_completed",
                fields={
                    "total_items": total_items,
                    "phrase_count": phrase_count,
                    "word_count": word_count,
                    "passed_count": passed_count,
                    "failed_count": failed_count,
                    "duration_seconds": duration_seconds,
                },
            ),
        ))

    problem_groups: dict[tuple[str, Optional[str]], dict[str, Any]] = {}
    for exc in exception_rows:
        dt = _as_utc_datetime(exc.occurred_at)
        meta = _parse_json(exc.metadata_json)
        stage_raw = meta.get("stage")
        stage = str(stage_raw).strip() if isinstance(stage_raw, str) and stage_raw.strip() else None
        timeline_entries.append((
            dt,
            AdminJourneyTimelineItem(
                at=utc_iso(dt) or "",
                kind="exception",
                event=exc.error_code,
                fields={
                    "reason": exc.reason,
                    "severity": exc.severity,
                    "module": exc.module,
                    **({"stage": stage} if stage else {}),
                },
            ),
        ))
        key = (exc.error_code, stage)
        grp = problem_groups.get(key)
        if grp is None:
            problem_groups[key] = {
                "error_code": exc.error_code,
                "stage": stage,
                "reason": exc.reason,
                "count": 1,
                "last_dt": dt,
            }
        else:
            grp["count"] += 1
            if dt > grp["last_dt"]:
                grp["last_dt"] = dt

    timeline_entries.sort(key=lambda pair: pair[0], reverse=True)
    timeline = [item for _, item in timeline_entries[:60]]

    problems = [
        AdminJourneyProblem(
            error_code=g["error_code"],
            stage=g["stage"],
            reason=g["reason"],
            count=g["count"],
            last_at=utc_iso(g["last_dt"]) or "",
        )
        for g in sorted(problem_groups.values(), key=lambda item: (-item["count"], -item["last_dt"].timestamp()))
    ]

    return AdminUserLearningJourney(
        user_id=openid,
        registered_at=utc_iso(user.created_at),
        onboarding_completed_at=utc_iso(user.onboarding_completed_at),
        difficulty=user.difficulty_preference,
        first_lesson_at=first_lesson_at,
        lessons_completed=len(learn_rows),
        checkins=len(checkin_rows),
        review_sessions=len(review_groups),
        reviewed_items=len(review_rows),
        last_active_at=last_active_at,
        last_stop=last_stop,
        timeline=timeline,
        problems=problems,
    )
