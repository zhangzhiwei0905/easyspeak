"""Authenticated scenario-translation practice APIs."""
from datetime import datetime, timedelta, timezone
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db
from app.models.speaking import SpeakingAttempt, SpeakingPrompt, SpeakingScene, SpeakingSession
from app.models.user import User
from app.routers.auth import get_current_user
from app.schemas.speaking import PlaybackRequest, StartSessionRequest
from app.utils import speaking_audio, speaking_evaluator
from app.utils.provider import resolve_provider
from app.utils.ratelimit import rate_limited


router = APIRouter()
MAX_AUDIO_BYTES = 2 * 1024 * 1024
MIN_AUDIO_BYTES = 64
MIN_AUDIO_MS = 100
EVALUATING_ATTEMPT_TTL = timedelta(seconds=180)


def _safe_error(status_code: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status_code, detail={"code": code, "message": message})


def _no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"


def _enabled(settings) -> bool:
    return bool(getattr(settings, "SPEAKING_ENABLED", False))


def _require_enabled() -> None:
    if not _enabled(get_settings()):
        raise HTTPException(status_code=404, detail="not found")


def _require_ready(db: Session, settings) -> None:
    if not speaking_audio.provider_ready(settings):
        raise _safe_error(503, "speaking_unavailable", "口语练习暂不可用")
    if not resolve_provider(db).api_key:
        raise _safe_error(503, "speaking_unavailable", "口语练习暂不可用")
    if db.query(SpeakingScene.id).filter(SpeakingScene.enabled.is_(True)).first() is None:
        raise _safe_error(503, "speaking_unavailable", "口语练习暂不可用")


def _prompt_snapshot(prompt: SpeakingPrompt) -> dict:
    return {
        "prompt_id": prompt.id,
        "sequence": prompt.sequence,
        "chinese_text": prompt.chinese_text,
        "communicative_intent": prompt.communicative_intent,
        "reference_answers": list(prompt.reference_answers_json or []),
        "key_language": list(prompt.key_language_json or []),
    }


def _scene_snapshot(scene: SpeakingScene, prompts: list[SpeakingPrompt]) -> dict:
    return {
        "scene_id": scene.id,
        "slug": scene.slug,
        "title": scene.title,
        "description": scene.description,
        "setting": scene.setting,
        "user_role": scene.user_role,
        "counterpart_role": scene.counterpart_role,
        "register": scene.register,
        "difficulty": scene.difficulty,
        "communicative_goal": scene.communicative_goal,
        "objectives": list(scene.objectives_json or []),
        "version": scene.version,
        "prompts": [_prompt_snapshot(prompt) for prompt in prompts],
    }


def _scene_summary(scene: SpeakingScene, prompt_count: int) -> dict:
    return {
        "id": scene.id,
        "slug": scene.slug,
        "title": scene.title,
        "description": scene.description,
        "difficulty": scene.difficulty,
        "setting": scene.setting,
        "communicative_goal": scene.communicative_goal,
        "prompt_count": prompt_count,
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

    if existing is not None:
        existing.status = "evaluating"
        existing.prompt_id = prompt_id
        existing.sequence = session.current_sequence
        existing.attempt_number = attempt_number
        existing.transcript = ""
        existing.stt_provider = "elevenlabs"
        existing.stt_model = settings.ELEVENLABS_STT_MODEL
        existing.stt_language = None
        existing.stt_language_probability = None
        existing.audio_duration_seconds = duration_ms / 1000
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
        stt_provider="elevenlabs",
        stt_model=settings.ELEVENLABS_STT_MODEL,
        stt_language=None,
        stt_language_probability=None,
        audio_duration_seconds=duration_ms / 1000,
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
    return {
        "session_id": session.session_id,
        "scene": {
            key: snapshot.get(key)
            for key in (
                "scene_id", "slug", "title", "description", "setting", "user_role",
                "counterpart_role", "register", "difficulty", "communicative_goal",
                "objectives", "version",
            )
        },
        "current_sequence": session.current_sequence,
        "total_sequences": 10,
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


@router.get("/scenes")
async def list_scenes(
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _no_store(response)
    _require_enabled()
    settings = get_settings()
    _require_ready(db, settings)
    scenes = db.query(SpeakingScene).filter(
        SpeakingScene.enabled.is_(True),
    ).order_by(SpeakingScene.id.asc()).all()
    result = []
    for scene in scenes:
        count = db.query(SpeakingPrompt).filter(SpeakingPrompt.scene_id == scene.id).count()
        if count != 10:
            raise _safe_error(503, "invalid_scene", "口语练习暂不可用")
        result.append(_scene_summary(scene, count))
    return {"scenes": result}


@router.get("/scenes/{scene_id}")
async def get_scene(
    scene_id: int,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _no_store(response)
    _require_enabled()
    _require_ready(db, get_settings())
    scene = db.query(SpeakingScene).filter(
        SpeakingScene.id == scene_id,
        SpeakingScene.enabled.is_(True),
    ).first()
    if scene is None:
        raise HTTPException(status_code=404, detail="scene not found")
    prompts = db.query(SpeakingPrompt).filter(
        SpeakingPrompt.scene_id == scene.id,
    ).order_by(SpeakingPrompt.sequence.asc()).all()
    if [prompt.sequence for prompt in prompts] != list(range(1, 11)):
        raise _safe_error(503, "invalid_scene", "口语练习暂不可用")
    snapshot = _scene_snapshot(scene, prompts)
    return snapshot


@router.post("/sessions")
async def start_session(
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
    scene = db.query(SpeakingScene).filter(
        SpeakingScene.id == payload.scene_id,
        SpeakingScene.enabled.is_(True),
    ).first()
    if scene is None:
        raise HTTPException(status_code=404, detail="scene not found")
    prompts = db.query(SpeakingPrompt).filter(
        SpeakingPrompt.scene_id == scene.id,
    ).order_by(SpeakingPrompt.sequence.asc()).all()
    if [prompt.sequence for prompt in prompts] != list(range(1, 11)):
        raise _safe_error(503, "invalid_scene", "口语练习暂不可用")
    snapshot = _scene_snapshot(scene, prompts)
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
async def get_session(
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
    duration_ms: int = Form(...),
    audio: UploadFile = File(...),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _no_store(response)
    _require_enabled()
    settings = get_settings()
    _require_ready(db, settings)
    _rate_or_429(f"speaking-attempt:{user.openid}", 30)
    _validate_duration(duration_ms, settings)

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
        or session.current_sequence > 10
    ):
        raise _safe_error(409, "wrong_sequence", "请按当前题号继续练习")

    audio_bytes, filename, content_type = await _read_audio(audio)
    attempt_number = db.query(SpeakingAttempt).filter(
        SpeakingAttempt.session_id == session.session_id,
        SpeakingAttempt.sequence == session.current_sequence,
    ).count() + 1
    attempt, already_ready = _begin_evaluation(
        db,
        session,
        prompt_id=prompt_id,
        client_attempt_id=str(client_attempt_id),
        duration_ms=duration_ms,
        attempt_number=attempt_number,
        settings=settings,
    )
    if already_ready:
        return _attempt_response(attempt)

    try:
        transcript = await speaking_audio.transcribe_audio(
            settings,
            audio_bytes,
            filename=filename,
            content_type=content_type,
        )
    except speaking_audio.SpeakingAudioError as exc:
        _mark_attempt_failed(db, attempt.attempt_id)
        if exc.code == "empty_transcript":
            raise _safe_error(422, "empty_transcript", "没有识别到英文内容，请重录") from exc
        if exc.code == "transcript_too_long":
            raise _safe_error(422, "transcript_too_long", "这段表达太长，请精简后重录") from exc
        if exc.code == "unsupported_language":
            raise _safe_error(422, "not_english", "请用英文完成这句翻译") from exc
        raise _safe_error(502, "stt_failed", "语音转写失败，请重试") from exc

    max_seconds = int(getattr(settings, "SPEAKING_MAX_AUDIO_SECONDS", 30) or 30)
    if transcript.audio_duration_seconds is not None and transcript.audio_duration_seconds > max_seconds + 0.75:
        _mark_attempt_failed(db, attempt.attempt_id)
        raise _safe_error(413, "audio_too_long", "单句录音不能超过 30 秒")

    try:
        feedback, evaluator = await speaking_evaluator.evaluate_transcript(
            db, snapshot, prompt, transcript.text,
        )
    except speaking_evaluator.SpeakingEvaluatorError as exc:
        _mark_attempt_failed(db, attempt.attempt_id)
        if exc.code == "evaluator_unavailable":
            raise _safe_error(503, "speaking_unavailable", "口语练习暂不可用") from exc
        raise _safe_error(502, "evaluator_failed", "评价生成失败，请重试") from exc

    attempt.status = "ready"
    attempt.transcript = transcript.text
    attempt.stt_language = transcript.language_code
    attempt.stt_language_probability = transcript.language_probability
    attempt.audio_duration_seconds = (
        transcript.audio_duration_seconds
        if transcript.audio_duration_seconds is not None
        else duration_ms / 1000
    )
    attempt.evaluator_provider = resolve_provider(db).base_url
    attempt.evaluator_model = evaluator["model"]
    attempt.evaluator_is_deepseek = bool(evaluator["is_deepseek"])
    attempt.feedback_json = feedback
    attempt.score = feedback["score"]
    try:
        db.commit()
    except Exception:
        _mark_attempt_failed(db, attempt.attempt_id)
        raise
    db.refresh(attempt)
    return _attempt_response(attempt)


def _best_attempts(db: Session, session: SpeakingSession) -> dict[int, SpeakingAttempt]:
    best: dict[int, SpeakingAttempt] = {}
    for sequence in range(1, 11):
        attempt = (
            db.query(SpeakingAttempt)
            .filter(
                SpeakingAttempt.session_id == session.session_id,
                SpeakingAttempt.openid == session.openid,
                SpeakingAttempt.sequence == sequence,
                SpeakingAttempt.status == "ready",
            )
            .order_by(
                SpeakingAttempt.score.desc(),
                SpeakingAttempt.created_at.desc(),
                SpeakingAttempt.id.desc(),
            )
            .first()
        )
        if attempt is not None:
            best[sequence] = attempt
    return best


async def _finish_summary(
    db: Session,
    session: SpeakingSession,
    best: dict[int, SpeakingAttempt],
) -> None:
    scene = session.scene_snapshot_json or {}
    deterministic = speaking_evaluator.deterministic_summary(scene, best)
    try:
        summary, model = await speaking_evaluator.generate_summary(
            db, scene, deterministic, best,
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

    if session.current_sequence < 10:
        session.current_sequence += 1
        db.commit()
        db.refresh(session)
        return _session_response(db, session)

    session.status = "completed"
    session.completed_at = datetime.now(timezone.utc)
    session.summary_status = "pending"
    best = _best_attempts(db, session)
    if len(best) != 10:
        db.rollback()
        raise _safe_error(409, "attempt_required", "还有句子没有完成评价")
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
        .with_for_update()
        .first()
    )
    if session is None:
        raise HTTPException(status_code=404, detail="practice not found")
    if session.status != "completed":
        raise _safe_error(409, "practice_incomplete", "完成 10 句后才能生成复盘")
    best = _best_attempts(db, session)
    deterministic = speaking_evaluator.deterministic_summary(
        session.scene_snapshot_json or {}, best,
    )
    try:
        summary, model = await speaking_evaluator.generate_summary(
            db, session.scene_snapshot_json or {}, deterministic, best,
        )
    except speaking_evaluator.SpeakingEvaluatorError as exc:
        db.rollback()
        raise _safe_error(502, "summary_failed", "复盘生成失败，请重试") from exc
    session.summary_json = summary
    session.summary_model = model
    session.summary_status = "ready"
    db.commit()
    db.refresh(session)
    return _session_response(db, session)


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
