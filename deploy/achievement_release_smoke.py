"""Exercise the release image against an isolated database, never production."""

from datetime import date, datetime, timezone
import json

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.models
from app.database import Base, get_db
from app.models.daily import DailyContent
from app.models.user import User, UserAchievement
from app.models.word import Word
from app.routers import learn, quiz, review, user
from app.routers.auth import get_current_user
from app.utils.achievements import STANDARD_ACHIEVEMENTS, ULTIMATE_ACHIEVEMENT_ID

CURRENT_OPENID = "isolated-release-smoke"

engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
Base.metadata.create_all(engine)
sessions = sessionmaker(bind=engine, autoflush=False)
with sessions() as db:
    db.add(User(openid="isolated-release-smoke"))
    db.add(DailyContent(id=1, date=date.today(), theme_zh="test", theme_en="test", category="life", category_zh="test"))
    db.flush()
    db.add(Word(id=1, content_id=1, word="hello", meaning="hello"))
    db.commit()

app = FastAPI()
for name, router in (("learn", learn), ("quiz", quiz), ("review", review), ("user", user)):
    app.include_router(router.router, prefix=f"/{name}")


def database():
    with sessions() as db:
        try:
            yield db
        except Exception:
            db.rollback()
            raise


def current_user():
    with sessions() as db:
        return db.get(User, CURRENT_OPENID)


app.dependency_overrides[get_db] = database
app.dependency_overrides[get_current_user] = current_user
client = TestClient(app)
progress = client.post("/learn/progress", json={
    "content_id": 1, "learn_type": "word",
    "items": [{"item_id": 1, "item_type": "word", "mastery": 4}],
})
assert progress.status_code == 200, progress.text
assert "achievement_feedback" in progress.json()
report_body = {
    "content_id": 1, "learn_type": "word", "total_items": 1,
    "first_pass_correct": 1, "retry_correct": 0, "duration_seconds": 10,
    "mastery_distribution": {"solid": 1},
}
report = client.post("/learn/report", json=report_body)
assert report.status_code == 200, report.text
feedback = report.json()["achievement_feedback"]
assert [item["id"] for item in feedback["newly_unlocked"]] == ["first_learn"], feedback
assert feedback["daily_completed"] is True and feedback["active_streak_days"] == 1
assert client.post("/learn/report", json=report_body).json()["achievement_feedback"]["newly_unlocked"] == []
assert client.post("/learn/report", json={**report_body, "total_items": 0}).status_code == 422
collection = client.get("/user/achievements").json()["achievements"]
assert len(collection) == 18
ultimate = next(item for item in collection if item["id"] == ULTIMATE_ACHIEVEMENT_ID)
assert not ultimate["unlocked"] and (ultimate["progress"], ultimate["target"]) == (1, 17), ultimate
first = next(item for item in collection if item["id"] == "first_learn")
assert first["name"] == "翻开第一页" and first["unlocked"]
assert first["unlocked_at"].endswith("+00:00"), first
assert client.get("/review/progress/summary").json()["active_streak_days"] == 1
assert client.post("/quiz/submit", json={"answers": []}).json()["achievement_feedback"]["newly_unlocked"] == []
with sessions() as db:
    assert db.query(UserAchievement).count() == 1
CURRENT_OPENID = "isolated-ultimate-smoke"
with sessions() as db:
    db.add(User(openid=CURRENT_OPENID))
    db.flush()
    db.add_all([UserAchievement(
        openid=CURRENT_OPENID, achievement_id=award["id"],
        unlocked_at=datetime.now(timezone.utc),
    ) for award in STANDARD_ACHIEVEMENTS if award["id"] != "first_learn"])
    db.commit()

before = client.get("/user/achievements").json()["achievements"]
ultimate = next(item for item in before if item["id"] == ULTIMATE_ACHIEVEMENT_ID)
assert not ultimate["unlocked"] and ultimate["progress"] == 16, ultimate
final = client.post("/learn/report", json=report_body)
assert final.status_code == 200, final.text
awards = final.json()["achievement_feedback"]["newly_unlocked"]
assert [item["id"] for item in awards] == ["first_learn", ULTIMATE_ACHIEVEMENT_ID], awards
assert awards[0]["unlocked_at"] == awards[1]["unlocked_at"], awards
assert (awards[1]["progress"], awards[1]["target"]) == (17, 17), awards
assert client.post("/learn/report", json=report_body).json()["achievement_feedback"]["newly_unlocked"] == []
with sessions() as db:
    assert db.query(UserAchievement).filter_by(openid=CURRENT_OPENID).count() == 18
print(json.dumps({"isolated_release_smoke": "passed", "awards": len(collection),
                  "ultimate_same_event": True, "production_database_touched": False}))
