"""Network-free smoke for formal learning, Quiz wrongs and daily completion."""

from datetime import date, datetime, timedelta, timezone
import json
import os
import socket
from unittest.mock import patch


if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Learning/review smoke requires DATABASE_URL=sqlite://")
os.environ["DEBUG"] = "false"


def no_network(*args, **kwargs):
    raise RuntimeError("Network access forbidden in learning/review smoke")


socket.create_connection = no_network
socket.socket.connect = no_network
socket.socket.connect_ex = no_network

import app.models  # noqa: E402,F401
from app.database import Base  # noqa: E402
from app.models.daily import DailyContent  # noqa: E402
from app.models.memory import MemoryPolicy, MemoryState  # noqa: E402
from app.models.phrase import Phrase  # noqa: E402
from app.models.quiz import QuizRecord  # noqa: E402
from app.models.user import User, UserProgress  # noqa: E402
from app.models.word import Word  # noqa: E402
from app.routers.quiz import _latest_wrong_pairs  # noqa: E402
from app.schemas.learn import LearnReportResponse, LearnSessionRequest  # noqa: E402
from app.utils.learning_progress import course_learning_progress  # noqa: E402
from app.utils.memory import CheckEvidence, apply_memory_outcome, open_memory_assessment  # noqa: E402
from app.utils.memory_projection import public_memory  # noqa: E402
from pydantic import ValidationError  # noqa: E402
from sqlalchemy import create_engine  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402


NOW = datetime(2026, 11, 12, 4, tzinfo=timezone.utc)
DAY = date(2026, 11, 12)


class Clock(datetime):
    @classmethod
    def now(cls, tz=None):
        return NOW.astimezone(tz) if tz else NOW.replace(tzinfo=None)


engine = create_engine("sqlite://")
Base.metadata.create_all(engine)
db = Session(engine)
user = User(openid="release-smoke")
content = DailyContent(id=1, date=DAY - timedelta(days=1), theme_zh="验收", theme_en="Smoke",
    category="daily", category_zh="日常", status="published")
db.add_all([user, content, MemoryPolicy(id=1, mode="active")])
db.flush()
db.add_all([
    Word(id=1, content_id=1, word="refill", meaning="续杯"),
    Phrase(id=1, content_id=1, phrase="check in", meaning="登记", explanation="登记"),
    MemoryState(openid=user.openid, item_type="word", item_id=1, word_id=1,
        step=1, due_on=DAY, acquired_on=DAY - timedelta(days=2), acquired_at=NOW, version=1),
    MemoryState(openid=user.openid, item_type="phrase", item_id=1, phrase_id=1,
        step=0, due_on=DAY, acquired_on=DAY - timedelta(days=1), acquired_at=NOW, version=1),
    UserProgress(openid=user.openid, word_id=1, mastery=1),
    QuizRecord(openid=user.openid, quiz_type="word_meaning_choice", question_id=1,
        correct=False, answered_at=NOW - timedelta(seconds=2)),
    QuizRecord(openid=user.openid, quiz_type="word_context_choice", question_id=1,
        correct=True, answered_at=NOW - timedelta(seconds=1)),
    QuizRecord(openid=user.openid, quiz_type="phrase_meaning_choice", question_id=1,
        correct=False, answered_at=NOW),
])
db.commit()

with patch("app.utils.publication.datetime", Clock):
    projection = public_memory(db, user.openid, NOW)
    assert {(item.state.item_type, item.state.item_id) for item in projection.items} == {("word", 1)}
    assert _latest_wrong_pairs(user, db) == [(1, "phrase_meaning_choice")]
    open_memory_assessment(db, user, "quiz-pass", "quiz", {("word", 1): ["answer"]}, NOW)
    quiz = apply_memory_outcome(db, user, "quiz-pass", "word", 1, [CheckEvidence("answer", True)], NOW)
    assert quiz.current["step"] == 1 and quiz.current["due_on"] == DAY.isoformat()
    open_memory_assessment(db, user, "review-pass", "review", {("word", 1): ["answer"]}, NOW)
    review = apply_memory_outcome(db, user, "review-pass", "word", 1, [CheckEvidence("answer", True)], NOW)
    assert review.current["step"] == 2
    assert review.current["due_on"] == (DAY + timedelta(days=7)).isoformat()

progress = course_learning_progress(db, user.openid, content)
assert progress["words_learned"] == 1 and progress["phrases_learned"] == 0
assert progress["daily_completed"] is False
response = LearnReportResponse(study_streak=0, total_study_days=0, daily_completed=False)
assert LearnReportResponse.model_validate_json(response.model_dump_json()).daily_completed is False
try:
    LearnSessionRequest(content_id=1, learn_type="invalid")
except ValidationError:
    pass
else:
    raise AssertionError("Invalid learning type accepted")

print(json.dumps({
    "isolated_learning_review_smoke": "passed",
    "formal_membership": True,
    "quiz_wrong_projection": True,
    "review_only_promotion": True,
    "daily_completed_schema": True,
    "production_database_touched": False,
}))
