"""Exercise real quiz builders/schema without a provider, network or production DB."""

import json
import os
import random
import socket
from types import SimpleNamespace

# Refuse an accidentally unisolated invocation before importing application settings.
if os.environ.get("DATABASE_URL") != "sqlite://":
    raise RuntimeError("Feedback smoke requires DATABASE_URL=sqlite://")
os.environ["DEBUG"] = "false"


def no_network(*args, **kwargs):
    raise RuntimeError("Network access forbidden in feedback smoke")


socket.create_connection = no_network
socket.socket.connect = no_network
socket.socket.connect_ex = no_network

from app.routers import quiz
from app.schemas.quiz import QuizQuestion
from app.utils.phrase_meaning import get_phrase_short_meaning

# Builders consume attributes, not ORM persistence. Data-only fixtures avoid tying
# this narrow patch's smoke to unrelated live model constructor/schema revisions.
def phrase(identifier, text, meaning):
    return SimpleNamespace(
        id=identifier, phrase=text, meaning=meaning, explanation="在酒店登记入住的用法",
        example_1="We need to check in at the hotel.", example_2=None, example_3=None,
        example_1_cn=None, example_2_cn=None,
    )


def word(identifier, text, meaning):
    return SimpleNamespace(
        id=identifier, word=text, meaning=meaning, phonetic="/rez/",
        example="I have a reservation.", usage_note="用于酒店预订",
        context_meanings='[{"context":"酒店","meaning":"预订记录"}]' if identifier == 1 else None,
    )


random.seed(0)
target_phrase = phrase(1, "check in", "办理入住")
target_word = word(1, "reservation", "预订")
phrases = [target_phrase, phrase(2, "check out", "退房"), phrase(3, "book a room", "订房"), phrase(4, "front desk", "前台")]
words = [target_word, word(2, "reception", "接待处"), word(3, "luggage", "行李"), word(4, "passport", "护照")]
questions = [
    quiz._build_phrase_meaning_question(target_phrase, phrases),
    quiz._build_word_phonetic_question(target_word, words),
    quiz._build_word_meaning_question(target_word, words),
    quiz._build_meaning_to_word_question(target_word, words),
    quiz._build_word_context_question(target_word, words),
    quiz._build_phrase_fill_input_question(target_phrase, phrases),
    quiz._build_phrase_listening_question(target_phrase, phrases),
    quiz._build_meaning_to_phrase_question(target_phrase, phrases),
    quiz._build_phrase_reorder_question(target_phrase),
]
assert len(questions) == 9 and all(question is not None for question in questions)
assert {question.question_type for question in questions} == set(quiz.DEFAULT_QUESTION_TYPES)
for question in questions:
    expected = target_word.meaning if question.item_type == "word" else get_phrase_short_meaning(target_phrase)
    assert question.meaning == expected, question.question_type
    assert QuizQuestion.model_validate_json(question.model_dump_json()).meaning == expected
    assert question.meaning != question.explanation
context = next(question for question in questions if question.question_type == "word_context_choice")
assert context.accepted_answers == ["预订记录"] and context.meaning == "预订"
legacy = {"question_id": 1, "question_type": "word_phonetic_choice", "interaction_type": "choice", "prompt": "/rez/", "hint": "legacy hint"}
assert QuizQuestion.model_validate(legacy).meaning is None
assert QuizQuestion.model_validate({**legacy, "meaning": None}).meaning is None
target_word.meaning = None
assert quiz._build_word_phonetic_question(target_word, words).meaning is None
print(json.dumps({"isolated_feedback_smoke": "passed", "builders": len(questions),
                  "canonical_meanings": True, "legacy_nullable": True,
                  "context_answer_distinct": True, "production_database_touched": False}))
