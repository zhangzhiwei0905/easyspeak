"""Speaking bank progress, history and diversified round sampling."""
from dataclasses import dataclass
from datetime import datetime, timezone
from random import Random, SystemRandom
from typing import Iterable, Optional

from sqlalchemy.orm import Session

from app.models.speaking import SpeakingAttempt, SpeakingPrompt, SpeakingScene, SpeakingSession
from app.utils.speaking_text import LOW_SCORE_THRESHOLD, ROUND_SIZE


class InsufficientQuestions(RuntimeError):
    def __init__(self, available: int):
        super().__init__("not enough published speaking questions")
        self.available = available


@dataclass(frozen=True)
class QuestionHistory:
    first_practiced_at: datetime
    last_practiced_at: datetime
    latest_session_id: str
    latest_session_started_at: datetime
    latest_session_score: int


def _utc(value: Optional[datetime]) -> datetime:
    if value is None:
        return datetime.min.replace(tzinfo=timezone.utc)
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def published_questions(db: Session, category_id: int) -> list[SpeakingPrompt]:
    return db.query(SpeakingPrompt).filter(
        SpeakingPrompt.scene_id == category_id,
        SpeakingPrompt.status == "published",
    ).order_by(SpeakingPrompt.sequence.asc(), SpeakingPrompt.id.asc()).all()


def published_count(db: Session, category_id: int) -> int:
    return db.query(SpeakingPrompt).filter(
        SpeakingPrompt.scene_id == category_id,
        SpeakingPrompt.status == "published",
    ).count()


def _question_history(
    db: Session,
    openid: str,
    question_ids: Iterable[int],
) -> dict[int, QuestionHistory]:
    ids = list(question_ids)
    if not ids:
        return {}
    rows = db.query(
        SpeakingAttempt.prompt_id,
        SpeakingAttempt.session_id,
        SpeakingAttempt.score,
        SpeakingAttempt.created_at,
        SpeakingSession.started_at,
    ).join(
        SpeakingSession,
        SpeakingSession.session_id == SpeakingAttempt.session_id,
    ).filter(
        SpeakingAttempt.openid == openid,
        SpeakingAttempt.status == "ready",
        SpeakingAttempt.prompt_id.in_(ids),
    ).all()
    grouped: dict[int, dict] = {}
    for prompt_id, session_id, score, attempt_at, session_started_at in rows:
        event_at = _utc(attempt_at)
        session_at = _utc(session_started_at or attempt_at)
        item = grouped.setdefault(
            prompt_id,
            {
                "first": event_at,
                "last": event_at,
                "latest_session_id": session_id,
                "latest_session_at": session_at,
                "latest_session_best": int(score),
            },
        )
        item["first"] = min(item["first"], event_at)
        item["last"] = max(item["last"], event_at)
        if session_at > item["latest_session_at"]:
            item["latest_session_id"] = session_id
            item["latest_session_at"] = session_at
            item["latest_session_best"] = int(score)
        elif session_at == item["latest_session_at"]:
            item["latest_session_best"] = max(item["latest_session_best"], int(score))
    return {
        prompt_id: QuestionHistory(
            first_practiced_at=item["first"],
            last_practiced_at=item["last"],
            latest_session_id=item["latest_session_id"],
            latest_session_started_at=item["latest_session_at"],
            latest_session_score=item["latest_session_best"],
        )
        for prompt_id, item in grouped.items()
    }


def category_progress(db: Session, openid: str, category_id: int) -> dict:
    questions = published_questions(db, category_id)
    history = _question_history(db, openid, (question.id for question in questions))
    practiced = sum(question.id in history for question in questions)
    return {
        "published_count": len(questions),
        "practiced_count": practiced,
        "new_count": len(questions) - practiced,
    }


def _tag_for(question: SpeakingPrompt) -> str:
    tags = question.subscene_tags_json or []
    return str(tags[0]).strip() if tags else "综合表达"


def _pick_diverse(
    candidates: list[SpeakingPrompt],
    limit: int,
    selected: list[SpeakingPrompt],
    rng: Random,
    priority: Optional[dict[int, int]] = None,
) -> list[SpeakingPrompt]:
    if limit <= 0 or not candidates:
        return []
    buckets: dict[str, list[SpeakingPrompt]] = {}
    for question in candidates:
        buckets.setdefault(_tag_for(question), []).append(question)
    bucket_list = list(buckets.values())
    rng.shuffle(bucket_list)
    difficulty_counts: dict[str, int] = {}
    for question in selected:
        difficulty_counts[question.difficulty] = difficulty_counts.get(question.difficulty, 0) + 1
    picked: list[SpeakingPrompt] = []
    while len(picked) < limit:
        progressed = False
        for bucket in bucket_list:
            if len(picked) >= limit:
                break
            if not bucket:
                continue
            lowest = min(
                difficulty_counts.get(question.difficulty, 0)
                for question in bucket
            )
            options = [
                question for question in bucket
                if difficulty_counts.get(question.difficulty, 0) == lowest
            ]
            if priority is None:
                question = options[0] if len(options) == 1 else rng.choice(options)
            else:
                question = min(options, key=lambda item: priority.get(item.id, item.id))
            bucket.remove(question)
            difficulty_counts[question.difficulty] = difficulty_counts.get(question.difficulty, 0) + 1
            picked.append(question)
            progressed = True
        if not progressed:
            break
    return picked


def select_round_questions(
    db: Session,
    openid: str,
    category: SpeakingScene,
    *,
    rng: Optional[Random] = None,
) -> list[SpeakingPrompt]:
    rng = rng or SystemRandom()
    questions = published_questions(db, category.id)
    if len(questions) < ROUND_SIZE:
        raise InsufficientQuestions(len(questions))
    history = _question_history(db, openid, (question.id for question in questions))
    new_questions = [question for question in questions if question.id not in history]
    rng.shuffle(new_questions)
    new_priority = {question.id: index for index, question in enumerate(new_questions)}
    low_score = [
        question for question in questions
        if question.id in history
        and history[question.id].latest_session_score < LOW_SCORE_THRESHOLD
    ]
    low_score.sort(key=lambda question: (
        history[question.id].latest_session_score,
        history[question.id].last_practiced_at,
        question.id,
    ))
    stale = [
        question for question in questions
        if question.id in history
        and history[question.id].latest_session_score >= LOW_SCORE_THRESHOLD
    ]
    stale.sort(key=lambda question: (
        history[question.id].last_practiced_at,
        question.id,
    ))
    low_priority = {question.id: index for index, question in enumerate(low_score)}
    stale_priority = {question.id: index for index, question in enumerate(stale)}

    selected: list[SpeakingPrompt] = []
    for tier, priority in (
        (new_questions, new_priority),
        (low_score, low_priority),
        (stale, stale_priority),
    ):
        remaining = ROUND_SIZE - len(selected)
        if remaining <= 0:
            break
        selected.extend(_pick_diverse(
            list(tier),
            min(remaining, len(tier)),
            selected,
            rng,
            priority,
        ))
    if len(selected) != ROUND_SIZE:
        raise InsufficientQuestions(len(selected))
    return selected


def question_snapshot(question: SpeakingPrompt, sequence: int) -> dict:
    return {
        "prompt_id": question.id,
        "sequence": sequence,
        "chinese_text": question.chinese_text,
        "communicative_intent": question.communicative_intent,
        "reference_answers": list(question.reference_answers_json or []),
        "key_language": list(question.key_language_json or []),
        "difficulty": question.difficulty,
        "subscene_tags": list(question.subscene_tags_json or []),
        "register": question.register,
        "version": question.version,
    }
