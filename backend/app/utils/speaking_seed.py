"""Additive speaking schema and the server-owned first practice scene."""
from sqlalchemy import inspect, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.models.speaking import SpeakingPrompt, SpeakingScene


HOTEL_CHECK_IN_SCENE = {
    "slug": "hotel-check-in",
    "title": "酒店入住",
    "description": "向前台办理入住，确认房型、楼层和安静房间需求。",
    "setting": "酒店大堂前台",
    "user_role": "刚到酒店的住客",
    "counterpart_role": "酒店前台工作人员",
    "register": "礼貌、简洁的日常口语",
    "difficulty": "basic",
    "communicative_goal": "完成入住登记，确认预订信息与房间位置，并礼貌提出安静房间需求。",
    "objectives_json": [
        "说明预订姓名与入住需求",
        "确认房型、早餐和住宿晚数",
        "询问楼层和设施位置",
        "用礼貌表达提出更换房间的请求",
    ],
    "prompts": [
        {
            "sequence": 1,
            "chinese_text": "你好，我有预订。姓名是王明。",
            "communicative_intent": "向酒店前台说明自己已有预订并报出姓名。",
            "reference_answers_json": [
                "Hello, I have a reservation under Wang Ming.",
                "Hi, I have a booking under the name Wang Ming.",
            ],
            "key_language_json": ["reservation", "under the name"],
        },
        {
            "sequence": 2,
            "chinese_text": "我想办理入住。",
            "communicative_intent": "明确表示要办理入住手续。",
            "reference_answers_json": [
                "I'd like to check in.",
                "I'm here to check in.",
            ],
            "key_language_json": ["check in"],
        },
        {
            "sequence": 3,
            "chinese_text": "我订了一间带早餐的双人房，住两晚。",
            "communicative_intent": "确认预订房型、早餐和住宿时长。",
            "reference_answers_json": [
                "I booked a double room with breakfast for two nights.",
                "I have a double room with breakfast for two nights.",
            ],
            "key_language_json": ["double room", "with breakfast", "for two nights"],
        },
        {
            "sequence": 4,
            "chinese_text": "可以让我看一下您的护照吗？",
            "communicative_intent": "前台礼貌要求查看护照。",
            "reference_answers_json": [
                "Could I see your passport, please?",
                "May I have a look at your passport, please?",
            ],
            "key_language_json": ["Could I ...?", "May I ...?"],
        },
        {
            "sequence": 5,
            "chinese_text": "当然，给您。",
            "communicative_intent": "自然地把护照递给前台。",
            "reference_answers_json": [
                "Of course, here you go.",
                "Sure, here it is.",
            ],
            "key_language_json": ["here you go", "here it is"],
        },
        {
            "sequence": 6,
            "chinese_text": "请问房间在几楼？",
            "communicative_intent": "礼貌询问房间所在楼层。",
            "reference_answers_json": [
                "Could you tell me what floor the room is on?",
                "Which floor is the room on?",
            ],
            "key_language_json": ["what floor", "be on"],
        },
        {
            "sequence": 7,
            "chinese_text": "在八楼，电梯在右边。",
            "communicative_intent": "前台说明楼层和电梯位置。",
            "reference_answers_json": [
                "It's on the eighth floor, and the elevator is on the right.",
                "The room is on the eighth floor; the elevator is to your right.",
            ],
            "key_language_json": ["eighth floor", "on the right"],
        },
        {
            "sequence": 8,
            "chinese_text": "如果方便的话，我想要一个安静一点的房间。",
            "communicative_intent": "礼貌提出安静房间的偏好，避免显得强硬。",
            "reference_answers_json": [
                "If possible, I'd prefer a quieter room.",
                "If you don't mind, I'd like a room away from the street.",
            ],
            "key_language_json": ["If possible", "I'd prefer", "quieter"],
        },
        {
            "sequence": 9,
            "chinese_text": "没问题，我给您安排一间不临街的。",
            "communicative_intent": "前台确认可以安排不临街的房间。",
            "reference_answers_json": [
                "No problem. I'll give you a room that doesn't face the street.",
                "Certainly. I can arrange a room away from the street.",
            ],
            "key_language_json": ["doesn't face the street", "away from the street"],
        },
        {
            "sequence": 10,
            "chinese_text": "太好了，非常感谢。",
            "communicative_intent": "自然表达满意并感谢前台。",
            "reference_answers_json": [
                "That's great. Thank you very much.",
                "That would be great. I really appreciate it.",
            ],
            "key_language_json": ["That would be great", "I appreciate it"],
        },
    ],
}


def validate_scene_seed(scene: dict) -> None:
    prompts = scene.get("prompts") or []
    sequences = [prompt.get("sequence") for prompt in prompts]
    if sequences != list(range(1, 11)):
        raise ValueError("speaking scene must contain exactly sequences 1 through 10")
    texts = [str(prompt.get("chinese_text") or "").strip() for prompt in prompts]
    if any(not text for text in texts) or len(set(texts)) != 10:
        raise ValueError("speaking scene prompts must be nonempty and unique")


def ensure_speaking_schema(engine) -> None:
    from app.models.speaking import SpeakingAttempt, SpeakingPrompt, SpeakingScene, SpeakingSession

    tables = [
        SpeakingScene.__table__,
        SpeakingPrompt.__table__,
        SpeakingSession.__table__,
        SpeakingAttempt.__table__,
    ]
    with engine.begin() as connection:
        if engine.dialect.name == "postgresql":
            connection.execute(text("SELECT pg_advisory_xact_lock(749312806)"))
        for table in tables:
            table.create(connection, checkfirst=True)
        attempt_columns = {
            column["name"]
            for column in inspect(connection).get_columns("speaking_attempts")
        }
        if "status" not in attempt_columns:
            connection.execute(text(
                "ALTER TABLE speaking_attempts "
                "ADD COLUMN status VARCHAR(24) NOT NULL DEFAULT 'ready'"
            ))
        connection.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_speaking_attempts_status "
            "ON speaking_attempts (status)"
        ))

    validate_scene_seed(HOTEL_CHECK_IN_SCENE)
    with Session(engine) as db:
        existing = db.query(SpeakingScene).filter(
            SpeakingScene.slug == HOTEL_CHECK_IN_SCENE["slug"],
        ).first()
        if existing is not None:
            return
        scene = SpeakingScene(
            slug=HOTEL_CHECK_IN_SCENE["slug"],
            title=HOTEL_CHECK_IN_SCENE["title"],
            description=HOTEL_CHECK_IN_SCENE["description"],
            setting=HOTEL_CHECK_IN_SCENE["setting"],
            user_role=HOTEL_CHECK_IN_SCENE["user_role"],
            counterpart_role=HOTEL_CHECK_IN_SCENE["counterpart_role"],
            register=HOTEL_CHECK_IN_SCENE["register"],
            difficulty=HOTEL_CHECK_IN_SCENE["difficulty"],
            communicative_goal=HOTEL_CHECK_IN_SCENE["communicative_goal"],
            objectives_json=HOTEL_CHECK_IN_SCENE["objectives_json"],
            version=1,
            enabled=True,
        )
        db.add(scene)
        db.flush()
        for prompt in HOTEL_CHECK_IN_SCENE["prompts"]:
            db.add(SpeakingPrompt(
                scene_id=scene.id,
                sequence=prompt["sequence"],
                chinese_text=prompt["chinese_text"],
                communicative_intent=prompt["communicative_intent"],
                reference_answers_json=prompt["reference_answers_json"],
                key_language_json=prompt["key_language_json"],
            ))
        try:
            db.commit()
        except Exception:
            db.rollback()
            # Another startup worker may have seeded the same slug first.
            with engine.connect() as connection:
                if "speaking_scenes" not in inspect(connection).get_table_names():
                    raise
            if engine.dialect.name == "postgresql":
                raise
            if db.query(SpeakingScene).filter(
                SpeakingScene.slug == HOTEL_CHECK_IN_SCENE["slug"],
            ).first() is None:
                raise
