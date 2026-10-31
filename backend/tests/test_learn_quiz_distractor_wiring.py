"""学习题干扰项与 quiz_hard 缓存的接线契约。

学习侧的 13 种题型应映射到同形 quiz 题型并以 scope="quiz" 读取注入缓存；
未映射题型维持 scope="learn"（不存在的键，走池内候选）。
"""
import asyncio
import os
import sys
from pathlib import Path
from unittest.mock import patch

os.environ.setdefault("DATABASE_URL", "sqlite:////tmp/easyspeak-learn-wiring-test.db")

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.models.phrase import Phrase
from app.models.word import Word
from app.routers import learn
from app.routers.learn import LEARN_TO_QUIZ_QUESTION_TYPE, _learn_distractors


def _capture_call(**quiz_kwargs) -> dict:
    captured: dict = {}

    async def fake_get(db, *, scope, item_id, question_type, **rest):
        captured.update(scope=scope, item_id=item_id, question_type=question_type, rest=rest)
        return ["干扰一", "干扰二", "干扰三"]

    with patch.object(learn, "get_challenging_distractors", fake_get):
        asyncio.run(_learn_distractors(None, **quiz_kwargs))
    return captured


class LearnQuizDistractorWiringTest:
    def test_mapped_types_use_quiz_scope_and_quiz_question_type(self):
        for learn_type, quiz_type in LEARN_TO_QUIZ_QUESTION_TYPE.items():
            captured = _capture_call(
                item_id=99,
                question_type=learn_type,
                correct="答案",
                target_language="zh",
                fallback_pool=["候选"],
                prompt="题干",
            )
            assert captured["scope"] == "quiz", learn_type
            assert captured["question_type"] == quiz_type, learn_type
            assert captured["item_id"] == 99

    def test_unmapped_type_keeps_learn_scope(self):
        captured = _capture_call(
            item_id=1,
            question_type="learn_future_unknown_type",
            correct="答案",
            target_language="zh",
            fallback_pool=["候选"],
            prompt="题干",
        )
        assert captured["scope"] == "learn"
        assert captured["question_type"] == "learn_future_unknown_type"

    def test_phrase_meaning_quiz_receives_quiz_distractors(self):
        phrase = Phrase(id=7, content_id=1, phrase="grab a bite", meaning="吃点东西", explanation="x")

        async def fake_get(db, *, scope, item_id, question_type, **rest):
            assert scope == "quiz"
            assert question_type == "phrase_meaning_choice"
            assert item_id == 7
            return ["含义甲", "含义乙", "含义丙"]

        with patch.object(learn, "get_challenging_distractors", fake_get), \
                patch.object(learn.random, "shuffle", lambda items: None):
            quiz = asyncio.run(learn._phrase_stage2_quiz(phrase, 0, "吃点东西", ["e1"], ["grab a bite"], None))
        option_texts = [o.text for o in quiz.options]
        assert "吃点东西" in option_texts
        assert "含义甲" in option_texts and "含义丙" in option_texts

    def test_word_phonetic_quiz_maps_to_phonetic_choice(self):
        word = Word(id=13, content_id=1, word="latte", meaning="拿铁", phonetic="/ˈlɑːteɪ/")

        async def fake_get(db, *, scope, item_id, question_type, **rest):
            assert scope == "quiz"
            assert question_type == "word_phonetic_choice"
            assert item_id == 13
            return ["latter", "litre", "lotus"]

        with patch.object(learn, "get_challenging_distractors", fake_get), \
                patch.object(learn.random, "shuffle", lambda items: None):
            quiz = asyncio.run(learn._word_stage2_quiz(word, 1, ["含义"], ["latte", "latter"], None))
        option_texts = [o.text for o in quiz.options]
        assert "latte" in option_texts and "latter" in option_texts


if __name__ == "__main__":
    t = LearnQuizDistractorWiringTest()
    for name in dir(t):
        if name.startswith("test_"):
            getattr(t, name)()
    print("all learn wiring tests passed")
