"""Authenticated user APIs for the 7-day travel training camp."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
import random
from typing import Any, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.camp.registry import (
    CAMP_LIST,
    DEFAULT_CAMP_SLUG,
    camp_highlights,
    display_context_zh,
    get_camp,
    get_camp_day,
    get_camp_rendered,
    has_camp,
    resolve_context,
)
from app.camp.travel_content import CONTENT_VERSION
from app.config import get_settings
from app.database import get_db
from app.models.camp import (
    CampAttempt,
    CampDayProgress,
    CampEnrollment,
    CampRoleplaySession,
)
from app.models.user import User
from app.routers.auth import get_current_user
from app.schemas.camp import (
    CampEnrollRequest,
    CampMeResponse,
    CampOnboardingRequest,
    CampRoleplayStartRequest,
    CampStepSubmitRequest,
)
from app.utils import speaking_audio, speaking_evaluator
from app.utils.achievements import sync_user_activity_and_achievements
from app.utils.ai_call_log import ai_call_scene
from app.utils.camp import (
    CAMP_SLUG,
    CampActionError,
    CampRedeemError,
    STEPS_BY_DAY,
    _strip_slots,
    build_review_items,
    camp_can_enroll,
    camp_can_preview,
    camp_feature_visible,
    camp_today,
    completed_days_count,
    compute_baseline_summary,
    compute_final_summary,
    day_state,
    days_left_for,
    dump_tasks_payload,
    enroll_free,
    enrollment_summary,
    final_retake_allowed,
    get_camp_settings,
    get_enrollment,
    get_or_create_day_progress,
    grant_camp_completion_reward,
    is_day_unlocked,
    makeup_available_for,
    mark_step_done,
    parse_tasks_payload,
    progress_map_for,
    redeem_camp_code,
    refresh_enrollment_expiry,
    utc_now,
)
from app.utils.camp_ai import CampAIError, evaluate_checkin, roleplay_evaluate, roleplay_turn
from app.utils.ratelimit import rate_limited

router = APIRouter()
MAX_AUDIO_BYTES = 2 * 1024 * 1024
MIN_AUDIO_BYTES = 64
MAX_ROLEPLAY_TURNS = 12
MAX_ROLEPLAY_SESSIONS_PER_DAY = 8
HINT_PENALTIES = {0: 0, 1: 5, 2: 10, 3: 20}

_AUDIO_ERROR_MESSAGES = {
    "elevenlabs_unavailable": "语音识别暂未配置，请改用打字输入",
    "stt_failed": "语音识别暂时不可用，请重试或改用打字",
    "empty_transcript": "没有听清你的声音，请再说一遍",
    "unsupported_language": "请用英语作答后再提交",
    "transcript_too_long": "录音内容过长，请精简后再试",
}


def _no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"


def _err(status: int, code: str, message: str, **extra) -> HTTPException:
    detail: dict[str, Any] = {"code": code, "message": message}
    detail.update(extra)
    return HTTPException(status_code=status, detail=detail, headers={"Cache-Control": "no-store"})


def _detect_audio(audio: bytes) -> Optional[str]:
    if len(audio) < 4:
        return None
    if audio.startswith(b"\x1aE\xdf\xa3"):
        return "webm"
    if audio.startswith(b"OggS"):
        return "ogg"
    if audio.startswith(b"RIFF") and audio[8:12] == b"WAVE":
        return "wav"
    if len(audio) >= 8 and audio[4:8] == b"ftyp":
        return "m4a"
    if audio.startswith(b"ID3") or (audio[0] == 0xFF and audio[1] & 0xE0 == 0xE0):
        return "mp3"
    return None


async def _read_audio(audio: UploadFile) -> tuple[bytes, str, str]:
    content_type = (audio.content_type or "").lower()
    if content_type and not content_type.startswith("audio/") and content_type != "application/octet-stream":
        raise _err(422, "invalid_audio", "无法读取这段录音")
    content = await audio.read(MAX_AUDIO_BYTES + 1)
    if len(content) > MAX_AUDIO_BYTES:
        raise _err(413, "audio_too_large", "录音文件过大")
    if len(content) < MIN_AUDIO_BYTES:
        raise _err(422, "audio_too_short", "录音时间太短")
    ext = _detect_audio(content)
    if ext is None:
        raise _err(422, "invalid_audio", "无法读取这段录音")
    mime = content_type if content_type.startswith("audio/") else f"audio/{ext}"
    return content, f"speech.{ext}", mime


def _require_camp(slug: str) -> dict[str, Any]:
    if not has_camp(slug):
        raise HTTPException(status_code=404, detail="not found", headers={"Cache-Control": "no-store"})
    return get_camp(slug)


def _require_preview(db: Session, user: User, slug: str) -> dict[str, Any]:
    camp = _require_camp(slug)
    if not camp_can_preview(db, user, slug):
        raise HTTPException(status_code=404, detail="not found", headers={"Cache-Control": "no-store"})
    return camp


def _require_visible(db: Session, user: User, slug: str = CAMP_SLUG) -> dict[str, Any]:
    camp = _require_camp(slug)
    if camp_can_enroll(db, user, slug):
        return camp
    cfg = get_camp_settings(db, slug)
    if cfg["public"] and cfg["is_scheduled_future"] and camp_feature_visible(db, user):
        raise _err(403, "camp_scheduled", "该训练营尚未到开放时间，敬请期待")
    if cfg["release_status"] == "coming_soon" and camp_feature_visible(db, user):
        raise _err(403, "camp_coming_soon", "该训练营即将开放，敬请期待")
    raise HTTPException(status_code=404, detail="not found", headers={"Cache-Control": "no-store"})


def _require_enrolled(db: Session, user: User, slug: str = CAMP_SLUG) -> tuple[dict[str, Any], CampEnrollment]:
    camp = _require_visible(db, user, slug)
    enrollment = get_enrollment(db, user.openid, slug)
    if enrollment is None:
        raise _err(404, "not_enrolled", "你还没有报名该训练营")
    refresh_enrollment_expiry(db, enrollment)
    enrollment.last_active_at = utc_now()
    db.commit()
    return camp, enrollment


def _next_camp_brief(db: Session, user: User, camp: dict[str, Any]) -> Optional[dict[str, Any]]:
    next_slug = camp.get("next_camp_slug")
    if not next_slug or not has_camp(next_slug):
        return None
    next_camp = get_camp(next_slug)
    next_cfg = get_camp_settings(db, next_slug)
    if not next_cfg["enabled"]:
        return None
    can_enroll_next = camp_can_enroll(db, user, next_slug)
    is_scheduled_next = bool(next_cfg["public"] and next_cfg["is_scheduled_future"])
    if not can_enroll_next and next_cfg["release_status"] != "coming_soon" and not is_scheduled_next:
        return None
    return {
        "slug": next_camp["slug"],
        "episode": next_camp["episode"],
        "icon": next_camp["icon"],
        "title": next_camp["title"],
        "short_title": next_camp["short_title"],
        "level_tag": next_camp["level_tag"],
        "release_status": next_cfg["release_status"],
        "free_open_mode": next_cfg["free_open_mode"],
        "free_open_start_at": next_cfg["free_open_start_at"],
        "free_open_end_at": next_cfg["free_open_end_at"],
        "free_window_state": next_cfg["free_window_state"],
        "free_enroll_available": next_cfg["free_enroll_available"],
        "can_enroll": can_enroll_next,
        "preview_only": not can_enroll_next,
    }


def _camp_client_meta(db: Session, user: User, camp: dict[str, Any], cfg: dict[str, Any]) -> dict[str, Any]:
    return {
        "slug": camp["slug"],
        "episode": camp["episode"],
        "icon": camp["icon"],
        "title": camp["title"],
        "short_title": camp["short_title"],
        "eyebrow_en": camp["eyebrow_en"],
        "level_tag": camp["level_tag"],
        "price_cents": cfg["price_cents"],
        "original_price_cents": cfg["original_price_cents"],
        "price_configured": cfg["price_configured"],
        "free_open_mode": cfg["free_open_mode"],
        "free_open_start_at": cfg["free_open_start_at"],
        "free_open_end_at": cfg["free_open_end_at"],
        "free_window_state": cfg["free_window_state"],
        "free_enroll_available": cfg["free_enroll_available"],
        "release_status": cfg["release_status"],
        "context_label_zh": camp["context_label_zh"],
        "context_question_zh": camp["context_question_zh"],
        "context_hint_zh": camp["context_hint_zh"],
        "window_question_zh": camp["window_question_zh"],
        "destinations": camp["destinations"],
        "depart_windows": camp["depart_windows"],
        "disclaimer_zh": camp.get("disclaimer_zh"),
        "phrasebook_title_zh": camp["phrasebook_title_zh"],
        "emergency_eyebrow": camp["emergency_eyebrow"],
        "emergency_title_zh": camp["emergency_title_zh"],
        "emergency_sub_zh": camp.get("emergency_sub_zh"),
        "emergency_note_label_zh": camp["emergency_note_label_zh"],
        "emergency_note_default": camp["emergency_note_default"],
        "emergency_privacy_tip_zh": camp.get("emergency_privacy_tip_zh"),
        "next_camp": _next_camp_brief(db, user, camp),
    }


def _require_not_finished(enrollment: CampEnrollment) -> None:
    if enrollment.status == "finished":
        raise _err(403, "camp_finished", "本训练营已结营，无法重新学习，可查看成绩单与随身句卡")


def _require_day_access(enrollment: CampEnrollment, day: int, *, allow_retake: bool = False) -> None:
    _require_not_finished(enrollment)
    if day not in STEPS_BY_DAY:
        raise _err(404, "day_not_found", "课程天数不存在")
    if day == 0:
        return
    if is_day_unlocked(enrollment, day):
        return
    raise _err(403, "day_locked", "该天课程尚未解锁")


def _load_steps(prog: Optional[CampDayProgress]) -> dict[str, Any]:
    if not prog or not prog.steps_json:
        return {}
    try:
        parsed = json.loads(prog.steps_json)
        return parsed if isinstance(parsed, dict) else {}
    except (TypeError, ValueError):
        return {}


@router.get("/me", response_model=CampMeResponse)
def get_my_camps(
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _no_store(response)
    if not camp_feature_visible(db, user):
        return {"visible": False, "camps": []}
    camps_out: list[dict[str, Any]] = []
    dirty = False
    now = utc_now()
    for camp in CAMP_LIST:
        slug = camp["slug"]
        cfg = get_camp_settings(db, slug)
        if not cfg["enabled"]:
            continue
        can_enroll = camp_can_enroll(db, user, slug)
        is_scheduled = bool(cfg["public"] and cfg["is_scheduled_future"])
        if not can_enroll and cfg["release_status"] != "coming_soon" and not is_scheduled:
            continue
        enrollment = get_enrollment(db, user.openid, slug)
        summary = None
        if enrollment is not None:
            enrollment.last_active_at = now
            dirty = True
            summary = enrollment_summary(db, enrollment)
        camps_out.append(
            {
                "slug": camp["slug"],
                "episode": camp["episode"],
                "icon": camp["icon"],
                "title": camp["title"],
                "short_title": camp["short_title"],
                "eyebrow_en": camp["eyebrow_en"],
                "subtitle": camp["subtitle"],
                "level_tag": camp["level_tag"],
                "price_cents": cfg["price_cents"],
                "original_price_cents": cfg["original_price_cents"],
                "price_configured": cfg["price_configured"],
                "free_open_mode": cfg["free_open_mode"],
                "free_open_start_at": cfg["free_open_start_at"],
                "free_open_end_at": cfg["free_open_end_at"],
                "free_window_state": cfg["free_window_state"],
                "free_enroll_available": cfg["free_enroll_available"],
                "release_status": cfg["release_status"],
                "can_enroll": can_enroll,
                "preview_only": not can_enroll,
                "highlights_zh": camp_highlights(camp),
                "disclaimer_zh": camp.get("disclaimer_zh"),
                "enrollment": summary,
            }
        )
    if dirty:
        db.commit()
    return {"visible": True, "camps": camps_out}


@router.get("/{slug}")
def get_camp_landing(
    slug: str,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _no_store(response)
    camp = _require_preview(db, user, slug)
    cfg = get_camp_settings(db, slug)
    can_enroll = camp_can_enroll(db, user, slug)
    enrollment = get_enrollment(db, user.openid, slug)
    summary = None
    if enrollment is not None:
        enrollment.last_active_at = utc_now()
        summary = enrollment_summary(db, enrollment)
        db.commit()

    syllabus = [
        {
            "day": 0,
            "title": camp["day0"]["title"],
            "icon": camp["day0"]["icon"],
            "subtitle": camp["day0"]["subtitle"],
            "can_do": camp["day0"]["can_do"],
        },
        *[
            {
                "day": d,
                "title": camp["days"][d]["title"],
                "icon": camp["days"][d]["icon"],
                "subtitle": camp["days"][d]["subtitle"],
                "can_do": camp["days"][d]["can_do"],
            }
            for d in range(1, 7)
        ],
        {
            "day": 7,
            "title": camp["day7"]["title"],
            "icon": camp["day7"]["icon"],
            "subtitle": camp["day7"]["subtitle"],
            "can_do": camp["day7"]["can_do"],
        },
    ]
    return {
        "slug": camp["slug"],
        "episode": camp["episode"],
        "icon": camp["icon"],
        "title": camp["title"],
        "short_title": camp["short_title"],
        "eyebrow_en": camp["eyebrow_en"],
        "subtitle": camp["subtitle"],
        "level_tag": camp["level_tag"],
        "content_version": camp.get("content_version", CONTENT_VERSION),
        "price_cents": cfg["price_cents"],
        "original_price_cents": cfg["original_price_cents"],
        "price_configured": cfg["price_configured"],
        "free_open_mode": cfg["free_open_mode"],
        "free_open_start_at": cfg["free_open_start_at"],
        "free_open_end_at": cfg["free_open_end_at"],
        "free_window_state": cfg["free_window_state"],
        "free_enroll_available": cfg["free_enroll_available"],
        "suggested_price_zh": camp.get("suggested_price_zh"),
        "release_status": cfg["release_status"],
        "can_enroll": can_enroll,
        "preview_only": not can_enroll,
        "window_days": camp["window_days"],
        "makeup_extend_days": camp["makeup_extend_days"],
        "disclaimer_zh": camp.get("disclaimer_zh"),
        "next_camp": _next_camp_brief(db, user, camp),
        "syllabus": syllabus,
        "steps_overview": camp["steps_overview"],
        "rules_zh": camp["rules_zh"],
        "fit_zh": camp.get("fit_zh") or [],
        "not_fit_zh": camp.get("not_fit_zh") or [],
        "enrollment": summary,
    }


@router.post("/{slug}/enroll")
def enroll_camp(
    slug: str,
    payload: CampEnrollRequest,
    request: Request,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _no_store(response)
    _require_visible(db, user, slug)
    if rate_limited(f"camp-enroll:{user.openid}", 10, 60_000):
        raise _err(429, "rate_limited", "操作过于频繁，请稍后再试")
    platform = payload.client_platform or (request.headers.get("X-Client-Platform") or "").strip()[:16] or None
    if payload.channel == "free":
        try:
            enrollment, _ = enroll_free(db, user, slug=slug, client_platform=platform)
        except CampActionError as exc:
            raise _err(exc.status_code, exc.code, exc.message) from exc
    else:
        if not payload.code or not payload.code.strip():
            raise _err(400, "invalid_code", "请输入兑换码")
        try:
            enrollment, _ = redeem_camp_code(
                db,
                user,
                payload.code,
                slug=slug,
                client_platform=platform,
                allow_idempotent_enrolled=True,
            )
        except CampRedeemError as exc:
            raise _err(400, "invalid_code", str(exc)) from exc
    return {"enrollment": enrollment_summary(db, enrollment)}


@router.post("/{slug}/onboarding")
def save_camp_onboarding(
    slug: str,
    payload: CampOnboardingRequest,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _no_store(response)
    camp, enrollment = _require_enrolled(db, user, slug)
    _require_not_finished(enrollment)
    valid_destinations = {item["key"] for item in camp["destinations"]}
    valid_windows = {item["key"] for item in camp["depart_windows"]}
    if payload.destination not in valid_destinations:
        raise _err(422, "invalid_destination", f"不支持的{camp['context_label_zh']}选项")
    if payload.depart_window not in valid_windows:
        raise _err(422, "invalid_depart_window", "不支持的时间窗口选项")
    enrollment.destination = payload.destination
    enrollment.depart_window = payload.depart_window
    day0_prog = progress_map_for(db, enrollment.id).get(0)
    day0_steps = _load_steps(day0_prog)
    if enrollment.status == "onboarding" or "goal" not in day0_steps:
        mark_step_done(db, enrollment.id, 0, "goal", score=100)
    db.commit()
    db.refresh(enrollment)
    return {"enrollment": enrollment_summary(db, enrollment)}


@router.get("/{slug}/home")
def get_camp_home(
    slug: str,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _no_store(response)
    camp, enrollment = _require_enrolled(db, user, slug)
    cfg = get_camp_settings(db, slug)
    today = camp_today()
    pmap = progress_map_for(db, enrollment.id)
    summary = enrollment_summary(db, enrollment, pmap, today)
    city, _ = resolve_context(camp, enrollment.destination)

    days_list = []
    for d in range(0, 8):
        content = get_camp_day(slug, d, city)
        prog = pmap.get(d)
        steps = _load_steps(prog)
        days_list.append(
            {
                "day": d,
                "title": content["title"],
                "icon": content["icon"],
                "subtitle": content["subtitle"],
                "can_do": content["can_do"],
                "state": day_state(enrollment, d, pmap, today),
                "steps_done": [k for k, v in steps.items() if isinstance(v, dict) and v.get("done_at")],
                "total_steps": len(STEPS_BY_DAY[d]),
                "score": prog.score if prog else None,
                "completed_at": prog.completed_at.isoformat() + "Z" if prog and prog.completed_at else None,
            }
        )

    return {
        "camp": _camp_client_meta(db, user, camp, cfg),
        "enrollment": summary,
        "destinations": camp["destinations"],
        "depart_windows": camp["depart_windows"],
        "days": days_list,
        "expires_on": summary["expires_on"],
        "days_left": summary["days_left"],
        "makeup_available": makeup_available_for(enrollment, today),
        "rules_zh": camp["rules_zh"],
    }


@router.get("/{slug}/days/{day}")
def get_camp_day_detail(
    slug: str,
    day: int,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _no_store(response)
    camp, enrollment = _require_enrolled(db, user, slug)
    _require_day_access(enrollment, day, allow_retake=True)
    cfg = get_camp_settings(db, slug)

    city, _ = resolve_context(camp, enrollment.destination)
    content = get_camp_day(slug, day, city)
    if 1 <= day <= 7:
        content["review_items"] = build_review_items(db, enrollment, day)
    if day == 0:
        content["destinations"] = camp["destinations"]
        content["depart_windows"] = camp["depart_windows"]

    prog = get_or_create_day_progress(db, enrollment.id, day)
    db.commit()
    steps = _load_steps(prog)

    attempts = (
        db.query(CampAttempt)
        .filter(CampAttempt.enrollment_id == enrollment.id, CampAttempt.day == day)
        .order_by(CampAttempt.id.asc())
        .all()
    )
    attempt_map: dict[str, dict[str, Any]] = {}
    for att in attempts:
        key = f"{att.step}:{att.item_id}"
        fb = None
        if att.feedback_json:
            try:
                fb = json.loads(att.feedback_json)
            except (TypeError, ValueError):
                fb = None
        attempt_map[key] = {
            "item_id": att.item_id,
            "step": att.step,
            "correct": att.correct,
            "score": att.score,
            "hint_level": att.hint_level,
            "skipped": att.skipped,
            "transcript": att.transcript,
            "input_mode": att.input_mode,
            "feedback": fb,
        }

    return {
        "camp": _camp_client_meta(db, user, camp, cfg),
        "enrollment": enrollment_summary(db, enrollment),
        "content": content,
        "progress": {
            "day": day,
            "steps": steps,
            "steps_done": [k for k, v in steps.items() if isinstance(v, dict) and v.get("done_at")],
            "completed_at": prog.completed_at.isoformat() + "Z" if prog.completed_at else None,
            "score": prog.score,
            "attempts": attempt_map,
        },
        "retake_allowed": day == 7 and final_retake_allowed(enrollment),
    }


@router.post("/{slug}/days/{day}/steps/{step}")
def submit_camp_step(
    slug: str,
    day: int,
    step: str,
    response: Response,
    payload: Optional[CampStepSubmitRequest] = None,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _no_store(response)
    camp, enrollment = _require_enrolled(db, user, slug)
    _require_day_access(enrollment, day, allow_retake=(day == 7))
    if day not in STEPS_BY_DAY or step not in STEPS_BY_DAY[day]:
        raise _err(404, "step_not_found", "步骤不存在")
    if step in ("roleplay", "final"):
        raise _err(400, "roleplay_managed_by_server", "请通过角色扮演结算完成该步骤")
    if step == "checkin":
        raise _err(400, "use_checkin_endpoint", "请通过打卡接口完成当日打卡")

    body = payload or CampStepSubmitRequest()
    if step == "goal":
        prog = mark_step_done(db, enrollment.id, day, step, score=100)
    elif step in ("learn", "lifesavers"):
        prog = mark_step_done(
            db,
            enrollment.id,
            day,
            step,
            score=100,
            meta={"viewed": body.viewed[:20]},
        )
    elif step in ("review", "listen", "weak_review", "baseline_listen"):
        if not body.items:
            raise _err(422, "empty_items", "请先完成当前练习题")
        scores: list[int] = []
        for item in body.items:
            if item.self_grade is not None:
                is_correct = item.self_grade == "known"
                item_score = 100 if item.self_grade == "known" else (60 if item.self_grade == "fuzzy" else 0)
            else:
                is_correct = bool(item.correct)
                replays = min(5, max(0, int(item.replays or 0)))
                item_score = max(0, 100 - replays * 2) if is_correct else 0
            scores.append(item_score)
            db.add(
                CampAttempt(
                    enrollment_id=enrollment.id,
                    day=day,
                    step=step,
                    item_id=item.item_id,
                    correct=is_correct,
                    score=item_score,
                    feedback_json=json.dumps(
                        {
                            "self_grade": item.self_grade,
                            "replays": int(item.replays or 0),
                        },
                        ensure_ascii=False,
                    ),
                )
            )
        avg_score = round(sum(scores) / max(1, len(scores)))
        meta = {"duration_sec": body.duration_sec} if body.duration_sec is not None else None
        prog = mark_step_done(db, enrollment.id, day, step, score=avg_score, meta=meta)
    elif step in ("speak", "baseline_speak"):
        content = get_camp_day(slug, day, enrollment.destination)
        expected_items = (
            content["baseline_speaking"] if day == 0 else content["speaking"]
        )
        expected_ids = [item["id"] for item in expected_items]
        attempts = (
            db.query(CampAttempt)
            .filter(
                CampAttempt.enrollment_id == enrollment.id,
                CampAttempt.day == day,
                CampAttempt.step == step,
            )
            .order_by(CampAttempt.id.asc())
            .all()
        )
        latest_by_id = {att.item_id: att for att in attempts}
        missing = [iid for iid in expected_ids if iid not in latest_by_id]
        if missing:
            raise _err(
                409,
                "step_incomplete",
                "还有口语题目未完成或跳过",
                missing_items=missing,
            )
        avg_score = round(
            sum(int(latest_by_id[iid].score or 0) for iid in expected_ids) / max(1, len(expected_ids))
        )
        prog = mark_step_done(db, enrollment.id, day, step, score=avg_score)
    else:
        raise _err(400, "invalid_step", "不支持的步骤")

    db.flush()
    sync_user_activity_and_achievements(user, db, datetime.now(timezone.utc))
    db.commit()
    db.refresh(prog)
    steps = _load_steps(prog)
    return {
        "day": day,
        "step": step,
        "steps": steps,
        "steps_done": [k for k, v in steps.items() if isinstance(v, dict) and v.get("done_at")],
    }


def _serialize_speak_attempt(att: CampAttempt) -> dict[str, Any]:
    fb = None
    if att.feedback_json:
        try:
            fb = json.loads(att.feedback_json)
        except (TypeError, ValueError):
            fb = None
    return {
        "attempt_id": att.id,
        "day": att.day,
        "step": att.step,
        "item_id": att.item_id,
        "score": att.score or 0,
        "hint_level": att.hint_level,
        "skipped": att.skipped,
        "transcript": att.transcript or "",
        "input_mode": att.input_mode or "text",
        "feedback": fb,
    }


@router.post("/{slug}/speak")
async def submit_camp_speak(
    slug: str,
    response: Response,
    day: int = Form(...),
    step: str = Form(...),
    item_id: str = Form(...),
    client_attempt_id: str = Form(...),
    hint_level: int = Form(0),
    skipped: bool = Form(False),
    text: Optional[str] = Form(None),
    duration_ms: Optional[int] = Form(None),
    audio: Optional[UploadFile] = File(None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _no_store(response)
    camp, enrollment = _require_enrolled(db, user, slug)
    _require_day_access(enrollment, day)
    if rate_limited(f"camp-speak:{user.openid}", 30, 60_000):
        raise _err(429, "rate_limited", "提交太频繁，请稍后再试")
    if step not in ("speak", "baseline_speak", "checkin"):
        raise _err(400, "invalid_step", "不支持的口语步骤")
    if (day == 0 and step != "baseline_speak") or (day != 0 and step == "baseline_speak"):
        raise _err(400, "invalid_step", "当天不支持该步骤")
    if not (1 <= day <= 6) and step in ("speak", "checkin"):
        raise _err(400, "invalid_step", "当天不支持该步骤")

    clean_attempt_id = client_attempt_id.strip()[:64]
    if not clean_attempt_id:
        raise _err(422, "invalid_attempt_id", "缺少请求标识")

    existing = (
        db.query(CampAttempt)
        .filter(
            CampAttempt.enrollment_id == enrollment.id,
            CampAttempt.client_attempt_id == clean_attempt_id,
        )
        .first()
    )
    if existing is not None:
        return _serialize_speak_attempt(existing)

    content = get_camp_day(slug, day, enrollment.destination)
    prompt_item: Optional[dict[str, Any]] = None
    if step == "baseline_speak":
        for idx, item in enumerate(content["baseline_speaking"], start=1):
            if item["id"] == item_id:
                prompt_item = {**item, "sequence": idx}
                break
        if prompt_item is None:
            raise _err(404, "item_not_found", "题目不存在")
    elif step == "speak":
        for idx, item in enumerate(content["speaking"], start=1):
            if item["id"] == item_id:
                prompt_item = {**item, "sequence": idx}
                break
        if prompt_item is None:
            raise _err(404, "item_not_found", "题目不存在")

    clamped_hint = max(0, min(3, int(hint_level)))

    if skipped:
        if step == "checkin":
            raise _err(400, "cannot_skip_checkin", "打卡语音不可跳过")
        att = CampAttempt(
            enrollment_id=enrollment.id,
            day=day,
            step=step,
            item_id=item_id,
            correct=False,
            score=0,
            hint_level=clamped_hint,
            skipped=True,
            transcript="",
            input_mode="skip",
            client_attempt_id=clean_attempt_id,
        )
        db.add(att)
        try:
            db.flush()
            sync_user_activity_and_achievements(user, db, datetime.now(timezone.utc))
            db.commit()
        except IntegrityError:
            db.rollback()
            raced = db.query(CampAttempt).filter(
                CampAttempt.enrollment_id == enrollment.id,
                CampAttempt.client_attempt_id == clean_attempt_id,
            ).one()
            return _serialize_speak_attempt(raced)
        db.refresh(att)
        return _serialize_speak_attempt(att)

    transcript = ""
    input_mode = "text"
    if audio is not None and not (text and text.strip()):
        settings = get_settings()
        if not speaking_audio.provider_ready(settings):
            raise _err(503, "speaking_unavailable", "语音识别暂未配置，请改用打字输入")
        audio_bytes, filename, mime = await _read_audio(audio)
        db.rollback()
        try:
            stt = await speaking_audio.transcribe_audio(
                settings,
                audio_bytes,
                filename=filename,
                content_type=mime,
            )
        except speaking_audio.SpeakingAudioError as exc:
            raise _err(
                422,
                exc.code,
                _AUDIO_ERROR_MESSAGES.get(exc.code, "无法识别这段录音，请重试或改用打字"),
            ) from exc
        transcript = stt.text
        input_mode = "voice"
    elif text and text.strip():
        transcript = text.strip()[:2000]
        input_mode = "text"
    else:
        raise _err(422, "empty_input", "请录音或输入英文表达")

    feedback_dict: Optional[dict[str, Any]] = None
    if step == "checkin":
        if input_mode == "voice" and duration_ms is not None and duration_ms < 600:
            raise _err(422, "too_short", "说话时间太短了，请说一句完整的英文")
        if len(transcript.strip()) < 4:
            raise _err(422, "too_short", "内容太短了，请说一句完整的英文")
        suggested = content["checkin_task"].get("suggested") or []
        lower_text = transcript.lower()
        matched = [kw for kw in suggested if kw.lower() in lower_text]
        city, _ = resolve_context(camp, enrollment.destination)
        try:
            eval_res = await evaluate_checkin(
                db,
                day=day,
                day_content=content,
                city=city,
                transcript=transcript,
                camp_title=camp["title"],
                context_label=camp["context_label_zh"],
                extra_rules=camp.get("ai_extra_rules_zh"),
            )
        except CampAIError as exc:
            raise _err(502, "checkin_eval_failed", "AI 评分暂时不可用，请重试") from exc
        final_score = int(eval_res["score"])
        feedback_dict = {
            **eval_res,
            "matched_keywords": matched,
            "suggested_count": len(suggested),
        }
    else:
        assert prompt_item is not None
        day_title = prompt_item.get("scene_zh") or content["title"]
        can_do = content.get("can_do") or day_title
        speak_register = camp.get("speak_register_zh") or "日常礼貌口语"
        scene = {
            "category_title": f"{camp['short_title']}·{day_title}",
            "category_description": can_do,
            "communicative_goal": can_do,
            "register": speak_register,
        }
        prompt_payload = {
            "sequence": prompt_item["sequence"],
            "chinese_text": prompt_item["zh_prompt"],
            "communicative_intent": prompt_item["intent"],
            "reference_answers": prompt_item["reference"],
            "subscene_tags": [day_title],
            "register": "礼貌口语",
        }
        try:
            with ai_call_scene("camp_speak_eval"):
                raw_fb, _ = await speaking_evaluator.evaluate_transcript(db, scene, prompt_payload, transcript)
        except speaking_evaluator.SpeakingEvaluatorError as exc:
            raise _err(502, "evaluator_failed", "评分失败，请重试") from exc
        penalty = HINT_PENALTIES.get(clamped_hint, 20)
        raw_score = int(raw_fb.get("score") or 0)
        final_score = max(0, raw_score - penalty)
        feedback_dict = {
            **raw_fb,
            "raw_score": raw_score,
            "hint_penalty": penalty,
            "score": final_score,
        }

    att = CampAttempt(
        enrollment_id=enrollment.id,
        day=day,
        step=step,
        item_id=item_id,
        correct=final_score >= 60,
        score=final_score,
        hint_level=clamped_hint,
        skipped=False,
        transcript=transcript,
        feedback_json=json.dumps(feedback_dict, ensure_ascii=False) if feedback_dict else None,
        input_mode=input_mode,
        duration_ms=duration_ms,
        client_attempt_id=clean_attempt_id,
    )
    db.add(att)
    try:
        db.flush()
        sync_user_activity_and_achievements(user, db, datetime.now(timezone.utc))
        db.commit()
    except IntegrityError:
        db.rollback()
        raced = db.query(CampAttempt).filter(
            CampAttempt.enrollment_id == enrollment.id,
            CampAttempt.client_attempt_id == clean_attempt_id,
        ).one()
        return _serialize_speak_attempt(raced)
    db.refresh(att)
    return _serialize_speak_attempt(att)


@router.post("/{slug}/roleplay/start")
def start_roleplay(
    slug: str,
    payload: CampRoleplayStartRequest,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _no_store(response)
    camp, enrollment = _require_enrolled(db, user, slug)
    _require_day_access(enrollment, payload.day, allow_retake=True)

    today = camp_today()
    day_start = datetime.combine(today, datetime.min.time())
    sessions_today = (
        db.query(CampRoleplaySession)
        .filter(
            CampRoleplaySession.enrollment_id == enrollment.id,
            CampRoleplaySession.created_at >= day_start,
        )
        .count()
    )
    if sessions_today >= MAX_ROLEPLAY_SESSIONS_PER_DAY:
        raise _err(429, "roleplay_limit", "今日角色扮演次数已达上限，明天再继续吧")

    active_rows = (
        db.query(CampRoleplaySession)
        .filter(
            CampRoleplaySession.enrollment_id == enrollment.id,
            CampRoleplaySession.day == payload.day,
            CampRoleplaySession.status == "active",
        )
        .all()
    )
    now = utc_now()
    for row in active_rows:
        row.status = "abandoned"
        row.ended_at = now

    content = get_camp_day(slug, payload.day, enrollment.destination)
    roleplay = content["final_roleplay"] if payload.day == 7 else content["roleplay"]
    opening = roleplay["opening_line"]
    tasks_dict = {t["id"]: False for t in roleplay["tasks"]}

    meta: dict[str, Any] = {}
    if payload.day == 7:
        pool = list(roleplay["complication_pool"])
        chosen = random.sample(pool, min(2, len(pool)))
        meta = {"complications": chosen, "triggered_ids": []}
    else:
        meta = {"complication": roleplay["complication"]}

    turns = [{"role": "ai", "text": opening, "at": now.isoformat() + "Z"}]
    session = CampRoleplaySession(
        enrollment_id=enrollment.id,
        day=payload.day,
        status="active",
        turns_json=json.dumps(turns, ensure_ascii=False),
        tasks_json=dump_tasks_payload(tasks_dict, meta),
        complication_fired=False,
        lifesaver_used=False,
        user_turns=0,
    )
    db.add(session)
    db.commit()
    db.refresh(session)
    return {
        "session_id": session.id,
        "day": payload.day,
        "opening": opening,
        "tasks": [{"id": t["id"], "label_zh": t["label_zh"]} for t in roleplay["tasks"]],
        "lifesaver_hint": roleplay.get("lifesaver_hint"),
        "max_user_turns": MAX_ROLEPLAY_TURNS,
    }


@router.post("/{slug}/roleplay/{sid}/turn")
async def roleplay_user_turn(
    slug: str,
    sid: str,
    response: Response,
    text: Optional[str] = Form(None),
    audio: Optional[UploadFile] = File(None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _no_store(response)
    camp, enrollment = _require_enrolled(db, user, slug)
    _require_not_finished(enrollment)
    session = (
        db.query(CampRoleplaySession)
        .filter(
            CampRoleplaySession.id == sid,
            CampRoleplaySession.enrollment_id == enrollment.id,
        )
        .first()
    )
    if session is None:
        raise _err(404, "session_not_found", "角色扮演会话不存在")
    if session.status != "active":
        raise _err(409, "session_closed", "本次角色扮演已结束")
    if session.user_turns >= MAX_ROLEPLAY_TURNS:
        raise _err(409, "max_turns_reached", "已达到最大对话轮数，请结束并查看点评")

    input_mode = "text"
    if audio is not None and not (text and text.strip()):
        settings = get_settings()
        if not speaking_audio.provider_ready(settings):
            raise _err(503, "speaking_unavailable", "语音识别暂未配置，请改用打字模式")
        audio_bytes, filename, mime = await _read_audio(audio)
        db.rollback()
        try:
            stt = await speaking_audio.transcribe_audio(
                settings,
                audio_bytes,
                filename=filename,
                content_type=mime,
            )
        except speaking_audio.SpeakingAudioError as exc:
            raise _err(
                422,
                exc.code,
                _AUDIO_ERROR_MESSAGES.get(exc.code, "没有听清，请再试一次或切换打字"),
            ) from exc
        user_text = stt.text
        input_mode = "voice"
    elif text and text.strip():
        user_text = text.strip()[:1000]
        input_mode = "text"
    else:
        raise _err(422, "empty_input", "请说话或输入你要回复的内容")

    turns = json.loads(session.turns_json or "[]")
    tasks_state, meta = parse_tasks_payload(session.tasks_json)
    content = get_camp_day(slug, session.day, enrollment.destination)
    city, _ = resolve_context(camp, enrollment.destination)

    complication_due: Optional[dict[str, str]] = None
    next_user_turn = session.user_turns + 1
    if session.day == 7:
        pool = meta.get("complications") or []
        triggered = list(meta.get("triggered_ids") or [])
        if len(triggered) == 0 and next_user_turn >= 2 and len(pool) >= 1:
            complication_due = pool[0]
        elif len(triggered) == 1 and next_user_turn >= 6 and len(pool) >= 2:
            complication_due = pool[1]
    else:
        comp = meta.get("complication") or content["roleplay"]["complication"]
        if not session.complication_fired and next_user_turn >= int(comp.get("after_user_turn", 2)):
            complication_due = comp

    try:
        ai_res = await roleplay_turn(
            db,
            day=session.day,
            day_content=content,
            city=city,
            turns=turns,
            user_text=user_text,
            tasks_state=tasks_state,
            complication_due=complication_due,
            user_turns=session.user_turns,
            camp_title=camp["title"],
            context_label=camp["context_label_zh"],
            extra_rules=camp.get("ai_extra_rules_zh"),
        )
    except CampAIError as exc:
        raise _err(502, exc.code, exc.message) from exc

    # Re-read and update monotonically only after AI call succeeds.
    now_iso = utc_now().isoformat() + "Z"
    turns.append({"role": "user", "text": user_text, "at": now_iso, "mode": input_mode})
    turns.append({"role": "ai", "text": ai_res["reply"], "at": now_iso})

    for tid in ai_res["tasks_completed"]:
        if tid in tasks_state:
            tasks_state[tid] = True

    comp_now = False
    if complication_due is not None and (ai_res["complication_triggered"] or session.day == 7 or next_user_turn >= int(complication_due.get("after_user_turn", 2))):
        comp_now = True
        session.complication_fired = True
        if session.day == 7:
            triggered = list(meta.get("triggered_ids") or [])
            if complication_due["id"] not in triggered:
                triggered.append(complication_due["id"])
            meta["triggered_ids"] = triggered

    if ai_res["lifesaver_used"]:
        session.lifesaver_used = True

    session.user_turns = next_user_turn
    session.turns_json = json.dumps(turns, ensure_ascii=False)
    session.tasks_json = dump_tasks_payload(tasks_state, meta)
    db.flush()
    sync_user_activity_and_achievements(user, db, datetime.now(timezone.utc))
    db.commit()

    ended = session.user_turns >= MAX_ROLEPLAY_TURNS or bool(ai_res["should_end"])
    return {
        "reply": ai_res["reply"],
        "transcript": user_text,
        "input_mode": input_mode,
        "tasks": tasks_state,
        "complication_fired": comp_now,
        "complication_label": complication_due.get("label_zh") if comp_now and complication_due else None,
        "lifesaver_used": session.lifesaver_used,
        "user_turns": session.user_turns,
        "ended": ended,
    }


@router.post("/{slug}/roleplay/{sid}/finish")
async def finish_roleplay(
    slug: str,
    sid: str,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _no_store(response)
    camp, enrollment = _require_enrolled(db, user, slug)
    _require_not_finished(enrollment)
    session = (
        db.query(CampRoleplaySession)
        .filter(
            CampRoleplaySession.id == sid,
            CampRoleplaySession.enrollment_id == enrollment.id,
        )
        .first()
    )
    if session is None:
        raise _err(404, "session_not_found", "角色扮演会话不存在")

    tasks_state, _ = parse_tasks_payload(session.tasks_json)
    if session.status == "completed" and session.result_json:
        cached = json.loads(session.result_json)
        return {"session_id": session.id, "passed": bool(session.passed), "tasks": tasks_state, **cached}

    turns = json.loads(session.turns_json or "[]")
    content = get_camp_day(slug, session.day, enrollment.destination)
    eval_result = await roleplay_evaluate(
        db,
        day=session.day,
        day_content=content,
        turns=turns,
        tasks_state=tasks_state,
        lifesaver_used=session.lifesaver_used,
        camp_title=camp["title"],
        extra_rules=camp.get("ai_extra_rules_zh"),
    )

    passed = all(tasks_state.values()) if tasks_state else False
    session.status = "completed"
    session.ended_at = utc_now()
    session.passed = passed
    session.result_json = json.dumps(eval_result, ensure_ascii=False)

    step_key = "final" if session.day == 7 else "roleplay"
    if passed:
        mark_step_done(
            db,
            enrollment.id,
            session.day,
            step_key,
            score=eval_result["score"],
            meta={"session_id": session.id},
        )
        if session.day == 7 and final_retake_allowed(enrollment):
            new_final = compute_final_summary(db, enrollment, eval_result.get("dims") or {})
            old_final = json.loads(enrollment.final_json) if enrollment.final_json else {}
            if new_final["total"] >= int(old_final.get("total") or 0):
                enrollment.final_json = json.dumps(new_final, ensure_ascii=False)
                prog = get_or_create_day_progress(db, enrollment.id, 7)
                prog.score = new_final["total"]

    db.flush()
    sync_user_activity_and_achievements(user, db, datetime.now(timezone.utc))
    db.commit()
    return {"session_id": session.id, "passed": passed, "tasks": tasks_state, **eval_result}


@router.post("/{slug}/days/{day}/checkin")
def checkin_camp_day(
    slug: str,
    day: int,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _no_store(response)
    camp, enrollment = _require_enrolled(db, user, slug)
    if day == 7 and enrollment.status == "finished":
        prog = (
            db.query(CampDayProgress)
            .filter(CampDayProgress.enrollment_id == enrollment.id, CampDayProgress.day == 7)
            .first()
        )
        saved_final: dict[str, Any] = {}
        if enrollment.final_json:
            try:
                parsed_final = json.loads(enrollment.final_json)
                if isinstance(parsed_final, dict):
                    saved_final = parsed_final
            except (TypeError, ValueError):
                saved_final = {}
        cached_score = (
            prog.score
            if prog is not None and prog.score is not None
            else int(saved_final.get("total") or 0)
        )
        return {
            "completed": True,
            "finished": True,
            "reward_seconds": 0,
            "score": cached_score,
            "final": saved_final,
            "enrollment": enrollment_summary(db, enrollment),
        }
    _require_day_access(enrollment, day)
    prog = get_or_create_day_progress(db, enrollment.id, day)
    steps = _load_steps(prog)
    today = camp_today()

    if day == 0:
        required = ("goal", "baseline_speak", "baseline_listen", "lifesavers")
        missing = [s for s in required if not (isinstance(steps.get(s), dict) and steps[s].get("done_at"))]
        if missing:
            raise _err(409, "step_incomplete", "请先完成开营所有步骤", missing_steps=missing)

        baseline = compute_baseline_summary(db, enrollment)
        enrollment.baseline_json = json.dumps(baseline, ensure_ascii=False)
        if enrollment.status == "onboarding":
            enrollment.status = "active"
            enrollment.start_date = enrollment.start_date or today
            enrollment.expires_on = enrollment.expires_on or (
                enrollment.start_date + timedelta(days=int(camp["window_days"]) - 1)
            )
        prog.completed_at = prog.completed_at or utc_now()
        prog.score = baseline["score"]
        db.flush()
        sync_user_activity_and_achievements(user, db, datetime.now(timezone.utc))
        db.commit()
        return {
            "completed": True,
            "finished": False,
            "score": baseline["score"],
            "baseline": baseline,
            "enrollment": enrollment_summary(db, enrollment),
        }

    if 1 <= day <= 6:
        required = ("review", "learn", "listen", "speak", "roleplay")
        missing = [s for s in required if not (isinstance(steps.get(s), dict) and steps[s].get("done_at"))]
        if missing:
            raise _err(409, "step_incomplete", "请先完成今日全部学习与角色扮演任务", missing_steps=missing)

        checkin_att = (
            db.query(CampAttempt)
            .filter(
                CampAttempt.enrollment_id == enrollment.id,
                CampAttempt.day == day,
                CampAttempt.step == "checkin",
            )
            .order_by(CampAttempt.id.desc())
            .first()
        )
        if checkin_att is None:
            raise _err(409, "step_incomplete", "请先提交今日打卡语音", missing_steps=["checkin"])

        mark_step_done(db, enrollment.id, day, "checkin", score=checkin_att.score or 0)
        db.refresh(prog)
        steps = _load_steps(prog)
        score_keys = ("review", "listen", "speak", "roleplay", "checkin")
        score_vals = [int(steps[k]["score"]) for k in score_keys if isinstance(steps.get(k), dict) and steps[k].get("score") is not None]
        day_score = round(sum(score_vals) / max(1, len(score_vals)))
        prog.completed_at = prog.completed_at or utc_now()
        prog.score = day_score
        db.flush()

        pmap = progress_map_for(db, enrollment.id)
        all_done = all(pmap.get(d) is not None and pmap[d].completed_at is not None for d in range(1, 8))
        reward_seconds = 0
        if all_done:
            enrollment.status = "finished"
            enrollment.finished_at = enrollment.finished_at or utc_now()
            db.flush()
            reward_seconds = grant_camp_completion_reward(db, enrollment)

        checkin_feedback: Optional[dict[str, Any]] = None
        if checkin_att.feedback_json:
            try:
                parsed_fb = json.loads(checkin_att.feedback_json)
                if isinstance(parsed_fb, dict):
                    checkin_feedback = parsed_fb
            except (TypeError, ValueError):
                pass
        day_content = get_camp_day(slug, day, enrollment.destination)
        core_expressions = [
            {
                "id": e["id"],
                "en": _strip_slots(e["en"]),
                "zh": _strip_slots(e["zh"]),
            }
            for e in (day_content.get("expressions") or [])
        ]
        step_scores = {
            k: int(steps[k]["score"])
            for k in score_keys
            if isinstance(steps.get(k), dict) and steps[k].get("score") is not None
        }
        day_summary = {
            "day": day,
            "title": day_content["title"],
            "subtitle": day_content["subtitle"],
            "can_do": day_content["can_do"],
            "expressions_count": len(core_expressions),
            "core_expressions": core_expressions,
            "step_scores": step_scores,
            "completed_days": completed_days_count(pmap),
            "total_days": 7,
        }
        db.flush()
        sync_user_activity_and_achievements(user, db, datetime.now(timezone.utc))
        db.commit()
        return {
            "completed": True,
            "finished": enrollment.status == "finished",
            "reward_seconds": reward_seconds,
            "score": day_score,
            "day_summary": day_summary,
            "checkin_feedback": checkin_feedback,
            "checkin_transcript": checkin_att.transcript or "",
            "enrollment": enrollment_summary(db, enrollment),
        }

    # Day 7
    required = ("weak_review", "final")
    missing = [s for s in required if not (isinstance(steps.get(s), dict) and steps[s].get("done_at"))]
    if missing:
        raise _err(409, "step_incomplete", "请先完成弱项复习和全程模拟", missing_steps=missing)

    final_session = (
        db.query(CampRoleplaySession)
        .filter(
            CampRoleplaySession.enrollment_id == enrollment.id,
            CampRoleplaySession.day == 7,
            CampRoleplaySession.passed.is_(True),
        )
        .order_by(CampRoleplaySession.ended_at.desc(), CampRoleplaySession.created_at.desc())
        .first()
    )
    dims = {"task": 100, "intel": 80, "resp": 80, "fluency": 80}
    if final_session and final_session.result_json:
        try:
            res_obj = json.loads(final_session.result_json)
            if isinstance(res_obj.get("dims"), dict):
                dims = res_obj["dims"]
        except (TypeError, ValueError):
            pass

    final_summary = compute_final_summary(db, enrollment, dims)
    enrollment.final_json = json.dumps(final_summary, ensure_ascii=False)
    mark_step_done(db, enrollment.id, 7, "checkin", score=final_summary["total"])
    db.refresh(prog)
    prog.completed_at = prog.completed_at or utc_now()
    prog.score = final_summary["total"]
    db.flush()

    pmap = progress_map_for(db, enrollment.id)
    all_done = all(pmap.get(d) is not None and pmap[d].completed_at is not None for d in range(1, 8))
    reward_seconds = 0
    if all_done:
        enrollment.status = "finished"
        enrollment.finished_at = enrollment.finished_at or utc_now()
        db.flush()
        reward_seconds = grant_camp_completion_reward(db, enrollment)
    db.flush()
    sync_user_activity_and_achievements(user, db, datetime.now(timezone.utc))
    db.commit()
    return {
        "completed": True,
        "finished": enrollment.status == "finished",
        "reward_seconds": reward_seconds,
        "score": final_summary["total"],
        "final": final_summary,
        "enrollment": enrollment_summary(db, enrollment),
    }


@router.get("/{slug}/report")
def get_camp_report(
    slug: str,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _no_store(response)
    camp, enrollment = _require_enrolled(db, user, slug)
    cfg = get_camp_settings(db, slug)
    pmap = progress_map_for(db, enrollment.id)
    summary = enrollment_summary(db, enrollment, pmap)
    day_scores = [
        {
            "day": d,
            "title": get_camp_day(slug, d, enrollment.destination)["title"],
            "icon": get_camp_day(slug, d, enrollment.destination)["icon"],
            "score": pmap[d].score if d in pmap else None,
            "completed": d in pmap and pmap[d].completed_at is not None,
        }
        for d in range(1, 8)
    ]
    final_data = summary.get("final") or {}
    raw_dest = enrollment.destination
    ctx, _ = resolve_context(camp, raw_dest)
    return {
        "camp": _camp_client_meta(db, user, camp, cfg),
        "enrollment": summary,
        "baseline": summary.get("baseline"),
        "final": summary.get("final"),
        "day_scores": day_scores,
        "retake_allowed": final_retake_allowed(enrollment),
        "reward_granted": enrollment.reward_granted_at is not None,
        "certificate": {
            "nickname": user.nickname or "EasySpeak 学员",
            "date": (enrollment.finished_at.date().isoformat() if enrollment.finished_at else camp_today().isoformat()),
            "level": final_data.get("level") or "in_progress",
            "destination": raw_dest or ctx,
            "destination_zh": display_context_zh(camp, raw_dest),
            "context_label_zh": camp["context_label_zh"],
            "camp_title": camp["title"],
        },
    }


@router.get("/{slug}/phrasebook")
def get_camp_phrasebook(
    slug: str,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _no_store(response)
    camp, enrollment = _require_enrolled(db, user, slug)
    cfg = get_camp_settings(db, slug)
    rendered_camp = get_camp_rendered(slug, enrollment.destination)
    raw_dest = enrollment.destination
    ctx, _ = resolve_context(camp, raw_dest)
    day0 = get_camp_day(slug, 0, ctx)
    days = []
    for d in range(1, 7):
        day_data = get_camp_day(slug, d, ctx)
        days.append(
            {
                "day": d,
                "title": day_data["title"],
                "icon": day_data["icon"],
                "expressions": [
                    {
                        "id": e["id"],
                        "en": e["en"].replace("[[", "").replace("]]", ""),
                        "zh": e["zh"].replace("[[", "").replace("]]", ""),
                        "tip_zh": e["tip_zh"],
                    }
                    for e in day_data["expressions"]
                ],
            }
        )
    return {
        "camp": _camp_client_meta(db, user, camp, cfg),
        "enrollment_status": enrollment.status,
        "destination": raw_dest or ctx,
        "destination_zh": display_context_zh(camp, raw_dest, for_phrasebook=True),
        "lifesavers": day0["lifesavers"],
        "emergency": rendered_camp["emergency"],
        "days": days,
    }


@router.post("/{slug}/makeup")
def apply_camp_makeup(
    slug: str,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _no_store(response)
    camp, enrollment = _require_enrolled(db, user, slug)
    today = camp_today()
    if not makeup_available_for(enrollment, today):
        raise _err(409, "makeup_unavailable", "当前不可使用补卡")
    base_date = enrollment.expires_on or today
    extended = base_date + timedelta(days=int(camp["makeup_extend_days"]))
    if extended < today:
        extended = today + timedelta(days=int(camp["makeup_extend_days"]) - 1)
    enrollment.expires_on = extended
    enrollment.makeup_used = True
    if enrollment.status == "expired":
        enrollment.status = "active"
    db.commit()
    return {
        "enrollment": enrollment_summary(db, enrollment),
        "expires_on": enrollment.expires_on.isoformat(),
        "days_left": days_left_for(enrollment, today),
    }
