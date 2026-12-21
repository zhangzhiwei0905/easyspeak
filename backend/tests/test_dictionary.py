"""双击查词：/dict/lookup 代理与缓存、查词生词的收藏闭环。"""
import csv
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import app.models  # noqa: F401
from app.database import Base, get_db
from app.models.daily import DailyContent
from app.models.dict_word import DictWord
from app.models.phrase import Phrase
from app.models.user import User
from app.models.word import Word
from app.routers import dictionary, favorites
from app.routers.auth import create_token, get_current_user
from app.utils import ecdict
from scripts.build_ecdict import build_ecdict_from_csv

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
        # Keep existing Youdao proxy tests isolated from any local ecdict.sqlite on disk.
        ecdict_patch = patch.object(dictionary, "_lookup_ecdict", lambda _w: None)
        ecdict_patch.start()
        self.addCleanup(ecdict_patch.stop)
        db = self.TestingSession()
        from app.models.favorite import Favorite
        db.query(Favorite).delete()
        db.query(DictWord).delete()
        db.query(Phrase).delete()
        db.query(Word).delete()
        db.query(DailyContent).delete()
        db.query(User).delete()
        db.add(User(openid="test-user"))
        db.commit()
        db.close()

    def test_lookup_rejects_invalid_queries(self):
        too_many_words = "one two three four five six seven"
        too_long = "a" * 65
        for bad in ("", "你好", "123", "hello!", too_many_words, too_long):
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

    def test_parse_youdao_phrase_fallbacks(self):
        # Cleanup duplicated POS tags like "conj. conj. "
        ec_conj = {"ec": {"word": [{"trs": [{"tr": [{"l": {"i": ["conj. conj. 尽管，虽然"]}}]}]}]}}
        self.assertEqual(dictionary._parse_youdao(ec_conj, "even though")["translation"], ["conj. 尽管，虽然"])

        # Exact phrs match when ec is missing
        phrs_sample = {
            "phrs": {"phrs": [
                {"phr": {"headword": {"l": {"i": "other phrase"}}, "trs": [{"tr": {"l": {"i": ["错误匹配"]}}}]}},
                {"phr": {"headword": {"l": {"i": "as soon as"}}, "trs": [{"tr": {"l": {"i": ["一……就……"]}}}]}},
            ]}
        }
        self.assertEqual(dictionary._parse_youdao(phrs_sample, "as soon as")["translation"], ["一……就……"])

        # Exact web_trans key preferred over unrelated first entry
        wt_sample = {
            "web_trans": {"web-translation": [
                {"key": "as long as time", "trans": [{"value": "其他短语"}]},
                {"key": "As long as", "trans": [{"value": "只要"}, {"value": "既然"}]},
            ]}
        }
        self.assertEqual(dictionary._parse_youdao(wt_sample, "as long as")["translation"], ["只要", "既然"])

        # fanyi fallback
        fanyi_sample = {"fanyi": {"tran": "在另一方面"}}
        self.assertEqual(dictionary._parse_youdao(fanyi_sample, "on the other hand")["translation"], ["在另一方面"])

    def test_lookup_and_favorite_multi_word_phrase(self):
        headers = {"Authorization": f"Bearer {self.token}"}
        phrase_upstream = {"phonetic": None, "translation": ["一……就……"]}
        with patch.object(dictionary, "_fetch_youdao", _async_return(phrase_upstream)):
            r = self.client.get("/api/v1/dict/lookup", params={"word": "As   Soon As"})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["word"], "as soon as")
        self.assertEqual(r.json()["translation"], ["一……就……"])

        # Hyphenated word & phrase favorite cycle
        with patch.object(dictionary, "_fetch_youdao", _async_return(UPSTREAM)):
            r_hyp = self.client.get("/api/v1/dict/lookup", params={"word": "check-in"})
        self.assertEqual(r_hyp.status_code, 200)
        self.assertEqual(r_hyp.json()["word"], "check-in")

        r_fav = self.client.post("/api/v1/favorites/dict", params={"word": "As soon as"}, headers=headers)
        self.assertEqual(r_fav.status_code, 200)
        self.assertTrue(r_fav.json()["favorited"])

        r_ids = self.client.get("/api/v1/favorites/ids", headers=headers)
        self.assertIn("as soon as", r_ids.json()["dict_words"])

        r_list = self.client.get("/api/v1/favorites", params={"type": "word"}, headers=headers)
        self.assertEqual(r_list.json()["items"][0]["word"], "as soon as")

        r_del = self.client.delete("/api/v1/favorites/dict/as%20soon%20as", headers=headers)
        self.assertFalse(r_del.json()["favorited"])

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


class EcdictLookupTest(unittest.TestCase):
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
                return db.query(User).filter(User.openid == "ecdict-user").first()
            finally:
                db.close()

        app.dependency_overrides[get_db] = override_get_db
        app.dependency_overrides[get_current_user] = override_get_current_user
        cls.client = TestClient(app)
        cls.token = create_token("ecdict-user")

    def setUp(self):
        self._tmpdir = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmpdir.cleanup)
        self.addCleanup(ecdict.close_ecdict_connections)
        self.csv_path = Path(self._tmpdir.name) / "sample.csv"
        self.db_path = Path(self._tmpdir.name) / "ecdict.sqlite"

        rows = [
            # Proper noun March appears BEFORE lowercase march -> lowercase must win while preserving secondary sense.
            {"word": "March", "phonetic": "mɑːtʃ", "translation": "n. 三月", "exchange": "", "bnc": "0", "frq": "0"},
            {"word": "march", "phonetic": "mɑːrtʃ", "translation": "v. 行军\\nv. v. 游行", "exchange": "p:marched", "bnc": "3000", "frq": "2500"},
            # Base lemma + inflected form with empty translation (exchange 0:/1: fallback; never copies lemma phonetic).
            {"word": "board", "phonetic": "bɔːrd", "translation": "n. 木板\\nv. 登机", "exchange": "i:boarding", "bnc": "1000", "frq": "1000"},
            {"word": "boarding", "phonetic": "", "translation": "", "exchange": "0:board/1:i", "bnc": "0", "frq": "0"},
            # Inflected form with its OWN translation AND exchange 0:/1: lemma pointer.
            {"word": "book", "phonetic": "bʊk", "translation": "n. 书\\nvt. 预订", "exchange": "p:booked/d:booked", "bnc": "500", "frq": "500"},
            {"word": "booked", "phonetic": "", "translation": "a. 预订了的", "exchange": "0:book/1:dp", "bnc": "0", "frq": "0"},
            # Hyphenated entry for space/hyphen variant resolution.
            {"word": "check-in", "phonetic": "ˈtʃekɪn", "translation": "n. 登记入住；办理登机", "exchange": "", "bnc": "0", "frq": "0"},
            # Overlong phonetic clamped to <=64 chars.
            {"word": "longphon", "phonetic": "a" * 80 + "; bəˈriːstə", "translation": "n. 测试音标", "exchange": "", "bnc": "0", "frq": "0"},
            # Invalid entries skipped.
            {"word": "12345", "phonetic": "", "translation": "n. 数字", "exchange": "", "bnc": "0", "frq": "0"},
            {"word": "empty", "phonetic": "ˈempti", "translation": "", "exchange": "", "bnc": "0", "frq": "0"},
        ]
        with self.csv_path.open("w", encoding="utf-8", newline="") as fh:
            writer = csv.DictWriter(fh, fieldnames=["word", "phonetic", "translation", "exchange", "bnc", "frq"])
            writer.writeheader()
            writer.writerows(rows)
        stats = build_ecdict_from_csv(self.csv_path, self.db_path)
        self.assertEqual(stats["kept_entries"], 7)

        db = self.TestingSession()
        from app.models.favorite import Favorite
        db.query(Favorite).delete()
        db.query(DictWord).delete()
        db.query(Phrase).delete()
        db.query(Word).delete()
        db.query(DailyContent).delete()
        db.query(User).delete()
        db.add(User(openid="ecdict-user"))
        db.add(DailyContent(
            id=1, date=date(2026, 1, 1), theme_zh="咖啡", theme_en="Coffee",
            category="daily", category_zh="日常", status="published",
        ))
        db.flush()
        db.add(Word(id=1, content_id=1, word="cortado", phonetic="kɔːrˈtɑːdoʊ", part_of_speech="n.", meaning="可塔朵咖啡"))
        db.add(Phrase(id=1, content_id=1, phrase="on the house", meaning="店家请客", explanation="免费招待"))
        db.commit()
        db.close()

    def test_build_dedupe_pos_cleanup_and_phonetic_clamp(self):
        march = ecdict.lookup_ecdict("march", db_path=self.db_path)
        self.assertEqual(march["phonetic"], "/mɑːrtʃ/")
        self.assertEqual(march["translation"], ["v. 行军", "v. 游行", "n. 三月"])

        longphon = ecdict.lookup_ecdict("longphon", db_path=self.db_path)
        self.assertEqual(longphon["phonetic"], "/bəˈriːstə/")
        self.assertLessEqual(len(longphon["phonetic"]), 64)

        self.assertIsNone(ecdict.lookup_ecdict("12345", db_path=self.db_path))
        self.assertIsNone(ecdict.lookup_ecdict("empty", db_path=self.db_path))
        status = ecdict.ecdict_status(db_path=self.db_path)
        self.assertEqual(status["available"], True)
        self.assertEqual(status["entries"], 7)

        booked = ecdict.lookup_ecdict("booked", db_path=self.db_path)
        self.assertEqual(booked["translation"], [
            "a. 预订了的",
            "原形 book（过去分词/过去式）：n. 书；vt. 预订",
        ])

    def test_api_hits_ecdict_without_youdao_and_supports_favorite_cycle(self):
        headers = {"Authorization": f"Bearer {self.token}"}

        async def boom(_word):
            raise AssertionError("Youdao upstream must not be called when ECDICT hits")

        with patch.object(dictionary, "_lookup_ecdict", lambda w: ecdict.lookup_ecdict(w, db_path=self.db_path)), \
             patch.object(dictionary, "_fetch_youdao", boom):
            r = self.client.get("/api/v1/dict/lookup", params={"word": "March"})
            self.assertEqual(r.status_code, 200)
            self.assertEqual(r.json()["word"], "march")
            self.assertEqual(r.json()["phonetic"], "/mɑːrtʃ/")
            self.assertIn("v. 行军", r.json()["translation"])
            self.assertIn("n. 三月", r.json()["translation"])

            # exchange lemma fallback: boarding -> board, keeps phonetic=None (never copies lemma's phonetic)
            r_lemma = self.client.get("/api/v1/dict/lookup", params={"word": "boarding"})
            self.assertEqual(r_lemma.status_code, 200)
            self.assertIsNone(r_lemma.json()["phonetic"])
            self.assertEqual(r_lemma.json()["translation"][0], "（board 的现在分词）")
            self.assertIn("v. 登机", r_lemma.json()["translation"])

            # space -> hyphen fallback
            r_var = self.client.get("/api/v1/dict/lookup", params={"word": "check in"})
            self.assertEqual(r_var.status_code, 200)
            self.assertEqual(r_var.json()["translation"], ["n. 登记入住；办理登机"])

            # Full favorite cycle on ECDICT-sourced word with zero Youdao calls
            r_fav = self.client.post("/api/v1/favorites/dict", params={"word": "march"}, headers=headers)
            self.assertTrue(r_fav.json()["favorited"])
            r_list = self.client.get("/api/v1/favorites", params={"type": "word"}, headers=headers)
            self.assertEqual(r_list.json()["items"][0]["word"], "march")
            r_del = self.client.delete("/api/v1/favorites/dict/march", headers=headers)
            self.assertFalse(r_del.json()["favorited"])

    def test_course_vocab_fallback_then_youdao_and_missing_db_fail_open(self):
        async def boom(_word):
            raise AssertionError("Youdao upstream must not be called when course vocab hits")

        with patch.object(dictionary, "_lookup_ecdict", lambda w: ecdict.lookup_ecdict(w, db_path=self.db_path)), \
             patch.object(dictionary, "_fetch_youdao", boom):
            r_word = self.client.get("/api/v1/dict/lookup", params={"word": "cortado"})
            self.assertEqual(r_word.status_code, 200)
            self.assertEqual(r_word.json()["phonetic"], "/kɔːrˈtɑːdoʊ/")
            self.assertEqual(r_word.json()["translation"], ["n. 可塔朵咖啡"])

            r_phrase = self.client.get("/api/v1/dict/lookup", params={"word": "on the house"})
            self.assertEqual(r_phrase.status_code, 200)
            self.assertEqual(r_phrase.json()["translation"], ["店家请客"])

        # Missing ECDICT file fails open smoothly to Youdao fallback
        missing_path = Path(self._tmpdir.name) / "does-not-exist.sqlite"
        with patch.object(dictionary, "_lookup_ecdict", lambda w: ecdict.lookup_ecdict(w, db_path=missing_path)), \
             patch.object(dictionary, "_fetch_youdao", _async_return(UPSTREAM)):
            r_fb = self.client.get("/api/v1/dict/lookup", params={"word": "serendipity"})
            self.assertEqual(r_fb.status_code, 200)
            self.assertEqual(r_fb.json()["translation"], UPSTREAM["translation"])

    def test_cache_dict_word_recovers_from_integrity_error_race(self):
        db = self.TestingSession()
        preexisting = DictWord(word="raceword", phonetic="/reɪs/", translation="n. 并发词")
        db.add(preexisting)
        db.commit()
        db.close()

        db2 = self.TestingSession()
        original_commit = db2.commit
        fired = {"done": False}

        def race_commit():
            if not fired["done"]:
                fired["done"] = True
                raise IntegrityError("INSERT", {}, Exception("UNIQUE constraint failed"))
            return original_commit()

        with patch.object(db2, "commit", side_effect=race_commit):
            recovered = dictionary._cache_dict_word(db2, "raceword", "/reɪs/", ["n. 并发词"])
        self.assertEqual(recovered.word, "raceword")
        self.assertEqual(recovered.translation, "n. 并发词")
        db2.close()


if __name__ == "__main__":
    unittest.main()
