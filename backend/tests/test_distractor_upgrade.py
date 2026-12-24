import asyncio
import json
import os
import unittest
from datetime import date
from pathlib import Path
import sys
from unittest.mock import AsyncMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

os.environ["DATABASE_URL"] = "sqlite:////private/tmp/easyspeak-distractor-upgrade-test.db"

import app.models  # noqa: F401
from app.database import Base, get_db
from app.models.daily import DailyContent
from app.models.distractor_cache import DistractorCache
from app.models.phrase import Phrase
from app.models.user import User
from app.models.word import Word
from app.routers import learn, quiz
from app.routers.auth import get_current_user
from app.schemas.quiz import QuizGenerateRequest
from app.utils.distractors import cache_key, clean_distractors, get_challenging_distractors


class DistractorUpgradeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        cls.SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=cls.engine)
        Base.metadata.create_all(bind=cls.engine)

        app = FastAPI()
        app.include_router(learn.router, prefix="/api/v1/learn", tags=["learn"])
        app.include_router(quiz.router, prefix="/api/v1/quiz", tags=["quiz"])

        def override_get_db():
            db = cls.SessionLocal()
            try:
                yield db
            finally:
                db.close()

        def override_get_current_user():
            db = cls.SessionLocal()
            try:
                return db.query(User).filter(User.openid == "test-user").first()
            finally:
                db.close()

        app.dependency_overrides[get_db] = override_get_db
        app.dependency_overrides[get_current_user] = override_get_current_user
        cls.client = TestClient(app)

    def setUp(self):
        Base.metadata.drop_all(bind=self.engine)
        Base.metadata.create_all(bind=self.engine)
        self._seed()

    def _seed(self):
        db = self.SessionLocal()
        db.add(User(openid="test-user"))
        content = DailyContent(id=1, date=date.today(), theme_zh="旅行", theme_en="Travel", category="travel", category_zh="旅行出行")
        db.add(content)
        db.flush()
        phrases = [
            Phrase(id=1, content_id=1, phrase="check in", meaning="办理入住", explanation="到达酒店后登记", example_1="We need to check in at the hotel.", example_1_cn="我们需要在酒店办理入住。"),
            Phrase(id=2, content_id=1, phrase="check out", meaning="退房", explanation="离开酒店时结账", example_1="We check out before noon.", example_1_cn="我们中午前退房。"),
            Phrase(id=3, content_id=1, phrase="book a room", meaning="预订房间", explanation="提前订房", example_1="I want to book a room.", example_1_cn="我想预订房间。"),
            Phrase(id=4, content_id=1, phrase="front desk", meaning="前台", explanation="酒店服务台", example_1="Ask the front desk.", example_1_cn="问前台。"),
        ]
        words = [
            Word(id=1, content_id=1, word="reservation", phonetic="/ˌrezəˈveɪʃn/", part_of_speech="n.", meaning="预订", example="I have a reservation.", usage_note="常用于酒店、餐厅或航班预订。", context_meanings=json.dumps([{"context": "酒店", "meaning": "预订记录", "example": "Your reservation is confirmed."}], ensure_ascii=False)),
            Word(id=2, content_id=1, word="reception", phonetic="/rɪˈsepʃn/", part_of_speech="n.", meaning="接待处", example="Go to reception."),
            Word(id=3, content_id=1, word="luggage", phonetic="/ˈlʌɡɪdʒ/", part_of_speech="n.", meaning="行李", example="Leave your luggage here."),
            Word(id=4, content_id=1, word="passport", phonetic="/ˈpɑːspɔːrt/", part_of_speech="n.", meaning="护照", example="Show your passport."),
        ]
        db.add_all(phrases + words)
        db.commit()
        db.close()

    def test_clean_distractors_filters_duplicates_answer_and_language(self):
        result = clean_distractors("预订", ["预订", "确认预订", "办理入住", "check in", "更改行程", "办理入住"], "zh")
        self.assertEqual(result, ["办理入住", "更改行程"])

    def test_clean_distractors_enforces_answer_shape(self):
        # 单词题：短语形态的干扰项一律剔除（正确答案是单词时选项里混短语一眼假）
        result = clean_distractors(
            "reservation", ["check in", "front desk", "reception", "luggage", "book a room"],
            "en", question_type="meaning_to_word_choice",
        )
        self.assertEqual(result, ["reception", "luggage"])
        # 音标题同属单词题
        result = clean_distractors(
            "reservation", ["reception", "check out", "luggage"],
            "en", question_type="word_phonetic_choice",
        )
        self.assertEqual(result, ["reception", "luggage"])
        # 短语题：单个单词形态的干扰项剔除
        result = clean_distractors(
            "check in", ["reception", "check out", "book a room", "luggage"],
            "en", question_type="meaning_to_phrase_choice",
        )
        self.assertEqual(result, ["check out", "book a room"])
        # 中文释义题不做形态约束
        result = clean_distractors(
            "预订", ["办理入住", "行李"], "zh", question_type="word_meaning_choice",
        )
        self.assertEqual(result, ["办理入住", "行李"])

    def test_forbidden_pool_rejects_unpublished_item_texts_only(self):
        # 黑名单语义：命中未发布条目文本的干扰项被拒；创造性干扰项（不在黑名单）保留
        result = clean_distractors(
            "coffee", ["tea", "futureword", "mocha"], "en",
            question_type="meaning_to_word_choice",
            forbidden_pool=["futureword", "unreleased lesson"],
        )
        self.assertEqual(result, ["tea", "mocha"])

    def test_quiz_validates_cache_and_ai_against_unpublished_items(self):
        db = self.SessionLocal()
        db.add(DistractorCache(
            cache_key=cache_key("quiz", 1, "meaning_to_word_choice"),
            distractors_json=json.dumps(["futureword", "unreleased", "creativepick"]),
        ))
        db.commit()
        pool = ["reception", "luggage", "passport"]
        forbidden = ["futureword", "unreleased", "hiddenword"]

        async def run():
            with patch("app.utils.distractors.generate_hard_distractors", new=AsyncMock(
                return_value=["futureword", "creativepick", "mocha", "latte"],
            )):
                return await get_challenging_distractors(
                    db, scope="quiz", item_id=1,
                    question_type="meaning_to_word_choice", correct="reservation",
                    target_language="en", fallback_pool=pool, forbidden_pool=forbidden,
                )

        # 缓存里只剩 1 个过审值（<3）→ 触发 AI；AI 输出中未发布条目被剔除，创造性项保留
        self.assertEqual(asyncio.run(run()), ["creativepick", "mocha", "latte"])
        db.close()

    def test_fallback_pool_prefers_similar_spelling_for_phonetic_question(self):
        # 音标题兜底：与答案拼写/长度相近的词优先于明显不搭的词
        # （preservation 含 "reservation" 子串，会被防变体规则正确剔除，故用 observation）
        pool = ["cat", "dog", "observation", "reception", "reservation2", "sun"]
        async def run():
            return await get_challenging_distractors(
                None,
                scope="learn",
                item_id=1,
                question_type="word_phonetic_choice",
                correct="reservation",
                target_language="en",
                fallback_pool=pool,
                allow_ai=False,
            )
        # Adversarial shuffle makes a lost ranking reproducible, not intermittent.
        with patch("app.utils.distractors.random.shuffle", side_effect=lambda values: values.reverse()):
            result = asyncio.run(run())
        self.assertEqual(len(result), 3)
        self.assertIn("observation", result)
        self.assertIn("reception", result)

    def test_word_context_meaning_strips_zhi_prefix(self):
        from app.utils.word_enrichment import parse_context_meanings, strip_zhi_prefix

        self.assertEqual(strip_zhi_prefix("指的是争论激烈"), "争论激烈")
        self.assertEqual(strip_zhi_prefix("指：预订房间"), "预订房间")
        self.assertEqual(strip_zhi_prefix("指 预订房间"), "预订房间")
        self.assertEqual(strip_zhi_prefix("指，预订房间"), "预订房间")
        # 裸「指X」可能是正常词（指定/指尖），不能剥
        self.assertEqual(strip_zhi_prefix("指定驾车人（代驾）"), "指定驾车人（代驾）")

        parsed = parse_context_meanings(
            json.dumps([{"context": "酒店", "meaning": "指的是预订记录"}], ensure_ascii=False)
        )
        self.assertEqual(parsed[0]["meaning"], "预订记录")

    def test_learn_word_context_quiz_correct_answer_not_zhi_prefixed(self):
        db = self.SessionLocal()
        db.query(Word).filter(Word.id == 1).update({
            "context_meanings": json.dumps(
                [{"context": "酒店", "meaning": "指的是预订记录", "example": "Your reservation is confirmed."}],
                ensure_ascii=False,
            ),
        })
        db.commit()
        db.close()

        with patch("app.utils.distractors.generate_hard_distractors", new=AsyncMock(return_value=None)):
            response = self.client.post("/api/v1/learn/session", json={"content_id": 1, "learn_type": "word"})

        self.assertEqual(response.status_code, 200)
        # 找到该词的语境题（learn_word_context / learn_word_usage_meaning 都可能命中）
        options = []
        for item in response.json()["items"]:
            if item["id"] != 1:
                continue
            for stage_key in ("stage2_quiz", "stage3_quiz"):
                quiz = item.get(stage_key) or {}
                options += [opt["text"] for opt in quiz.get("options", [])]
        self.assertTrue(options)
        for text in options:
            self.assertFalse(text.startswith("指"), text)

    def test_challenging_distractors_use_cache_without_deepseek(self):
        db = self.SessionLocal()
        db.add(DistractorCache(cache_key=cache_key("quiz", 1, "word_meaning_choice"),
                               distractors_json=json.dumps(["订座", "登记", "预约"], ensure_ascii=False)))
        db.commit()

        async def run():
            with patch("app.utils.distractors.generate_hard_distractors", new=AsyncMock(return_value=["不应调用"])) as mocked:
                distractors = await get_challenging_distractors(
                    db,
                    scope="quiz",
                    item_id=1,
                    question_type="word_meaning_choice",
                    correct="预订",
                    target_language="zh",
                    fallback_pool=["行李", "护照", "接待处"],
                )
            mocked.assert_not_awaited()
            return distractors

        self.assertEqual(asyncio.run(run()), ["订座", "登记", "预约"])
        db.close()

    def test_learn_session_falls_back_when_deepseek_unavailable(self):
        with patch("app.utils.distractors.generate_hard_distractors", new=AsyncMock(return_value=None)):
            response = self.client.post("/api/v1/learn/session", json={"content_id": 1, "learn_type": "word"})

        self.assertEqual(response.status_code, 200)
        item = response.json()["items"][0]
        self.assertEqual(len(item["stage2_quiz"]["options"]), 4)
        self.assertEqual(len(item["stage3_quiz"]["options"]), 4)

    def test_learn_session_does_not_block_on_ai_generation(self):
        with (
            patch("app.utils.word_enrichment.generate_word_enrichments", new=AsyncMock(return_value={})) as enrich_mock,
            patch("app.utils.distractors.generate_hard_distractors", new=AsyncMock(return_value=["不应调用"])) as distractor_mock,
        ):
            response = self.client.post("/api/v1/learn/session", json={"content_id": 1, "learn_type": "word"})

        self.assertEqual(response.status_code, 200)
        items = response.json()["items"]
        self.assertGreater(len(items), 0)
        self.assertEqual(len(items[0]["stage2_quiz"]["options"]), 4)
        self.assertEqual(len(items[0]["stage3_quiz"]["options"]), 4)
        enrich_mock.assert_not_awaited()
        distractor_mock.assert_not_awaited()

    def test_quiz_generates_new_word_question_types_and_balances_words(self):
        db = self.SessionLocal()
        user = db.query(User).first()

        async def run():
            with patch("app.utils.distractors.generate_hard_distractors", new=AsyncMock(return_value=None)):
                return await quiz.generate_quiz(
                    QuizGenerateRequest(
                        mode="theme", question_count=8, category=["travel"],
                        question_types=[
                            "phrase_meaning_choice", "meaning_to_phrase_choice", "phrase_reorder",
                            "word_meaning_choice", "meaning_to_word_choice", "word_context_choice",
                        ],
                    ),
                    user=user,
                    db=db,
                )

        questions = asyncio.run(run())
        types = {question.question_type for question in questions}
        self.assertTrue({"word_meaning_choice", "meaning_to_word_choice", "word_context_choice"} & types)
        self.assertGreaterEqual(len([question for question in questions if question.item_type == "word"]), 3)
        for previous, current in zip(questions, questions[1:]):
            self.assertFalse(previous.question_type == current.question_type == questions[0].question_type)
        db.close()

    def test_quiz_generate_does_not_block_on_ai_and_uses_cache(self):
        db = self.SessionLocal()
        db.add(DistractorCache(
            cache_key=cache_key("quiz", 1, "word_meaning_choice"),
            distractors_json=json.dumps(["缓存干扰1", "缓存干扰2", "缓存干扰3"], ensure_ascii=False),
        ))
        db.commit()
        db.close()

        with patch("app.utils.distractors.generate_hard_distractors", new=AsyncMock(return_value=["不应调用"])) as distractor_mock:
            response = self.client.post(
                "/api/v1/quiz/generate",
                json={"mode": "random", "question_count": 10},
            )

        self.assertEqual(response.status_code, 200, response.text)
        questions = response.json()
        self.assertEqual(len(questions), 10)
        distractor_mock.assert_not_awaited()

        cached_q = next(
            (q for q in questions if q["question_type"] == "word_meaning_choice" and q["question_id"] == 1),
            None,
        )
        if cached_q is not None:
            option_texts = {opt["text"] for opt in cached_q["options"]}
            self.assertTrue({"缓存干扰1", "缓存干扰2", "缓存干扰3"}.issubset(option_texts))

    def test_quiz_generate_supports_count_up_to_50(self):
        db = self.SessionLocal()
        for idx in range(5, 25):
            db.add(Phrase(
                id=idx,
                content_id=1,
                phrase=f"extra phrase {idx}",
                meaning=f"额外短语 {idx}",
                explanation=f"说明 {idx}",
                example_1=f"We use extra phrase {idx} in daily life.",
                example_1_cn=f"我们在日常中使用额外短语 {idx}。",
            ))
            db.add(Word(
                id=idx,
                content_id=1,
                word=f"extraword{idx}",
                phonetic="/ˈekstrə/",
                part_of_speech="n.",
                meaning=f"额外单词 {idx}",
                example=f"Sample extraword{idx}.",
            ))
        db.commit()
        db.close()

        with patch("app.utils.distractors.generate_hard_distractors", new=AsyncMock(return_value=["不应调用"])):
            r20 = self.client.post("/api/v1/quiz/generate", json={"mode": "random", "question_count": 20})
            r50 = self.client.post("/api/v1/quiz/generate", json={"mode": "random", "question_count": 50})
            r51 = self.client.post("/api/v1/quiz/generate", json={"mode": "random", "question_count": 51})

        self.assertEqual(r20.status_code, 200, r20.text)
        self.assertEqual(len(r20.json()), 20)
        self.assertEqual(r50.status_code, 200, r50.text)
        self.assertEqual(len(r50.json()), 50)
        self.assertEqual(r51.status_code, 422, r51.text)

    def test_ai_client_routes_hard_distractor_and_protects_thinking_budget(self):
        from types import SimpleNamespace
        from app.utils import ai_client

        ai_client.reset_config_cache()
        fake_cfg_on = SimpleNamespace(api_key="k", model="gemini-4-helium", thinking_enabled=True)
        fake_cfg_off = SimpleNamespace(api_key="k", model="kimi-k3.2-flash", thinking_enabled=False)

        with patch("app.utils.provider.resolve_provider", return_value=fake_cfg_on) as mock_resolve, \
                patch("app.utils.provider.get_setting", return_value=None), \
                patch("app.database.SessionLocal", return_value=SimpleNamespace(close=lambda: None)):
            cfg, _ = ai_client._current_config()
            self.assertIs(cfg, fake_cfg_on)
            self.assertEqual(mock_resolve.call_args.kwargs.get("scene_key"), "hard_distractor")
            self.assertEqual(mock_resolve.call_args.kwargs.get("prompt_key"), ai_client.HARD_DISTRACTOR_PROMPT_KEY)

        chat_mock = AsyncMock(return_value='["a", "b", "c"]')
        with patch.object(ai_client, "_current_config", return_value=(fake_cfg_on, None)), \
                patch("app.utils.provider.chat_completion", chat_mock):
            asyncio.run(ai_client._call_deepseek("sys", "user", max_tokens=1200))
        self.assertGreaterEqual(chat_mock.await_args.kwargs["max_tokens"], 4096)

        chat_mock.reset_mock()
        with patch.object(ai_client, "_current_config", return_value=(fake_cfg_off, None)), \
                patch("app.utils.provider.chat_completion", chat_mock):
            asyncio.run(ai_client._call_deepseek("sys", "user", max_tokens=1200))
        self.assertEqual(chat_mock.await_args.kwargs["max_tokens"], 1200)
        ai_client.reset_config_cache()


if __name__ == "__main__":
    unittest.main()
