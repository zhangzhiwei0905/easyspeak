"""Isolated no-network smoke check for v0.28.21 quiz generation & result metadata."""

from datetime import date, datetime, timezone
import json
import os
import random
import socket
from types import SimpleNamespace

if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Release smoke requires DATABASE_URL=sqlite://")
os.environ.update(
    DEBUG="false",
    ADMIN_API_KEY="v02821-smoke-admin",
    SMTP_HOST="",
    SMTP_USER="",
    SMTP_PASSWORD="",
    ALIYUN_PNS_KEY_ID="",
    ALIYUN_PNS_KEY_SECRET="",
    ALIYUN_PNS_SIGN_NAME="",
    OTP_DEV_ALLOW="false",
    OSS_BUCKET="",
)


def no_network(*args, **kwargs):
    raise RuntimeError("Network access forbidden in release smoke")


socket.create_connection = no_network
socket.socket.connect = no_network
socket.socket.connect_ex = no_network

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.database as app_db
import app.main as app_main
import app.utils.conversation_schema as conv_schema
import app.utils.memory_schema as mem_schema
import app.utils.speaking_seed as spk_seed
from app.config import get_settings
from app.models.daily import DailyContent
from app.models.memory import MemoryPolicy
from app.models.phrase import Phrase
from app.models.user import User
from app.models.word import Word
from app.routers import quiz
from app.routers.auth import create_token
from app.schemas.quiz import QuizGenerateRequest, QuizQuestion, QuizResultItem
from app.utils import gen_jobs
from app.utils.phrase_meaning import get_phrase_short_meaning

get_settings.cache_clear()
settings = get_settings()
if settings.APP_VERSION != "0.28.21":
    raise RuntimeError(f"Expected APP_VERSION=0.28.21, got {settings.APP_VERSION}")

# 1. Verify all 9 builders & legacy compatibility
random.seed(0)


def _phrase_obj(identifier, text, meaning):
    return SimpleNamespace(
        id=identifier,
        phrase=text,
        meaning=meaning,
        explanation="在咖啡馆或日常场景中使用的表达",
        example_1="We can check in early.",
        example_2=None,
        example_3=None,
        example_1_cn=None,
        example_2_cn=None,
    )


def _word_obj(identifier, text, meaning):
    return SimpleNamespace(
        id=identifier,
        word=text,
        meaning=meaning,
        phonetic="/test/",
        example="The receipt is on the table.",
        usage_note="常见高频词汇",
        context_meanings='[{"context":"日常","meaning":"小票"}]' if identifier == 1 else None,
    )


sample_phrase = _phrase_obj(1, "check in", "办理入住")
sample_word = _word_obj(1, "receipt", "收据")
phrase_pool = [sample_phrase, _phrase_obj(2, "check out", "退房"), _phrase_obj(3, "book a room", "订房"), _phrase_obj(4, "front desk", "前台")]
word_pool = [sample_word, _word_obj(2, "recipe", "食谱"), _word_obj(3, "passport", "护照"), _word_obj(4, "luggage", "行李")]
built = [
    quiz._build_phrase_meaning_question(sample_phrase, phrase_pool),
    quiz._build_word_phonetic_question(sample_word, word_pool),
    quiz._build_word_meaning_question(sample_word, word_pool),
    quiz._build_meaning_to_word_question(sample_word, word_pool),
    quiz._build_word_context_question(sample_word, word_pool),
    quiz._build_phrase_fill_input_question(sample_phrase, phrase_pool),
    quiz._build_phrase_listening_question(sample_phrase, phrase_pool),
    quiz._build_meaning_to_phrase_question(sample_phrase, phrase_pool),
    quiz._build_phrase_reorder_question(sample_phrase),
]
assert len(built) == 9 and all(item is not None for item in built)
for q in built:
    expected = sample_word.meaning if q.item_type == "word" else get_phrase_short_meaning(sample_phrase)
    assert q.meaning == expected and q.tts_text

# Validate 10/20/50 request range & backward-compatible QuizResultItem
assert QuizGenerateRequest(mode="random", question_count=50).question_count == 50
legacy_item = QuizResultItem.model_validate({
    "question_id": 1,
    "question_type": "word_meaning_choice",
    "prompt": "receipt 是什么意思？",
    "user_answer": "收据",
    "correct_answer": "收据",
    "correct": True,
})
assert legacy_item.tts_text is None and legacy_item.meaning is None and legacy_item.explanation is None

# 2. Verify FastAPI health, /quiz/generate (20 questions, no network), and /quiz/submit review metadata
smoke_engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
smoke_sessions = sessionmaker(bind=smoke_engine, expire_on_commit=False, autoflush=False)

app_db.engine = smoke_engine
app_db.SessionLocal = smoke_sessions
app_main.engine = smoke_engine
conv_schema.engine = smoke_engine
mem_schema.engine = smoke_engine
spk_seed.engine = smoke_engine
gen_jobs.SessionLocal = smoke_sessions


def _iter_db():
    with smoke_sessions() as db:
        yield db


app_main.app.dependency_overrides[app_db.get_db] = _iter_db

with TestClient(app_main.app) as client:
    health = client.get("/api/v1/health")
    if health.status_code != 200 or health.json() != {"status": "ok", "version": "0.28.21"}:
        raise RuntimeError(f"Unexpected health: {health.status_code} {health.text}")

    with smoke_sessions() as db:
        db.add(MemoryPolicy(id=1, mode="disabled"))
        db.add(User(openid="v02821-smoke", study_streak=1, total_study_days=1, last_study_date=date(2026, 12, 16)))
        c = DailyContent(
            id=1,
            date=date(2026, 5, 31),
            theme_zh="咖啡点单",
            theme_en="Ordering Coffee",
            category="life",
            category_zh="生活场景",
            status="published",
        )
        db.add(c)
        db.flush()
        for idx in range(1, 7):
            db.add(Phrase(
                id=idx,
                content_id=c.id,
                phrase=f"take it easy {idx}",
                meaning=f"放轻松 {idx}",
                explanation=f"常用于安慰别人保持冷静 {idx}",
                example_1=f"Please take it easy {idx} today.",
                example_1_cn=f"今天放轻松 {idx}。",
                sort_order=idx,
            ))
            db.add(Word(
                id=idx,
                content_id=c.id,
                word=f"latte{idx}",
                phonetic=f"/lɑːteɪ{idx}/",
                part_of_speech="n.",
                meaning=f"拿铁 {idx}",
                example=f"I want a latte{idx}.",
                usage_note=f"常见咖啡饮品 {idx}",
                sort_order=idx,
            ))
        db.commit()

    token = create_token("v02821-smoke")
    headers = {"Authorization": f"Bearer {token}"}

    gen_res = client.post("/api/v1/quiz/generate", headers=headers, json={"mode": "random", "question_count": 20})
    if gen_res.status_code != 200:
        raise RuntimeError(f"Unexpected generate status: {gen_res.status_code} {gen_res.text}")
    questions = [QuizQuestion.model_validate(item) for item in gen_res.json()]
    if len(questions) != 20:
        raise RuntimeError(f"Expected 20 random questions, got {len(questions)}")

    sub_res = client.post(
        "/api/v1/quiz/submit",
        headers=headers,
        json={
            "answers": [
                {"question_id": 1, "question_type": "phrase_meaning_choice", "answer": "错误"},
                {"question_id": 1, "question_type": "word_meaning_choice", "answer": "拿铁 1"},
            ]
        },
    )
    if sub_res.status_code != 200:
        raise RuntimeError(f"Unexpected submit status: {sub_res.status_code} {sub_res.text}")
    details = sub_res.json()["details"]
    if len(details) != 2:
        raise RuntimeError(f"Expected 2 submit details, got {len(details)}")
    if details[0]["tts_text"] != "take it easy 1" or details[0]["meaning"] != "放轻松 1" or not details[0]["explanation"]:
        raise RuntimeError(f"Phrase submit metadata mismatch: {details[0]}")
    if details[1]["tts_text"] != "latte1" or details[1]["meaning"] != "拿铁 1" or not details[1]["explanation"]:
        raise RuntimeError(f"Word submit metadata mismatch: {details[1]}")

print(json.dumps({
    "status": "ok",
    "version": "0.28.21",
    "health": health.json(),
    "builders": len(built),
    "random_20_generated": len(questions),
    "submit_review_metadata_verified": True,
    "production_database_touched": False,
}))
