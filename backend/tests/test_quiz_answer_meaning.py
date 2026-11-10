"""Canonical post-answer meaning contract for every shared quiz/review builder."""
import os
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
os.environ.setdefault("DATABASE_URL", "sqlite://")

from app.models.phrase import Phrase
from app.models.word import Word
from app.routers import quiz
from app.schemas.quiz import QuizQuestion
from app.utils.phrase_meaning import get_phrase_short_meaning


class QuizAnswerMeaningTest(unittest.TestCase):
    def test_all_nine_builders_serialize_canonical_target_meaning(self):
        phrase = Phrase(id=1, phrase="check in", meaning="办理入住", explanation="在酒店登记入住的用法", example_1="We need to check in at the hotel.")
        word = Word(id=1, word="reservation", phonetic="/rez/", meaning="预订", usage_note="用于酒店预订", context_meanings='[{"context":"酒店","meaning":"预订记录"}]')
        phrase_pool = [phrase, Phrase(id=2, phrase="check out", meaning="退房"), Phrase(id=3, phrase="book a room", meaning="订房"), Phrase(id=4, phrase="front desk", meaning="前台")]
        word_pool = [word, Word(id=2, word="reception", meaning="接待处"), Word(id=3, word="luggage", meaning="行李"), Word(id=4, word="passport", meaning="护照")]
        questions = [
            quiz._build_phrase_meaning_question(phrase, phrase_pool),
            quiz._build_word_phonetic_question(word, word_pool),
            quiz._build_word_meaning_question(word, word_pool),
            quiz._build_meaning_to_word_question(word, word_pool),
            quiz._build_word_context_question(word, word_pool),
            quiz._build_phrase_fill_input_question(phrase, phrase_pool),
            quiz._build_phrase_listening_question(phrase, phrase_pool),
            quiz._build_meaning_to_phrase_question(phrase, phrase_pool),
            quiz._build_phrase_reorder_question(phrase),
        ]
        self.assertEqual({q.question_type for q in questions if q}, set(quiz.DEFAULT_QUESTION_TYPES))
        for question in questions:
            self.assertIsNotNone(question)
            with self.subTest(question_type=question.question_type):
                expected = word.meaning if question.item_type == "word" else get_phrase_short_meaning(phrase)
                self.assertEqual(question.meaning, expected)
                self.assertEqual(QuizQuestion.model_validate_json(question.model_dump_json()).meaning, expected)
                self.assertNotEqual(question.meaning, question.explanation)
        context = next(q for q in questions if q.question_type == "word_context_choice")
        self.assertEqual(context.accepted_answers, ["预订记录"])
        self.assertEqual(context.meaning, "预订")

    def test_old_payload_remains_valid_without_inventing_meaning(self):
        payload = {"question_id": 1, "question_type": "word_phonetic_choice", "interaction_type": "choice", "prompt": "/rez/", "hint": "legacy hint"}
        self.assertIsNone(QuizQuestion.model_validate(payload).meaning)
        payload["meaning"] = None
        self.assertIsNone(QuizQuestion.model_validate(payload).meaning)


if __name__ == "__main__":
    unittest.main()
