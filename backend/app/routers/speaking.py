"""Authenticated category-translation practice APIs."""
from datetime import datetime, timedelta, timezone
import logging
from types import SimpleNamespace
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.categories import (
    CATEGORY_LABELS,
    CATEGORY_ORDER,
    SPEAKING_CATEGORY_DESCRIPTIONS,
)
from app.config import get_settings
from app.database import get_db
from app.models.speaking import SpeakingAttempt, SpeakingPrompt, SpeakingScene, SpeakingSession
from app.models.user import User
from app.routers.auth import get_current_user
from app.schemas.speaking import PlaybackRequest, StartSessionRequest
from app.utils import speaking_audio, speaking_evaluator
from app.utils.achievements import sync_user_activity_and_achievements
from app.utils.provider import resolve_provider
from app.utils.ratelimit import rate_limited
from app.utils.speaking_question_bank import (
    InsufficientQuestions,
    category_progress,
    published_count,
    question_snapshot,
    select_round_questions,
)
from app.utils.speaking_text import REQUIRED_QUESTIONS, ROUND_SIZE


router = APIRouter()
logger = logging.getLogger(__name__)
MAX_AUDIO_BYTES = 2 * 1024 * 1024
MIN_AUDIO_BYTES = 64
MIN_AUDIO_MS = 100
EVALUATING_ATTEMPT_TTL = timedelta(seconds=180)


def _safe_error(status_code: int, code: str, message: str, **extra) -> HTTPException:
    detail = {"code": code, "message": message}
    detail.update(extra)
    return HTTPException(status_code=status_code, detail=detail)


def _no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"


def _enabled(settings) -> bool:
    return bool(getattr(settings, "SPEAKING_ENABLED", False))


def _require_enabled() -> None:
    if not _enabled(get_settings()):
        raise HTTPException(status_code=404, detail="not found")


def _providers_ready(db: Session, settings) -> bool:
    return speaking_audio.provider_ready(settings) and bool(resolve_provider(db, scene_key="speaking_eval").api_key)


def _evaluator_ready(db: Session) -> bool:
    return bool(resolve_provider(db, scene_key="speaking_eval").api_key) and (
        db.query(SpeakingScene.id).filter(SpeakingScene.enabled.is_(True)).first() is not None
    )


def _require_ready(db: Session, settings) -> None:
    if not _providers_ready(db, settings):
        raise _safe_error(503, "speaking_unavailable", "口语练习暂不可用")
    if db.query(SpeakingScene.id).filter(SpeakingScene.enabled.is_(True)).first() is None:
        raise _safe_error(503, "speaking_unavailable", "口语练习暂不可用")


def _category_status(scene: Optional[SpeakingScene], count: int, providers_ready: bool) -> str:
    if scene is None or not scene.enabled or not providers_ready:
        return "service_unavailable"
    if count < REQUIRED_QUESTIONS:
        return "preparing"
    return "available"


def _category_summary(
    key: str,
    scene: Optional[SpeakingScene],
    *,
    published: int,
    practiced: int,
    providers_ready: bool,
) -> dict:
    if scene is None:
        count = 0
        progress = {"practiced_count": 0, "published_count": 0, "new_count": 0}
        title = CATEGORY_LABELS[key]
        description = SPEAKING_CATEGORY_DESCRIPTIONS[key]
        version = 0
    else:
        count = published
        progress = {
            "practiced_count": practiced,
            "published_count": published,
            "new_count": max(published - practiced, 0),
        }
        title = scene.title or CATEGORY_LABELS[key]
        description = scene.description or SPEAKING_CATEGORY_DESCRIPTIONS[key]
        version = scene.version
    status = _category_status(scene, count, providers_ready)
    return {
        "id": scene.id if scene is not None else None,
        "key": key,
        "title": title,
        "description": description,
        "version": version,
        "status": status,
        "available": status == "available",
        "published_count": count,
        "required_count": REQUIRED_QUESTIONS,
        "progress": progress,
    }


def _category_snapshot(scene: SpeakingScene, prompts: list[SpeakingPrompt]) -> dict:
    question_items = [
        question_snapshot(prompt, sequence)
        for sequence, prompt in enumerate(prompts, start=1)
    ]
    return {
        "category_id": scene.id,
        "category_key": scene.slug,
        "category_title": scene.title,
        "category_description": scene.description,
        "scene_id": scene.id,
        "slug": scene.slug,
        "title": scene.title,
        "description": scene.description,
        "setting": "日常交流",
        "user_role": "表达者",
        "counterpart_role": "交流对象",
        "register": scene.register or "自然口语",
        "difficulty": "mixed",
        "communicative_goal": scene.communicative_goal or scene.description,
        "objectives": list(scene.objectives_json or []),
        "version": scene.version,
        "prompts": question_items,
    }


def _scene_summary(scene: SpeakingScene, count: int) -> dict:
    """Compatibility projection for clients that still read the scene list."""
    return {
        "id": scene.id,
        "slug": scene.slug,
        "title": scene.title,
        "description": scene.description,
        "difficulty": "mixed",
        "setting": "每轮 10 句",
        "communicative_goal": scene.communicative_goal or scene.description,
        "prompt_count": min(count, ROUND_SIZE),
    }


def _current_prompt(snapshot: dict, sequence: int) -> Optional[dict]:
    return next(
        (item for item in snapshot.get("prompts", []) if item.get("sequence") == sequence),
        None,
    )


def _attempt_response(attempt: SpeakingAttempt) -> dict:
    return {
        "attempt_id": attempt.attempt_id,
        "sequence": attempt.sequence,
        "transcript": attempt.transcript,
        "input_mode": "text" if attempt.stt_provider == "text" else "voice",
        "feedback": attempt.feedback_json,
        "evaluator": {
            "model": attempt.evaluator_model,
            "is_deepseek": attempt.evaluator_is_deepseek,
        },
        "can_advance": True,
        "created_at": attempt.created_at.isoformat() if attempt.created_at else None,
    }


def _latest_attempt(db: Session, session: SpeakingSession, sequence: int) -> Optional[SpeakingAttempt]:
    return (
        db.query(SpeakingAttempt)
        .filter(
            SpeakingAttempt.session_id == session.session_id,
            SpeakingAttempt.openid == session.openid,
            SpeakingAttempt.sequence == sequence,
            SpeakingAttempt.status == "ready",
        )
        .order_by(SpeakingAttempt.created_at.desc(), SpeakingAttempt.id.desc())
        .first()
    )


def _utc(value: Optional[datetime]) -> datetime:
    if value is None:
        return datetime.min.replace(tzinfo=timezone.utc)
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _attempt_by_client_id(
    db: Session,
    session: SpeakingSession,
    client_attempt_id: str,
) -> Optional[SpeakingAttempt]:
    return db.query(SpeakingAttempt).filter(
        SpeakingAttempt.session_id == session.session_id,
        SpeakingAttempt.openid == session.openid,
        SpeakingAttempt.client_attempt_id == client_attempt_id,
    ).first()


def _begin_evaluation(
    db: Session,
    session: SpeakingSession,
    *,
    prompt_id: int,
    client_attempt_id: str,
    duration_ms: int,
    attempt_number: int,
    settings,
    input_mode: str = "voice",
) -> tuple[SpeakingAttempt, bool]:
    """Reserve the idempotency key before any provider call.

    PostgreSQL serializes this block with the session row lock. The unique
    constraint remains the final guard for duplicate requests that race on
    databases where row locks are unavailable, including SQLite tests.
    """
    now = datetime.now(timezone.utc)
    existing = _attempt_by_client_id(db, session, client_attempt_id)
    if existing is not None:
        if existing.status == "ready":
            return existing, True
        if (
            existing.status == "evaluating"
            and now - _utc(existing.created_at) < EVALUATING_ATTEMPT_TTL
        ):
            raise _safe_error(409, "attempt_in_progress", "这段录音正在评价，请稍候")

    active_query = db.query(SpeakingAttempt).filter(
        SpeakingAttempt.session_id == session.session_id,
        SpeakingAttempt.openid == session.openid,
        SpeakingAttempt.sequence == session.current_sequence,
        SpeakingAttempt.status == "evaluating",
    )
    if existing is not None:
        active_query = active_query.filter(SpeakingAttempt.id != existing.id)
    active = active_query.order_by(
        SpeakingAttempt.created_at.desc(),
        SpeakingAttempt.id.desc(),
    ).first()
    if active is not None:
        if now - _utc(active.created_at) < EVALUATING_ATTEMPT_TTL:
            raise _safe_error(409, "attempt_in_progress", "这段录音正在评价，请稍候")
        active.status = "failed"
        db.flush()

    is_text = input_mode == "text"
    provider_tag = "text" if is_text else "elevenlabs"
    model_tag = "text_input" if is_text else settings.ELEVENLABS_STT_MODEL
    lang_tag = "en" if is_text else None
    duration_secs = 0.0 if is_text else duration_ms / 1000

    if existing is not None:
        existing.status = "evaluating"
        existing.prompt_id = prompt_id
        existing.sequence = session.current_sequence
        existing.attempt_number = attempt_number
        existing.transcript = ""
        existing.stt_provider = provider_tag
        existing.stt_model = model_tag
        existing.stt_language = lang_tag
        existing.stt_language_probability = None
        existing.audio_duration_seconds = duration_secs
        existing.evaluator_provider = ""
        existing.evaluator_model = ""
        existing.evaluator_is_deepseek = False
        existing.feedback_json = {}
        existing.score = 0
        existing.created_at = now
        db.commit()
        db.refresh(existing)
        return existing, False

    attempt = SpeakingAttempt(
        client_attempt_id=client_attempt_id,
        status="evaluating",
        session_id=session.session_id,
        openid=session.openid,
        prompt_id=prompt_id,
        sequence=session.current_sequence,
        attempt_number=attempt_number,
        transcript="",
        stt_provider=provider_tag,
        stt_model=model_tag,
        stt_language=lang_tag,
        stt_language_probability=None,
        audio_duration_seconds=duration_secs,
        evaluator_provider="",
        evaluator_model="",
        evaluator_is_deepseek=False,
        feedback_json={},
        score=0,
        created_at=now,
    )
    db.add(attempt)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raced = _attempt_by_client_id(db, session, client_attempt_id)
        if raced is not None and raced.status == "ready":
            return raced, True
        raise _safe_error(409, "attempt_in_progress", "这段录音正在评价，请稍候")
    db.refresh(attempt)
    return attempt, False


def _mark_attempt_failed(db: Session, attempt_id: str) -> None:
    db.rollback()
    attempt = db.query(SpeakingAttempt).filter(
        SpeakingAttempt.attempt_id == attempt_id,
    ).first()
    if attempt is None or attempt.status == "ready":
        return
    attempt.status = "failed"
    attempt.transcript = ""
    attempt.feedback_json = {}
    attempt.score = 0
    try:
        db.commit()
    except Exception:
        db.rollback()


def _session_response(db: Session, session: SpeakingSession) -> dict:
    snapshot = session.scene_snapshot_json or {}
    current_attempt = (
        _latest_attempt(db, session, session.current_sequence)
        if session.status == "in_progress"
        else None
    )
    category = {
        "id": snapshot.get("category_id") or snapshot.get("scene_id"),
        "key": snapshot.get("category_key") or snapshot.get("slug"),
        "title": snapshot.get("category_title") or snapshot.get("title"),
        "description": snapshot.get("category_description") or snapshot.get("description"),
        "version": snapshot.get("version"),
    }
    scene = {
        key: snapshot.get(key)
        for key in (
            "scene_id", "slug", "title", "description", "setting", "user_role",
            "counterpart_role", "register", "difficulty", "communicative_goal",
            "objectives", "version",
        )
    }
    return {
        "session_id": session.session_id,
        "category": category,
        "scene": scene,
        "current_sequence": session.current_sequence,
        "total_sequences": ROUND_SIZE,
        "status": session.status,
        "prompt": _current_prompt(snapshot, session.current_sequence)
        if session.status == "in_progress" else None,
        "attempt": _attempt_response(current_attempt) if current_attempt is not None else None,
        "summary": session.summary_json,
        "summary_status": session.summary_status,
        "summary_model": session.summary_model,
    }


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
    if not content_type.startswith("audio/"):
        raise _safe_error(422, "invalid_audio", "无法读取这段录音")
    content = await audio.read(MAX_AUDIO_BYTES + 1)
    if len(content) > MAX_AUDIO_BYTES:
        raise _safe_error(413, "audio_too_large", "录音文件过大")
    if len(content) < MIN_AUDIO_BYTES:
        raise _safe_error(422, "audio_too_short", "录音时间太短")
    extension = _detect_audio(content)
    if extension is None:
        raise _safe_error(422, "invalid_audio", "无法读取这段录音")
    return content, f"speech.{extension}", content_type


def _validate_duration(duration_ms: int, settings) -> None:
    max_seconds = int(getattr(settings, "SPEAKING_MAX_AUDIO_SECONDS", 30) or 30)
    if duration_ms < MIN_AUDIO_MS:
        raise _safe_error(422, "audio_too_short", "录音时间太短")
    if duration_ms > max_seconds * 1000 + 500:
        raise _safe_error(413, "audio_too_long", "单句录音不能超过 30 秒")


def _rate_or_429(key: str, limit: int, window_ms: int = 60_000) -> None:
    if rate_limited(key, limit, window_ms):
        raise _safe_error(429, "rate_limited", "操作过于频繁，请稍后再试")


@router.get("/categories")
def list_categories(
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _no_store(response)
    _require_enabled()
    settings = get_settings()
    ready = _providers_ready(db, settings)
    scenes = {
        scene.slug: scene
        for scene in db.query(SpeakingScene).filter(
            SpeakingScene.slug.in_(CATEGORY_LABELS),
        ).all()
    }
    scene_ids = [scene.id for scene in scenes.values()]
    pub_counts = dict(
        db.query(SpeakingPrompt.scene_id, func.count(SpeakingPrompt.id))
        .filter(
            SpeakingPrompt.scene_id.in_(scene_ids),
            SpeakingPrompt.status == "published",
        )
        .group_by(SpeakingPrompt.scene_id)
        .all()
    ) if scene_ids else {}
    practiced_counts = dict(
        db.query(SpeakingPrompt.scene_id, func.count(func.distinct(SpeakingPrompt.id)))
        .join(SpeakingAttempt, SpeakingAttempt.prompt_id == SpeakingPrompt.id)
        .filter(
            SpeakingPrompt.scene_id.in_(scene_ids),
            SpeakingPrompt.status == "published",
            SpeakingAttempt.openid == user.openid,
            SpeakingAttempt.status == "ready",
        )
        .group_by(SpeakingPrompt.scene_id)
        .all()
    ) if scene_ids else {}

    categories = []
    for key in sorted(CATEGORY_LABELS, key=lambda item: CATEGORY_ORDER[item]):
        scene = scenes.get(key)
        sid = scene.id if scene is not None else None
        categories.append(_category_summary(
            key,
            scene,
            published=pub_counts.get(sid, 0) if sid is not None else 0,
            practiced=practiced_counts.get(sid, 0) if sid is not None else 0,
            providers_ready=ready,
        ))
    return {"categories": categories}


@router.get("/scenes")
def list_scenes(
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Compatibility endpoint for clients built before category-by-key support."""
    _no_store(response)
    _require_enabled()
    settings = get_settings()
    _require_ready(db, settings)
    categories = {
        scene.slug: scene
        for scene in db.query(SpeakingScene).filter(
            SpeakingScene.slug.in_(CATEGORY_LABELS),
            SpeakingScene.enabled.is_(True),
        ).all()
    }
    scene_ids = [scene.id for scene in categories.values()]
    pub_counts = dict(
        db.query(SpeakingPrompt.scene_id, func.count(SpeakingPrompt.id))
        .filter(
            SpeakingPrompt.scene_id.in_(scene_ids),
            SpeakingPrompt.status == "published",
        )
        .group_by(SpeakingPrompt.scene_id)
        .all()
    ) if scene_ids else {}
    result = []
    for key in sorted(CATEGORY_LABELS, key=lambda item: CATEGORY_ORDER[item]):
        scene = categories.get(key)
        if scene is None:
            continue
        count = pub_counts.get(scene.id, 0)
        if count >= REQUIRED_QUESTIONS:
            result.append(_scene_summary(scene, count))
    return {"scenes": result}


@router.get("/scenes/{scene_id}")
def get_scene(
    scene_id: int,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Compatibility detail without exposing the whole reviewable question bank."""
    _no_store(response)
    _require_enabled()
    _require_ready(db, get_settings())
    scene = db.query(SpeakingScene).filter(
        SpeakingScene.id == scene_id,
        SpeakingScene.enabled.is_(True),
    ).first()
    if scene is None:
        raise HTTPException(status_code=404, detail="scene not found")
    count = published_count(db, scene.id)
    if count < REQUIRED_QUESTIONS:
        raise _safe_error(
            409,
            "category_preparing",
            "题库准备中",
            published_count=count,
            required_count=REQUIRED_QUESTIONS,
        )
    return {
        **_scene_summary(scene, count),
        "setting": "日常交流",
        "user_role": "表达者",
        "counterpart_role": "交流对象",
        "register": "自然口语",
        "objectives": [],
        "version": scene.version,
        "prompts": [],
    }


@router.post("/sessions")
def start_session(
    payload: StartSessionRequest,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _no_store(response)
    _require_enabled()
    settings = get_settings()
    _require_ready(db, settings)
    _rate_or_429(f"speaking-start:{user.openid}", 10)

    if payload.category_key is not None:
        scene = db.query(SpeakingScene).filter(
            SpeakingScene.slug == payload.category_key,
        ).first()
    else:
        scene = db.query(SpeakingScene).filter(
            SpeakingScene.id == payload.scene_id,
        ).first()
    if scene is None or scene.slug not in CATEGORY_LABELS or not scene.enabled:
        raise _safe_error(404, "category_not_found", "没有找到这个口语分类")

    count = published_count(db, scene.id)
    if count < REQUIRED_QUESTIONS:
        raise _safe_error(
            409,
            "category_preparing",
            "这个分类的题库正在准备中",
            published_count=count,
            required_count=REQUIRED_QUESTIONS,
        )
    try:
        prompts = select_round_questions(db, user.openid, scene)
    except InsufficientQuestions as exc:
        raise _safe_error(
            409,
            "insufficient_questions",
            "这个分类暂时没有足够题目",
            published_count=exc.available,
            required_count=ROUND_SIZE,
        ) from exc

    snapshot = _category_snapshot(scene, prompts)
    session = SpeakingSession(
        openid=user.openid,
        scene_id=scene.id,
        scene_version=scene.version,
        scene_snapshot_json=snapshot,
        current_sequence=1,
        status="in_progress",
        best_attempt_ids_json={},
    )
    db.add(session)
    db.commit()
    db.refresh(session)
    return _session_response(db, session)


@router.get("/sessions/{session_id}")
def get_session(
    session_id: str,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _no_store(response)
    _require_enabled()
    session = db.query(SpeakingSession).filter(
        SpeakingSession.session_id == session_id,
        SpeakingSession.openid == user.openid,
    ).first()
    if session is None:
        raise HTTPException(status_code=404, detail="practice not found")
    return _session_response(db, session)


@router.post("/sessions/{session_id}/attempts")
async def submit_attempt(
    session_id: str,
    response: Response,
    prompt_id: int = Form(...),
    client_attempt_id: UUID = Form(...),
    duration_ms: Optional[int] = Form(None),
    audio: Optional[UploadFile] = File(None),
    text: Optional[str] = Form(None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _no_store(response)
    _require_enabled()
    settings = get_settings()
    has_audio = audio is not None
    has_text_field = text is not None
    if has_audio and has_text_field and text.strip():
        raise _safe_error(422, "invalid_input", "请仅选择语音或文字其中一种方式提交")
    if not has_audio and not has_text_field:
        raise _safe_error(422, "empty_input", "请录音或输入英文翻译")

    audio_bytes = b""
    filename = "speech.webm"
    content_type = "audio/webm"
    validated_text = ""
    if has_audio:
        _require_ready(db, settings)
        _rate_or_429(f"speaking-attempt:{user.openid}", 30)
        if duration_ms is None:
            raise _safe_error(422, "audio_too_short", "录音时间太短")
        _validate_duration(duration_ms, settings)
        audio_bytes, filename, content_type = await _read_audio(audio)
        input_mode = "voice"
    else:
        if not _evaluator_ready(db):
            raise _safe_error(503, "speaking_unavailable", "口语练习暂不可用")
        _rate_or_429(f"speaking-attempt:{user.openid}", 30)
        try:
            validated_text = speaking_audio.validate_english_transcript(text)
        except speaking_audio.SpeakingAudioError as exc:
            if exc.code == "empty_transcript":
                raise _safe_error(422, "empty_transcript", "请输入你的英文翻译") from exc
            if exc.code == "transcript_too_long":
                raise _safe_error(422, "transcript_too_long", "这段表达太长，请精简后再提交") from exc
            raise _safe_error(422, "not_english", "请用英文完成这句翻译") from exc
        input_mode = "text"

    session = (
        db.query(SpeakingSession)
        .filter(
            SpeakingSession.session_id == session_id,
            SpeakingSession.openid == user.openid,
        )
        .with_for_update()
        .first()
    )
    if session is None:
        raise HTTPException(status_code=404, detail="practice not found")
    if session.status != "in_progress":
        raise _safe_error(409, "practice_completed", "本次练习已经完成")
    snapshot = session.scene_snapshot_json or {}
    prompt = _current_prompt(snapshot, session.current_sequence)
    if (
        prompt is None
        or prompt.get("prompt_id") != prompt_id
        or session.current_sequence < 1
        or session.current_sequence > ROUND_SIZE
    ):
        raise _safe_error(409, "wrong_sequence", "请按当前题号继续练习")

    attempt_number = db.query(SpeakingAttempt).filter(
        SpeakingAttempt.session_id == session.session_id,
        SpeakingAttempt.sequence == session.current_sequence,
    ).count() + 1
    attempt, already_ready = _begin_evaluation(
        db,
        session,
        prompt_id=prompt_id,
        client_attempt_id=str(client_attempt_id),
        duration_ms=duration_ms or 0,
        attempt_number=attempt_number,
        settings=settings,
        input_mode=input_mode,
    )
    if already_ready:
        return _attempt_response(attempt)
    attempt_id = attempt.attempt_id
    db.rollback()

    if input_mode == "voice":
        try:
            transcript = await speaking_audio.transcribe_audio(
                settings,
                audio_bytes,
                filename=filename,
                content_type=content_type,
            )
        except speaking_audio.SpeakingAudioError as exc:
            logger.warning(
                "speaking attempt stt failed attempt_id=%s code=%s duration_ms=%s bytes=%d mime=%s",
                attempt_id, exc.code, duration_ms, len(audio_bytes), content_type,
            )
            _mark_attempt_failed(db, attempt_id)
            if exc.code == "empty_transcript":
                raise _safe_error(422, "empty_transcript", "没有识别到英文内容，请重录") from exc
            if exc.code == "transcript_too_long":
                raise _safe_error(422, "transcript_too_long", "这段表达太长，请精简后重录") from exc
            if exc.code == "unsupported_language":
                raise _safe_error(422, "not_english", "请用英文完成这句翻译") from exc
            raise _safe_error(502, "stt_failed", "语音转写失败，请重试") from exc

        max_seconds = int(getattr(settings, "SPEAKING_MAX_AUDIO_SECONDS", 30) or 30)
        if transcript.audio_duration_seconds is not None and transcript.audio_duration_seconds > max_seconds + 0.75:
            _mark_attempt_failed(db, attempt_id)
            raise _safe_error(413, "audio_too_long", "单句录音不能超过 30 秒")
        transcript_text = transcript.text
        stt_language = transcript.language_code
        stt_language_probability = transcript.language_probability
        resolved_duration = (
            transcript.audio_duration_seconds
            if transcript.audio_duration_seconds is not None
            else (duration_ms or 0) / 1000
        )
    else:
        transcript_text = validated_text
        stt_language = "en"
        stt_language_probability = None
        resolved_duration = 0.0

    try:
        feedback, evaluator = await speaking_evaluator.evaluate_transcript(
            db, snapshot, prompt, transcript_text,
        )
    except speaking_evaluator.SpeakingEvaluatorError as exc:
        _mark_attempt_failed(db, attempt_id)
        if exc.code == "evaluator_unavailable":
            raise _safe_error(503, "speaking_unavailable", "口语练习暂不可用") from exc
        raise _safe_error(502, "evaluator_failed", "评价生成失败，请重试") from exc

    attempt = db.query(SpeakingAttempt).filter(
        SpeakingAttempt.attempt_id == attempt_id,
    ).first()
    if attempt is None:
        raise HTTPException(status_code=404, detail="attempt not found")
    attempt.status = "ready"
    attempt.transcript = transcript_text
    attempt.stt_language = stt_language
    attempt.stt_language_probability = stt_language_probability
    attempt.audio_duration_seconds = resolved_duration
    attempt.evaluator_provider = resolve_provider(db, scene_key="speaking_eval").base_url
    attempt.evaluator_model = evaluator["model"]
    attempt.evaluator_is_deepseek = bool(evaluator["is_deepseek"])
    attempt.feedback_json = feedback
    attempt.score = feedback["score"]
    try:
        db.flush()
        sync_user_activity_and_achievements(user, db, datetime.now(timezone.utc))
        db.commit()
    except Exception:
        _mark_attempt_failed(db, attempt_id)
        raise
    db.refresh(attempt)
    return _attempt_response(attempt)


def _best_attempts(db: Session, session: SpeakingSession) -> dict[int, SpeakingAttempt]:
    rows = (
        db.query(SpeakingAttempt)
        .filter(
            SpeakingAttempt.session_id == session.session_id,
            SpeakingAttempt.openid == session.openid,
            SpeakingAttempt.sequence.between(1, ROUND_SIZE),
            SpeakingAttempt.status == "ready",
        )
        .order_by(
            SpeakingAttempt.sequence.asc(),
            SpeakingAttempt.score.desc(),
            SpeakingAttempt.created_at.desc(),
            SpeakingAttempt.id.desc(),
        )
        .all()
    )
    best: dict[int, SpeakingAttempt] = {}
    for attempt in rows:
        best.setdefault(attempt.sequence, attempt)
    return best


async def _finish_summary(
    db: Session,
    session: SpeakingSession,
    best: dict[int, SpeakingAttempt],
) -> None:
    scene = dict(session.scene_snapshot_json or {})
    deterministic = speaking_evaluator.deterministic_summary(scene, best)
    best_stubs = {
        seq: SimpleNamespace(
            score=att.score,
            id=att.id,
            sequence=att.sequence,
            feedback_json=dict(att.feedback_json or {}),
        )
        for seq, att in best.items()
    }
    db.rollback()
    try:
        summary, model = await speaking_evaluator.generate_summary(
            db, scene, deterministic, best_stubs,
        )
        session.summary_json = summary
        session.summary_model = model
        session.summary_status = "ready"
    except Exception:
        session.summary_json = deterministic
        session.summary_model = None
        session.summary_status = "failed"


@router.post("/sessions/{session_id}/advance")
async def advance_session(
    session_id: str,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _no_store(response)
    _require_enabled()
    settings = get_settings()
    _require_ready(db, settings)
    _rate_or_429(f"speaking-advance:{user.openid}", 20)
    session = (
        db.query(SpeakingSession)
        .filter(
            SpeakingSession.session_id == session_id,
            SpeakingSession.openid == user.openid,
        )
        .with_for_update()
        .first()
    )
    if session is None:
        raise HTTPException(status_code=404, detail="practice not found")
    if session.status == "completed":
        return _session_response(db, session)
    if session.status != "in_progress":
        raise _safe_error(409, "practice_unavailable", "本次练习已不可继续")
    current_attempt = (
        db.query(SpeakingAttempt)
        .filter(
            SpeakingAttempt.session_id == session.session_id,
            SpeakingAttempt.openid == session.openid,
            SpeakingAttempt.sequence == session.current_sequence,
            SpeakingAttempt.status == "ready",
        )
        .order_by(
            SpeakingAttempt.score.desc(),
            SpeakingAttempt.created_at.desc(),
            SpeakingAttempt.id.desc(),
        )
        .first()
    )
    if current_attempt is None:
        raise _safe_error(409, "attempt_required", "请先完成当前句的评价")

    best_map = dict(session.best_attempt_ids_json or {})
    best_map[str(session.current_sequence)] = current_attempt.attempt_id
    session.best_attempt_ids_json = best_map

    if session.current_sequence < ROUND_SIZE:
        session.current_sequence += 1
        db.commit()
        db.refresh(session)
        return _session_response(db, session)

    session.status = "completed"
    session.completed_at = datetime.now(timezone.utc)
    session.summary_status = "pending"
    best = _best_attempts(db, session)
    if len(best) != ROUND_SIZE:
        db.rollback()
        raise _safe_error(409, "attempt_required", "还有句子没有完成评价")
    db.commit()
    await _finish_summary(db, session, best)
    db.commit()
    db.refresh(session)
    return _session_response(db, session)


@router.post("/sessions/{session_id}/summary/retry")
async def retry_summary(
    session_id: str,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _no_store(response)
    _require_enabled()
    settings = get_settings()
    _require_ready(db, settings)
    _rate_or_429(f"speaking-summary:{user.openid}", 5)
    session = (
        db.query(SpeakingSession)
        .filter(
            SpeakingSession.session_id == session_id,
            SpeakingSession.openid == user.openid,
        )
        .first()
    )
    if session is None:
        raise HTTPException(status_code=404, detail="practice not found")
    if session.status != "completed":
        raise _safe_error(409, "practice_incomplete", "完成 10 句后才能生成复盘")
    scene_snapshot = dict(session.scene_snapshot_json or {})
    best = _best_attempts(db, session)
    deterministic = speaking_evaluator.deterministic_summary(scene_snapshot, best)
    db.rollback()
    try:
        summary, model = await speaking_evaluator.generate_summary(
            db, scene_snapshot, deterministic, best,
        )
    except speaking_evaluator.SpeakingEvaluatorError as exc:
        db.rollback()
        raise _safe_error(502, "summary_failed", "复盘生成失败，请重试") from exc
    locked_session = (
        db.query(SpeakingSession)
        .filter(
            SpeakingSession.session_id == session_id,
            SpeakingSession.openid == user.openid,
        )
        .with_for_update()
        .first()
    )
    if locked_session is None:
        raise HTTPException(status_code=404, detail="practice not found")
    locked_session.summary_json = summary
    locked_session.summary_model = model
    locked_session.summary_status = "ready"
    db.commit()
    db.refresh(locked_session)
    return _session_response(db, locked_session)


@router.post("/attempts/{attempt_id}/playback")
async def playback_attempt(
    attempt_id: str,
    payload: PlaybackRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _require_enabled()
    settings = get_settings()
    _require_ready(db, settings)
    _rate_or_429(f"speaking-playback:{user.openid}", 40)
    attempt = db.query(SpeakingAttempt).filter(
        SpeakingAttempt.attempt_id == attempt_id,
        SpeakingAttempt.openid == user.openid,
    ).first()
    if attempt is None:
        raise HTTPException(status_code=404, detail="attempt not found")
    feedback = attempt.feedback_json or {}
    if payload.variant == "corrected":
        text = feedback.get("corrected_translation")
    elif payload.variant == "natural":
        text = feedback.get("most_natural_version")
    else:
        alternatives = feedback.get("alternative_versions") or []
        index = payload.alternative_index
        text = alternatives[index] if index is not None and index < len(alternatives) else None
    if not isinstance(text, str) or not text.strip():
        raise _safe_error(422, "invalid_playback_variant", "暂无可播放的表达")
    db.rollback()
    try:
        content = await speaking_audio.synthesize_speech(settings, text)
    except speaking_audio.SpeakingAudioError as exc:
        raise _safe_error(502, "tts_failed", "示范音生成失败，请重试") from exc
    return Response(
        content=content,
        media_type="audio/mpeg",
        headers={
            "Cache-Control": "no-store",
            "Content-Disposition": 'inline; filename="speaking-demo.mp3"',
        },
    )
