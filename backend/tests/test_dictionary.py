"""双击查词：/dict/lookup 代理与缓存、查词生词的收藏闭环。"""
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import app.models  # noqa: F401
from app.database import Base, get_db
from app.models.dict_word import DictWord
from app.models.user import User
from app.routers import dictionary, favorites
from app.routers.auth import create_token, get_current_user

UPSTREAM = {"phonetic": "/bəˈriːstə/", "translation": ["n. 咖啡师", "（咖啡馆）制作咖啡的人"]}


def _async_return(value):
    async def _inner(_word):
        return value
    return _inner


class DictApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = create_engine(
            "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
        )
        Base.metadata.create_all(cls.engine)
        cls.TestingSession = sessionmaker(bind=cls.engine)

        app = FastAPI()
        app.include_router(dictionary.router, prefix="/api/v1/dict")
        app.include_router(favorites.router, prefix="/api/v1/favorites")

        def override_get_db():
            db = cls.TestingSession()
            try:
                yield db
            finally:
                db.close()

        def override_get_current_user():
            db = cls.TestingSession()
            try:
                return db.query(User).filter(User.openid == "test-user").first()
            finally:
                db.close()

        app.dependency_overrides[get_db] = override_get_db
        app.dependency_overrides[get_current_user] = override_get_current_user
        cls.client = TestClient(app)
        cls.token = create_token("test-user")

    def setUp(self):
        db = self.TestingSession()
        from app.models.favorite import Favorite
        db.query(Favorite).delete()
        db.query(DictWord).delete()
        db.query(User).delete()
        db.add(User(openid="test-user"))
        db.commit()
        db.close()

    def test_lookup_rejects_non_single_word(self):
        for bad in ("", "hello world", "你好", "don't stop"):
            r = self.client.get("/api/v1/dict/lookup", params={"word": bad})
            self.assertEqual(r.status_code, 422, bad)

    def test_lookup_fetches_then_caches(self):
        with patch.object(dictionary, "_fetch_youdao", _async_return(UPSTREAM)):
            r = self.client.get("/api/v1/dict/lookup", params={"word": "Barista"})
        self.assertEqual(r.status_code, 200)
        data = r.json()
        self.assertEqual(data["word"], "barista")  # 归一化为小写
        self.assertEqual(data["phonetic"], "/bəˈriːstə/")
        self.assertEqual(data["translation"], UPSTREAM["translation"])
        self.assertFalse(data["favorited"])

        # 第二次不再打上游（mock 改为抛错也应命中缓存）
        async def boom(_word):
            raise AssertionError("upstream should not be called")
        with patch.object(dictionary, "_fetch_youdao", boom):
            r = self.client.get("/api/v1/dict/lookup", params={"word": "barista"})
        self.assertEqual(r.status_code, 200)

    def test_lookup_not_found_and_upstream_failure(self):
        with patch.object(dictionary, "_fetch_youdao", _async_return({"phonetic": None, "translation": []})):
            r = self.client.get("/api/v1/dict/lookup", params={"word": "qqqzz"})
        self.assertEqual(r.status_code, 404)

        with patch.object(dictionary, "_fetch_youdao", _async_return(None)):
            r = self.client.get("/api/v1/dict/lookup", params={"word": "refill"})
        self.assertEqual(r.status_code, 502)

    def test_parse_youdao_ec_shape(self):
        """真实 jsonapi 形状：释义在 ec.word[0].trs，音标取 usphone。"""
        sample = {
            "ec": {
                "word": [{
                    "usphone": "bəˈriːstə",
                    "ukphone": "bəˈrɪstə",
                    "trs": [
                        {"tr": [{"l": {"i": ["n. 咖啡师，咖啡吧员"]}}]},
                        {"tr": [{"l": {"i": ["n. 咖啡吧员"]}}]},
                    ],
                }]
            },
            "web_trans": {"web-translation": [{"trans": [{"value": "咖啡师"}]}]},
        }
        parsed = dictionary._parse_youdao(sample)
        self.assertEqual(parsed["phonetic"], "/bəˈriːstə/")
        self.assertEqual(parsed["translation"], ["n. 咖啡师，咖啡吧员", "n. 咖啡吧员"])

    def test_parse_youdao_web_trans_fallback(self):
        """无 ec 词条时回退 web_trans 短语；都没有则空。"""
        sample = {"web_trans": {"web-translation": [{"trans": [{"value": "意外发现"}, {"value": "缘分天注定"}]}]}}
        parsed = dictionary._parse_youdao(sample)
        self.assertEqual(parsed["translation"], ["意外发现", "缘分天注定"])
        self.assertIsNone(parsed["phonetic"])

        self.assertEqual(dictionary._parse_youdao({"input": "zzzqqq"})["translation"], [])

    def test_dict_favorite_full_cycle(self):
        headers = {"Authorization": f"Bearer {self.token}"}

        with patch.object(dictionary, "_fetch_youdao", _async_return(UPSTREAM)):
            r = self.client.post("/api/v1/favorites/dict", params={"word": "barista"}, headers=headers)
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.json()["favorited"])

        # 未登录的 lookup 也能看到 favorited 标记
        with patch.object(dictionary, "_fetch_youdao", _async_return(UPSTREAM)):
            r = self.client.get("/api/v1/dict/lookup", params={"word": "barista"}, headers=headers)
        self.assertTrue(r.json()["favorited"])

        # 幂等
        with patch.object(dictionary, "_fetch_youdao", _async_return(UPSTREAM)):
            r = self.client.post("/api/v1/favorites/dict", params={"word": "barista"}, headers=headers)
        self.assertEqual(r.status_code, 200)

        # ids 按单词文本返回
        r = self.client.get("/api/v1/favorites/ids", headers=headers)
        self.assertEqual(r.json()["dict_words"], ["barista"])

        # 列表合并：查词条目带 source=dict，meaning 取首行释义
        r = self.client.get("/api/v1/favorites", params={"type": "word"}, headers=headers)
        self.assertEqual(r.status_code, 200)
        items = r.json()["items"]
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["word"], "barista")
        self.assertEqual(items[0]["source"], "dict")
        self.assertEqual(items[0]["meaning"], "n. 咖啡师")
        self.assertEqual(items[0]["content_id"], 0)

        # 取消收藏（幂等），词条缓存保留
        r = self.client.delete("/api/v1/favorites/dict/barista", headers=headers)
        self.assertFalse(r.json()["favorited"])
        r = self.client.delete("/api/v1/favorites/dict/barista", headers=headers)
        self.assertEqual(r.status_code, 200)

        r = self.client.get("/api/v1/favorites/ids", headers=headers)
        self.assertEqual(r.json()["dict_words"], [])
        db = self.TestingSession()
        self.assertEqual(db.query(DictWord).count(), 1)
        db.close()


if __name__ == "__main__":
    unittest.main()
