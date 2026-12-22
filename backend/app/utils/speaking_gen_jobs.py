"""Durable background generation for reviewed speaking question candidates."""
import asyncio
import json
import logging
import threading
import time
import uuid
from datetime import datetime, timezone
from typing import Optional

from pydantic import ValidationError
from sqlalchemy import func

from app.categories import CATEGORY_LABELS
from app.database import SessionLocal
from app.models.speaking import SpeakingGenerationJob, SpeakingPrompt, SpeakingScene
from app.schemas.speaking import SpeakingGenerationPayload
from app.utils.ai_call_log import ai_call_scene
from app.utils.provider import ProviderError, chat_completion, resolve_provider
from app.utils.speaking_text import normalize_chinese


logger = logging.getLogger("easyspeak.speaking_gen_jobs")
REQUIRED_CANDIDATES = 20

_jobs: dict[str, dict] = {}
_running: dict[int, str] = {}
_lock = threading.RLock()


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _persist(job: dict, db=None) -> None:
    own_session = db is None
    session = db or SessionLocal()
    try:
        row = session.get(SpeakingGenerationJob, job["id"])
        if row is None:
            row = SpeakingGenerationJob(
                id=job["id"],
                category_id=job["category_id"],
                focus=job.get("focus"),
                requested_count=job["requested_count"],
                status=job["status"],
                model=job.get("model"),
                started_at=datetime.fromisoformat(job["started_at"]),
                snapshot_json="{}",
            )
            session.add(row)
        row.status = job["status"]
        row.model = job.get("model") or None
        row.finished_at = (
            datetime.fromisoformat(job["finished_at"])
            if job.get("finished_at") else None
        )
        row.duration_ms = job.get("duration_ms")
        row.snapshot_json = json.dumps(job, ensure_ascii=False)
        session.commit()
    finally:
        if own_session:
            session.close()


def reset() -> None:
    with _lock:
        _jobs.clear()
        _running.clear()


def get_job(job_id: str, db=None) -> Optional[dict]:
    with _lock:
        cached = _jobs.get(job_id)
        if cached is not None:
            return dict(cached)
    own_session = db is None
    session = db or SessionLocal()
    try:
        row = session.get(SpeakingGenerationJob, job_id)
        return json.loads(row.snapshot_json) if row is not None else None
    finally:
        if own_session:
            session.close()


def recover_interrupted_jobs(db) -> None:
    rows = db.query(SpeakingGenerationJob).filter(
        SpeakingGenerationJob.status == "running",
    ).all()
    now = _now_iso()
    for row in rows:
        job = json.loads(row.snapshot_json)
        job.update(
            status="failed",
            error="服务重启，口语补题任务已中断，请重新生成",
            finished_at=now,
        )
        row.status = "failed"
        row.finished_at = datetime.fromisoformat(now)
        row.snapshot_json = json.dumps(job, ensure_ascii=False)
    if rows:
        db.commit()


def _job_prompt(category: SpeakingScene, existing: list[str], focus: str) -> tuple[str, str]:
    label = CATEGORY_LABELS.get(category.slug, category.title)
    scope = focus.strip() or "覆盖该分类下多种真实日常子场景"
    existing_text = "\n".join(f"- {text}" for text in existing[-160:]) or "- 暂无"
    system = """你是一位负责建设英语口语训练题库的中文母语编辑。
你的题目必须贴近真实日常对话，中文要简短、自然、成年人真的会这样说；英文参考表达要口语化、
自然、可直接说出口，避免教材腔、机械直译和为了考语法而硬造的句子。
题型是单句中译英，不需要组成完整对话。参考英文只是指导，不是唯一答案。
只返回合法 JSON，不要 Markdown、代码围栏或额外解释。"""
    user = f"""分类：{label}
分类说明：{category.description}
补充方向：{scope}

请生成恰好 20 道互不重复的中译英口语题，并避免与以下已有中文题重复：
{existing_text}

要求：
1. 覆盖多个日常子场景，不要 20 道都来自同一情境。
2. 混合 basic、intermediate、advanced 难度，基础题占多数。
3. register 按真实语境选择 casual、neutral、polite、formal。
4. 每题 1-3 条自然英文参考表达，1-4 个关键表达。
5. 中文尽量简短，但语义完整，能靠一句英文自然完成。
6. 不使用生僻俚语、地域性过强或冒犯性的表达。

只返回：
{{
  "questions": [
    {{
      "chinese_text": "中文原句",
      "communicative_intent": "这句话要完成的沟通目的",
      "reference_answers": ["自然英文表达"],
      "key_language": ["关键表达"],
      "difficulty": "basic",
      "subscene_tags": ["子场景"],
      "register": "neutral"
    }}
  ]
}}"""
    return system, user


def _decode_payload(content: str) -> SpeakingGenerationPayload:
    text = (content or "").strip()
    if text.startswith("```"):
        lines = text.splitlines()
        if lines:
            lines = lines[1:]
        if lines and lines[-1].strip() == "```":
            lines = lines[:-1]
        text = "\n".join(lines).strip()
    raw = json.loads(text)
    return SpeakingGenerationPayload.model_validate(raw)


async def _generate_questions(
    db,
    category: SpeakingScene,
    existing: list[str],
    focus: str,
) -> tuple[SpeakingGenerationPayload, str]:
    cfg = resolve_provider(db, scene_key="speaking_question_gen")
    if not cfg.api_key:
        raise RuntimeError("文本 LLM 未配置")
    system, user = _job_prompt(category, existing, focus)
    if db is not None:
        # Release read-only transaction before waiting on the LLM provider.
        db.rollback()
    messages = [
        {"role": "system", "content": system},
        {"role": "user", "content": user},
    ]
    with ai_call_scene("speaking_question_gen"):
        raw = await chat_completion(
            cfg,
            messages,
            temperature=0.7,
            max_tokens=6000,
            timeout=90.0,
        )
        existing_normalized = {normalize_chinese(text) for text in existing}
        try:
            payload = _decode_payload(raw)
            duplicates = [
                item.chinese_text for item in payload.questions
                if normalize_chinese(item.chinese_text) in existing_normalized
            ]
            if duplicates:
                raise ValueError(f"与已有题重复：{', '.join(duplicates[:3])}")
            return payload, cfg.model
        except (ValueError, ValidationError, json.JSONDecodeError) as exc:
            repair_messages = messages + [
                {"role": "assistant", "content": raw},
                {"role": "user", "content": (
                    f"上一个输出未通过校验：{str(exc)[:500]}。"
                    "请严格返回同一 JSON 结构，必须恰好 20 道，字段完整，中文题不得与已有题重复。"
                )},
            ]
            repaired = await chat_completion(
                cfg,
                repair_messages,
                temperature=0.0,
                max_tokens=6000,
                timeout=90.0,
            )
            payload = _decode_payload(repaired)
            duplicates = [
                item.chinese_text for item in payload.questions
                if normalize_chinese(item.chinese_text) in existing_normalized
            ]
            if duplicates:
                raise ValueError(f"与已有题重复：{', '.join(duplicates[:3])}")
            return payload, cfg.model


def _store_candidates(db, job: dict, payload: SpeakingGenerationPayload) -> list[int]:
    category_id = job["category_id"]
    current_max = db.query(func.max(SpeakingPrompt.sequence)).filter(
        SpeakingPrompt.scene_id == category_id,
    ).scalar() or 0
    now = datetime.now(timezone.utc)
    prompt_ids = []
    for offset, item in enumerate(payload.questions, start=1):
        prompt = SpeakingPrompt(
            scene_id=category_id,
            sequence=current_max + offset,
            chinese_text=item.chinese_text,
            communicative_intent=item.communicative_intent,
            reference_answers_json=item.reference_answers,
            key_language_json=item.key_language,
            status="pending",
            source="ai",
            source_job_id=job["id"],
            difficulty=item.difficulty,
            subscene_tags_json=item.subscene_tags,
            register=item.register,
            normalized_chinese=normalize_chinese(item.chinese_text),
            version=1,
            created_at=now,
            updated_at=now,
        )
        db.add(prompt)
        db.flush()
        prompt_ids.append(prompt.id)
    return prompt_ids


def _started_ts(job: dict) -> float:
    started = datetime.fromisoformat(job["started_at"])
    if started.tzinfo is None:
        started = started.replace(tzinfo=timezone.utc)
    return started.timestamp()


def _set_progress(job_id: str, progress: int) -> None:
    with _lock:
        job = _jobs.get(job_id)
        if job is None or job.get("status") != "running":
            return
        job["progress"] = max(int(job.get("progress") or 0), min(progress, 99))


def _report_progress(job_id: str) -> None:
    """Bridge a long LLM call with staged progress; real stages use _set_progress."""
    while True:
        time.sleep(1.4)
        with _lock:
            job = _jobs.get(job_id)
            if job is None or job.get("status") != "running":
                return
            current = int(job.get("progress") or 0)
            if current >= 86:
                continue
            job["progress"] = min(86, current + 2)


def _finish_failed(job_id: str, error: object) -> None:
    with _lock:
        job = _jobs.get(job_id)
        if job is None:
            return
        message = f"{type(error).__name__}: {error}" if isinstance(error, BaseException) else str(error)
        job.update(
            status="failed",
            error=message[:500],
            finished_at=_now_iso(),
            duration_ms=int((time.time() - _started_ts(job)) * 1000),
        )
        _running.pop(job["category_id"], None)
        _persist(job)


def _run_job(job_id: str) -> None:
    db = SessionLocal()
    try:
        _set_progress(job_id, 12)
        with _lock:
            job = dict(_jobs[job_id])
        category = db.get(SpeakingScene, job["category_id"])
        if category is None:
            raise RuntimeError("分类不存在")
        existing = [
            row[0] for row in db.query(SpeakingPrompt.chinese_text).filter(
                SpeakingPrompt.scene_id == category.id,
                SpeakingPrompt.status != "disabled",
            ).order_by(SpeakingPrompt.sequence.asc()).all()
        ]
        _set_progress(job_id, 20)
        payload, model = asyncio.run(_generate_questions(
            db,
            category,
            existing,
            job.get("focus") or "",
        ))
        _set_progress(job_id, 90)
        prompt_ids = _store_candidates(db, job, payload)
        _set_progress(job_id, 96)
        now = _now_iso()
        with _lock:
            current = _jobs[job_id]
            current.update(
                status="done",
                model=model,
                progress=100,
                finished_at=now,
                duration_ms=int((time.time() - _started_ts(current)) * 1000),
                result={
                    "candidate_count": len(prompt_ids),
                    "prompt_ids": prompt_ids,
                },
                error=None,
            )
            row = db.get(SpeakingGenerationJob, job_id)
            if row is not None:
                row.status = "done"
                row.model = model
                row.finished_at = datetime.fromisoformat(now)
                row.duration_ms = current["duration_ms"]
                row.snapshot_json = json.dumps(current, ensure_ascii=False)
            db.commit()
            _running.pop(job["category_id"], None)
    except (Exception, ProviderError) as exc:
        db.rollback()
        logger.warning("speaking generation job %s failed: %s", job_id, type(exc).__name__)
        _finish_failed(job_id, exc)
    finally:
        db.close()


def start_generation_job(
    category_id: int,
    focus: str = "",
    *,
    retry_of: Optional[str] = None,
    db=None,
) -> dict:
    own_session = db is None
    session = db or SessionLocal()
    try:
        category = session.get(SpeakingScene, category_id)
        if category is None:
            raise ValueError("category not found")
        with _lock:
            running_id = _running.get(category_id)
            if running_id:
                return dict(_jobs[running_id])
            cfg = resolve_provider(session, scene_key="speaking_question_gen")
            job_id = uuid.uuid4().hex[:12]
            job = {
                "id": job_id,
                "category_id": category_id,
                "category_key": category.slug,
                "focus": (focus or "").strip()[:300],
                "requested_count": REQUIRED_CANDIDATES,
                "status": "running",
                "model": cfg.model,
                "progress": 8,
                "started_at": _now_iso(),
                "finished_at": None,
                "duration_ms": None,
                "result": None,
                "error": None,
                "retry_of": retry_of,
            }
            _persist(job, session)
            _jobs[job_id] = job
            _running[category_id] = job_id
        threading.Thread(
            target=_report_progress,
            args=(job_id,),
            daemon=True,
            name=f"speaking-generation-progress-{job_id}",
        ).start()
        threading.Thread(
            target=_run_job,
            args=(job_id,),
            daemon=True,
            name=f"speaking-generation-{job_id}",
        ).start()
        return dict(job)
    finally:
        if own_session:
            session.close()
