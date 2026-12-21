"""Activity adapters: immutable issued questions, server grading, and narrow history claims.

Caller begins AchievementEvent (user lock) before admission and owns rollback/commit.
Neither the adapter nor the core commits. No activity percentage is scheduling evidence.
"""
from dataclasses import asdict
from datetime import datetime
from functools import wraps
from inspect import iscoroutinefunction, signature
import uuid

from fastapi import HTTPException
from sqlalchemy import update
from sqlalchemy.orm import Session

from app.models.daily import DailyContent
from app.models.memory import MemoryActivityReceipt, MemoryPolicy
from app.models.memory_activity import MemoryActivity, MemoryActivityAnswer
from app.models.phrase import Phrase
from app.models.user import User
from app.models.word import Word
from app.schemas.memory_activity import MemorySubmission
from app.utils.memory import (
    CheckEvidence, MemoryConflict, MemoryDisabled, apply_known_mastery,
    apply_memory_outcome, apply_review_skip_mastery, claim_memory_activity,
    open_memory_assessment, reference_memory_receipt,
)
from app.utils.activity import _shanghai_date
from app.utils.publication import public_item, study_business_date


def activity_transaction(handler):
    if iscoroutinefunction(handler):
        @wraps(handler)
        async def async_guarded(*args, **kwargs):
            try:
                return await handler(*args, **kwargs)
            except Exception as error:
                activity_error(signature(handler).bind(*args, **kwargs).arguments["db"], error)

        return async_guarded

    @wraps(handler)
    def sync_guarded(*args, **kwargs):
        try:
            return handler(*args, **kwargs)
        except Exception as error:
            activity_error(signature(handler).bind(*args, **kwargs).arguments["db"], error)

    return sync_guarded


def policy_mode(db: Session) -> str:
    """User lock must already be held; fence even legacy/disabled admission to commit."""
    if db.get_bind().dialect.name == "sqlite":
        db.execute(update(MemoryPolicy).where(MemoryPolicy.id == 1).values(
            mode=MemoryPolicy.mode,
        ).execution_options(synchronize_session=False))
    row = db.query(MemoryPolicy).filter_by(id=1).populate_existing().with_for_update(read=True).one_or_none()
    return row.mode if row else "disabled"


def normalize_answer(answer: str) -> str:
    return " ".join(answer.strip().lower().split())


def public_typed_item(db: Session, item_type: str, item_id: int):
    if item_type not in ("word", "phrase"):
        raise ValueError("invalid typed item")
    model = Word if item_type == "word" else Phrase
    row = db.query(model).filter(model.id == item_id, public_item(model)).first()
    if row is None:
        raise ValueError("missing or nonpublic memory item")
    return row


def existing_activity(db: Session, user: User, activity_id: str, source: str):
    row = db.query(MemoryActivity).filter_by(openid=user.openid, activity_id=activity_id).one_or_none()
    if row:
        if row.source != source:
            raise MemoryConflict("activity source changed")
        for check in row.manifest["checks"]:
            public_typed_item(db, check["item_type"], check["item_id"])
    return row


def enforce_learn_activity_window(db: Session, activity, now: datetime):
    """Expired drafts stay sealed unless the whole-lesson progress was already accepted."""
    context = activity.manifest.get("context", {})
    content = db.query(DailyContent).filter_by(id=context.get("content_id")).first()
    if content is None or content.date == study_business_date(now):
        return
    accepted = db.query(MemoryActivityReceipt.id).filter_by(
        openid=activity.openid,
        activity_id=activity.activity_id,
        source="learn",
        part="progress",
    ).first()
    if accepted is None:
        raise ValueError("课程已超过学习时间，未完成的草稿不能继续学习")


def issue_activity(db: Session, user: User, activity_id: str, source: str,
                   checks: list[dict], context: dict, response, now: datetime):
    """Fix actual fallback questions and grading keys before returning any answers."""
    if existing_activity(db, user, activity_id, source):
        raise MemoryConflict("activity already issued")
    grouped = {}
    for check in checks:
        key = (check["item_type"], check["item_id"])
        grouped.setdefault(key, []).append(check["check_id"])
    open_memory_assessment(db, user, activity_id, source, grouped, now)
    row = MemoryActivity(openid=user.openid, activity_id=activity_id, source=source,
                         manifest={"checks": checks, "context": context}, response=response, opened_at=now)
    db.add(row)
    db.flush()
    return row


def grade_answer(check: dict, answer) -> CheckEvidence:
    if check["kind"] == "recall":
        if type(answer.answer) is not bool and not answer.skipped:
            raise ValueError("recall requires remember/not-yet self-report")
        correct = answer.answer if type(answer.answer) is bool else False
    else:
        if not isinstance(answer.answer, str) and not answer.skipped:
            raise ValueError("question requires actual answer text")
        correct = isinstance(answer.answer, str) and normalize_answer(answer.answer) in {
            normalize_answer(value) for value in check["accepted_answers"]
        }
    return CheckEvidence(answer.check_id, correct, answer.revealed, answer.skipped)


def apply_submission(db: Session, user: User, payload: MemorySubmission, source: str,
                     now: datetime, *, checkpoint=False, complete=False) -> tuple[MemoryActivity, list[dict]]:
    if payload.source != source:
        raise ValueError("activity source mismatch")
    activity = existing_activity(db, user, payload.activity_id, source)
    if activity is None:
        raise ValueError("server-issued activity is required; refresh this client")
    if source == "learn":
        enforce_learn_activity_window(db, activity, now)
    checks_by_item = {}
    for check in activity.manifest["checks"]:
        checks_by_item.setdefault((check["item_type"], check["item_id"]), {})[check["check_id"]] = check
    submitted_keys = [(item.item_type, item.item_id) for item in payload.items]
    if len(set(submitted_keys)) != len(submitted_keys):
        raise ValueError("duplicate submitted item")
    if complete and set(submitted_keys) != set(checks_by_item):
        raise ValueError("final save requires every issued item")
    decisions = []
    for item in payload.items:
        required = checks_by_item.get((item.item_type, item.item_id))
        if not required:
            raise ValueError("item was not issued")
        if item.known and item.mastered_30d:
            raise ValueError("cannot combine known and mastered_30d")
        if item.mastered_30d:
            if source != "review" or checkpoint:
                raise ValueError("mastered_30d skip is only allowed when completing a review item")
            if item.receipt_id is not None or item.answers or item.completion_answers:
                raise ValueError("mastered_30d skip cannot include answers or receipt_id")
            decision = apply_review_skip_mastery(db, user, payload.activity_id, item.item_type, item.item_id, now)
            decisions.append({"item_type": item.item_type, "item_id": item.item_id, **asdict(decision)})
            continue
        if item.known:
            if source != "learn" or checkpoint:
                raise ValueError("known skip is only allowed when finalizing a learn session")
            final_answers = item.completion_answers if item.receipt_id is not None else item.answers
            ids = [a.check_id for a in final_answers]
            if len(set(ids)) != len(ids) or not set(ids).issubset(required):
                raise ValueError("unknown or duplicate question")
            if item.receipt_id is not None:
                if item.answers:
                    raise ValueError("receipt reference cannot rewrite evidence")
                decision = reference_memory_receipt(db, user, payload.activity_id, item.item_type, item.item_id, now)
                if decision.receipt_id != item.receipt_id:
                    raise ValueError("receipt does not belong to this item")
                for answer in item.completion_answers:
                    grade_answer(required[answer.check_id], answer)
                    remember_first_answer(db, activity, answer)
            else:
                if item.completion_answers:
                    raise ValueError("completion answers require an existing sealed receipt")
                for answer in item.answers:
                    grade_answer(required[answer.check_id], answer)
                    remember_first_answer(db, activity, answer)
                decision = apply_known_mastery(db, user, payload.activity_id, item.item_type, item.item_id, now)
            decisions.append({"item_type": item.item_type, "item_id": item.item_id, **asdict(decision)})
            continue
        final_answers = item.completion_answers if item.receipt_id is not None else item.answers
        if not checkpoint and {a.check_id for a in final_answers} != set(required):
            raise ValueError("final item requires all issued first answers or explicit skips")
        if len({a.check_id for a in final_answers}) != len(final_answers):
            raise ValueError("duplicate completion question")
        if item.receipt_id is not None:
            if item.answers or checkpoint:
                raise ValueError("receipt reference cannot rewrite evidence")
            decision = reference_memory_receipt(db, user, payload.activity_id, item.item_type, item.item_id, now)
            if decision.receipt_id != item.receipt_id:
                raise ValueError("receipt does not belong to this item")
            for answer in item.completion_answers:
                grade_answer(required[answer.check_id], answer)
                remember_first_answer(db, activity, answer)
        else:
            if item.completion_answers:
                raise ValueError("completion answers require an existing sealed receipt")
            ids = [answer.check_id for answer in item.answers]
            if len(set(ids)) != len(ids) or not set(ids).issubset(required):
                raise ValueError("unknown or duplicate question")
            for answer in item.answers:
                remember_first_answer(db, activity, answer)
            evidence = [grade_answer(required[answer.check_id], answer) for answer in item.answers]
            if checkpoint and not any(e.correct is False or e.revealed or e.skipped for e in evidence):
                raise ValueError("unfinished positive checkpoints cannot promote")
            decision = apply_memory_outcome(db, user, payload.activity_id, item.item_type, item.item_id, evidence, now)
        decisions.append({"item_type": item.item_type, "item_id": item.item_id, **asdict(decision)})
    return activity, decisions


def claim_final(db, user, payload, source, part, report, decisions, now):
    # Canonical attached payload binds all final stats and the exact item receipts.
    return claim_memory_activity(db, user, payload.activity_id, source, part, {
        "receipts": sorted([d["receipt_id"] for d in decisions]), "report": report,
    }, now)


def legacy_outcomes(db, user, source, items, now):
    """No stable ID means no retroactive exactly-once; unknown positives never promote."""
    activity_id = "legacy:" + uuid.uuid4().hex
    keys = {(kind, item_id): ["legacy_unknown"] for kind, item_id, _ in items}
    open_memory_assessment(db, user, activity_id, source, keys, now)
    return [
        {
            "item_type": kind,
            "item_id": item_id,
            **asdict(apply_memory_outcome(
                db, user, activity_id, kind, item_id,
                [CheckEvidence("legacy_unknown", False if failed else None)], now,
            )),
        }
        for kind, item_id, failed in items
    ]


def activity_error(db, error):
    db.rollback()
    if isinstance(error, HTTPException):
        raise error
    if isinstance(error, (MemoryConflict, MemoryDisabled)):
        raise HTTPException(409, str(error)) from error
    if isinstance(error, ValueError):
        raise HTTPException(422, str(error)) from error
    raise error


def remember_first_answer(db, activity, answer):
    stored = db.query(MemoryActivityAnswer).filter_by(activity_pk=activity.id, check_id=answer.check_id).first()
    payload = answer.model_dump(mode="json")
    if stored is not None:
        if stored.payload != payload:
            raise MemoryConflict("first answer cannot be rewritten")
    else:
        db.add(MemoryActivityAnswer(activity_pk=activity.id, check_id=answer.check_id, payload=payload))
        db.flush()
