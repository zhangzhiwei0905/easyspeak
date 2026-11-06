"""Tests for the favorites (生词本) router: add / remove / list / ids."""
import sys
import unittest
from datetime import date
from pathlib import Path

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
from app.models.daily import DailyContent
from app.models.phrase import Phrase
from app.models.user import User
from app.models.word import Word
from app.routers import favorites
from app.routers.auth import get_current_user


class FavoritesApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(cls.engine)
        cls.TestingSession = sessionmaker(bind=cls.engine)

        app = FastAPI()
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

    def setUp(self):
        db = self.TestingSession()
        from app.models.favorite import Favorite
        db.query(Favorite).delete()
        db.query(Phrase).delete()
        db.query(Word).delete()
        db.query(DailyContent).delete()
        db.query(User).delete()
        db.add(User(openid="test-user"))
        db.add(DailyContent(
            id=1, date=date.today(), theme_zh="测试", theme_en="Test",
            category="life", category_zh="生活场景",
        ))
        db.add(Phrase(
            id=101, content_id=1, phrase="It's on me.", meaning="我请客。",
            explanation="on me＝算我头上",
        ))
        db.add(Phrase(
            id=102, content_id=1, phrase="I'm good.", meaning="我不用了。",
            explanation="婉拒",
        ))
        db.add(Word(
            id=201, content_id=1, word="refill", phonetic="/ˈriːfɪl/", part_of_speech="n.",
            meaning="续杯", example="Free refills on drip coffee.",
        ))
        db.commit()
        db.close()

    def test_add_and_ids(self):
        r = self.client.post("/api/v1/favorites?item_type=phrase&item_id=101")
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.json()["favorited"])

        r = self.client.get("/api/v1/favorites/ids")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json(), {"phrases": [101], "words": [], "dict_words": [], "word_forms": []})

    def test_add_idempotent(self):
        self.client.post("/api/v1/favorites?item_type=phrase&item_id=101")
        r = self.client.post("/api/v1/favorites?item_type=phrase&item_id=101")
        self.assertEqual(r.status_code, 200)

        db = self.TestingSession()
        from app.models.favorite import Favorite
        count = db.query(Favorite).count()
        db.close()
        self.assertEqual(count, 1)

    def test_add_invalid_type_and_missing_item(self):
        r = self.client.post("/api/v1/favorites?item_type=song&item_id=1")
        self.assertEqual(r.status_code, 422)

        r = self.client.post("/api/v1/favorites?item_type=phrase&item_id=999")
        self.assertEqual(r.status_code, 404)

    def test_remove_idempotent(self):
        self.client.post("/api/v1/favorites?item_type=word&item_id=201")
        r = self.client.delete("/api/v1/favorites/word/201")
        self.assertEqual(r.status_code, 200)
        self.assertFalse(r.json()["favorited"])

        r = self.client.delete("/api/v1/favorites/word/201")
        self.assertEqual(r.status_code, 200)

        r = self.client.get("/api/v1/favorites/ids")
        self.assertEqual(r.json(), {"phrases": [], "words": [], "dict_words": [], "word_forms": []})

    def test_list_phrases_with_details(self):
        self.client.post("/api/v1/favorites?item_type=phrase&item_id=101")
        self.client.post("/api/v1/favorites?item_type=phrase&item_id=102")

        r = self.client.get("/api/v1/favorites?type=phrase")
        self.assertEqual(r.status_code, 200)
        data = r.json()
        self.assertEqual(data["total"], 2)
        self.assertEqual(len(data["items"]), 2)
        texts = {item["phrase"] for item in data["items"]}
        self.assertEqual(texts, {"It's on me.", "I'm good."})
        first = data["items"][0]
        self.assertTrue(first["explanation"])

    def test_list_words_with_details(self):
        self.client.post("/api/v1/favorites?item_type=word&item_id=201")

        r = self.client.get("/api/v1/favorites?type=word")
        data = r.json()
        self.assertEqual(data["total"], 1)
        self.assertEqual(data["items"][0]["word"], "refill")
        self.assertEqual(data["items"][0]["example"], "Free refills on drip coffee.")


if __name__ == "__main__":
    unittest.main()
