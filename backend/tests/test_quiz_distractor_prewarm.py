"""发布时预热测验干扰项：预热覆盖、幂等跳过、发布/手动/重试钩子。"""
import asyncio
import unittest
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.models  # noqa: F401
from app.database import Base, get_db
from app.models.daily import DailyContent
from app.models.distractor_cache import DistractorCache
from app.models.phrase import Phrase
from app.models.word import Word
from app.routers import admin, quiz
from app.schemas.daily import ContentImport
from app.utils import gen_jobs, publication
from app.utils.distractors import cache_key, write_cached_distractors

ADMIN = {"X-API-Key": "change-me-in-production"}


class DistractorPrewarmTest(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        self.sessions = sessionmaker(bind=self.engine, autoflush=False)
        Base.metadata.create_all(self.engine)
        self.db = self.sessions()
        from datetime import timedelta
        from app.utils.activity import shanghai_today
        # 用未来日期：发布时课程尚未开放，验证预热绕过 public_item 可见性门槛
        self.db.add(DailyContent(id=1, date=shanghai_today() + timedelta(days=3),
                                 theme_zh="餐厅", theme_en="Dining", category="life", category_zh="生活",
                                 status="scheduled"))
        self.db.flush()
        # 组题要求兜底干扰池 ≥3：条目太少时选择题会被构造器丢弃，所以给足 4+4
        import json as _json
        for index, (text, meaning) in enumerate([
            ("check in", "办理入住"), ("check out", "办理退房"), ("order", "点单"), ("the bill", "账单"),
        ]):
            self.db.add(Phrase(id=index + 1, content_id=1, phrase=text, meaning=meaning, explanation="讲解",
                               example_1=f"{text} please.", example_1_cn="例句。", sort_order=index))
        for index, (text, meaning) in enumerate([
            ("refill", "续杯"), ("napkin", "餐巾"), ("menu", "菜单"), ("appetizer", "开胃菜"),
        ]):
            self.db.add(Word(id=index + 1, content_id=1, word=text, meaning=meaning, phonetic="/r/",
                             part_of_speech="n.", example=f"A {text}, please.", example_cn="请来一份。",
                             context_meanings=_json.dumps([{"context": "餐厅", "meaning": meaning}]),
                             sort_order=index))
        self.db.commit()

        app = FastAPI()
        app.include_router(admin.router, prefix="/api/v1/admin")
        app.dependency_overrides[get_db] = lambda: self.db
        self.client = TestClient(app)

        self.old_jobs_db = gen_jobs.SessionLocal
        gen_jobs.SessionLocal = self.sessions

    def tearDown(self):
        gen_jobs.SessionLocal = self.old_jobs_db
        gen_jobs.reset()
        self.db.close()
        self.engine.dispose()

    def _fake_get(self, calls: list):
        """替身 get_challenging_distractors：记录调用并写缓存（真实函数负责落库，这里隔离 AI）。"""
        async def fake(db, *, scope, item_id, question_type, correct, target_language,
                       fallback_pool, allowed_pool=None, prompt="", **kwargs):
            calls.append((scope, item_id, question_type))
            write_cached_distractors(db, cache_key(scope, item_id, question_type), ["干扰一", "干扰二", "干扰三"])
            return ["干扰一", "干扰二", "干扰三"]
        return fake

    def test_prewarm_covers_all_choice_questions_then_skips_cached(self):
        calls: list = []
        with patch.object(quiz, "get_challenging_distractors", new=self._fake_get(calls)):
            stats = asyncio.run(quiz.prewarm_content_distractors(self.db, 1))
        self.assertGreater(stats["questions"], 0)
        self.assertEqual(stats["ready"], stats["questions"])
        self.assertEqual(stats["failed"], 0)
        # 首跑：每个缺缓存的题都触发一次
        self.assertEqual(len(calls), stats["questions"])
        # 每个缓存键都是 scope=quiz 的题型键
        for _, item_id, question_type in calls:
            key = cache_key("quiz", item_id, question_type)
            self.assertIsNotNone(self.db.query(DistractorCache).filter_by(cache_key=key).first())

        # 二跑：全部命中缓存，不再触发任何调用
        calls.clear()
        with patch.object(quiz, "get_challenging_distractors", new=self._fake_get(calls)):
            again = asyncio.run(quiz.prewarm_content_distractors(self.db, 1))
        self.assertEqual(len(calls), 0)
        self.assertEqual((again["newly"], again["failed"]), (0, 0))
        self.assertEqual(again["ready"], stats["questions"])

        # 覆盖率辅助函数与预热结果一致
        ready, total = quiz.distractor_coverage(self.db, 1)
        self.assertEqual((ready, total), (stats["questions"], stats["questions"]))

    def test_prewarm_reports_partial_failure(self):
        calls: list = []

        def make_fake():
            async def fake(db, *, scope, item_id, question_type, correct, target_language,
                           fallback_pool, allowed_pool=None, prompt="", **kwargs):
                calls.append(question_type)
                if question_type.endswith("word_meaning_choice"):
                    raise RuntimeError("provider down")  # 模拟该题型全部 AI 失败
                write_cached_distractors(db, cache_key(scope, item_id, question_type), ["a", "b", "c"])
                return ["a", "b", "c"]
            return fake

        with patch.object(quiz, "get_challenging_distractors", new=make_fake()):
            stats = asyncio.run(quiz.prewarm_content_distractors(self.db, 1))
        self.assertGreater(stats["failed"], 0)
        self.assertLess(stats["ready"], stats["questions"])
        # 失败的题型没有写缓存（重试时可补齐）
        missing = [
            row for row in self.db.query(DistractorCache).all()
            if row.cache_key.endswith("word_meaning_choice:1")
        ]
        self.assertEqual(missing, [])

    def test_manual_prewarm_endpoint_starts_job(self):
        with patch("app.routers.admin.gen_jobs.start_distractor_prewarm_job",
                   return_value={"id": "pw1", "status": "running"}) as start:
            resp = self.client.post("/api/v1/admin/content/1/distractors/prewarm", headers=ADMIN)
        self.assertEqual(resp.status_code, 200, resp.text)
        self.assertEqual(resp.json(), {"job_id": "pw1", "status": "running"})
        start.assert_called_once()
        self.assertEqual(start.call_args.args[0], 1)
        self.assertEqual(self.client.post("/api/v1/admin/content/999/distractors/prewarm",
                                          headers=ADMIN).status_code, 404)

    def test_publish_prewarms_first_lesson_but_not_replacement(self):
        target = self.db.query(DailyContent).first().date
        # 首发课：草稿条目与线上一致 → 发布时立即预热
        first = publication.stage_content(self.db, ContentImport(
            date=target, theme_zh="餐厅", theme_en="Dining", category="life", category_zh="生活",
            phrases=[
                {"phrase": text, "meaning": meaning, "explanation": "讲解",
                 "examples": [{"en": f"{text} please.", "cn": "例句。"}]}
                for text, meaning in [("check in", "办理入住"), ("check out", "办理退房"),
                                      ("order", "点单"), ("the bill", "账单")]
            ],
            words=[{"word": word, "meaning": meaning} for word, meaning in [
                ("refill", "续杯"), ("napkin", "餐巾"), ("menu", "菜单"), ("appetizer", "开胃菜")]],
        ))
        self.db.commit()
        with patch("app.routers.admin.gen_jobs.start_distractor_prewarm_job",
                   return_value={"id": "j1", "status": "running"}) as start:
            resp = self.client.post(f"/api/v1/admin/content/revisions/{first.id}/publish", headers=ADMIN)
        self.assertEqual(resp.status_code, 200, resp.text)
        start.assert_called_once()
        self.assertEqual(start.call_args.args[0], 1)

        # 替换稿（条目变了）：新条目 id 要等 09:00 应用后才存在，发布时不预热
        gen_jobs.reset()
        replacement = publication.stage_content(self.db, ContentImport(
            date=target + __import__("datetime").timedelta(days=1), theme_zh="新主题", theme_en="New",
            category="life", category_zh="生活",
            phrases=[{"phrase": "totally new phrase", "meaning": "全新短语", "explanation": "x",
                      "examples": [{"en": "Brand new.", "cn": "全新。"}]}],
            words=[{"word": "brandnew", "meaning": "全新"}],
        ))
        self.db.commit()
        with patch("app.routers.admin.gen_jobs.start_distractor_prewarm_job") as start:
            resp = self.client.post(f"/api/v1/admin/content/revisions/{replacement.id}/publish", headers=ADMIN)
        self.assertEqual(resp.status_code, 200, resp.text)
        start.assert_not_called()

    def test_retry_accepts_distractor_kind(self):
        job = gen_jobs.new_job("distractor", "2026-11-06")
        job["content_id"] = 1
        gen_jobs.record_fail(job, "预热完成 0/8")
        with patch("app.routers.admin.gen_jobs.start_distractor_prewarm_job",
                   return_value={"id": "pw2", "status": "running"}) as start:
            resp = self.client.post(f"/api/v1/admin/generate/job/{job['id']}/retry", headers=ADMIN)
        self.assertEqual(resp.status_code, 200, resp.text)
        self.assertEqual(resp.json()["job_id"], "pw2")
        start.assert_called_once_with(1, __import__("datetime").date(2026, 11, 6))


if __name__ == "__main__":
    unittest.main()
