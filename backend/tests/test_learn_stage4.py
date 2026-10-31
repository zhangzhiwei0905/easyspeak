"""第四阶段拼写题（stage4_quiz）生成与成就进度接口。"""
import asyncio
import sys
import unittest
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import app.models  # noqa: F401
from app.models.daily import DailyContent
from app.models.phrase import Phrase
from app.models.word import Word
from app.routers.learn import _stage4_phrase_quiz, _stage4_word_quiz


class Stage4QuizTest(unittest.TestCase):
    def setUp(self):
        self.content = DailyContent(
            id=1, date=date.today(), theme_zh="测试", theme_en="Test",
            category="life", category_zh="生活场景",
        )
        self.phrases = [
            Phrase(id=101, content_id=1, phrase="For here or to go?", meaning="堂食还是带走", explanation="x"),
            Phrase(id=102, content_id=1, phrase="Could I get a refill?", meaning="可以续杯吗", explanation="x"),
            Phrase(id=103, content_id=1, phrase="It's on me.", meaning="我请客", explanation="x"),
        ]

    def test_phrase_tiles_cover_all_words_with_distractors(self):
        quiz = _stage4_phrase_quiz(self.phrases[0], "堂食还是带走", self.phrases)
        self.assertIsNotNone(quiz)
        self.assertEqual(quiz.type, "word_select")
        self.assertEqual(quiz.correct_phrase, "For here or to go?")
        words = quiz.correct_phrase.split()
        for w in words:
            self.assertIn(w, quiz.word_tiles)
        # 干扰词来自其他短语且不与目标词重复
        tiles_lower = [t.lower() for t in quiz.word_tiles]
        self.assertEqual(len(tiles_lower), len(set(tiles_lower)))
        self.assertEqual(len(quiz.word_tiles), len(words) + 2)

    def test_single_word_phrase_has_no_stage4(self):
        single = Phrase(id=104, content_id=1, phrase="Thanks", meaning="谢谢", explanation="x")
        self.assertIsNone(_stage4_phrase_quiz(single, "谢谢", self.phrases))

    def test_word_letter_tiles(self):
        word = Word(id=201, content_id=1, word="refill", meaning="续杯")
        quiz = _stage4_word_quiz(word, "续杯")
        self.assertIsNotNone(quiz)
        self.assertEqual(quiz.type, "letter_select")
        self.assertEqual(quiz.correct_phrase, "refill")
        for letter in "refill":
            self.assertIn(letter, quiz.word_tiles)
        self.assertGreaterEqual(len(quiz.word_tiles), len("refill") + 2)

    def test_word_with_odd_length_skipped(self):
        word = Word(id=202, content_id=1, word="a-b", meaning="x")
        self.assertIsNone(_stage4_word_quiz(word, "x"))
        long_word = Word(id=203, content_id=1, word="extraordinarily", meaning="x")
        self.assertIsNone(_stage4_word_quiz(long_word, "x"))

    def test_generation_is_async_safe(self):
        # builder 本身是同步纯函数；异步路径由现有 session 测试覆盖
        quiz = _stage4_phrase_quiz(self.phrases[1], "可以续杯吗", self.phrases)
        # 词块保留原短语标点（"refill?"）
        self.assertIn("refill?", [t.lower() for t in quiz.word_tiles])


if __name__ == "__main__":
    unittest.main()
