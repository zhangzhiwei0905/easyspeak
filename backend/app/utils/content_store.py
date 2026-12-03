"""内容入库：按 (date, difficulty) upsert 一天的学习内容（admin 接口共用）。"""

import json

from sqlalchemy.orm import Session

from app.models.daily import DailyContent
from app.models.phrase import Phrase
from app.models.word import Word
from app.schemas.daily import ContentImport
from app.utils.difficulty import cefr_for_difficulty, normalize_difficulty


def upsert_day_content(db: Session, data: ContentImport) -> dict:
    """Create or update one daily content payload by (date, difficulty)."""
    diff = normalize_difficulty(data.difficulty)
    cefr = (data.cefr_level or "").strip() or cefr_for_difficulty(diff)
    existing = (
        db.query(DailyContent)
        .filter(DailyContent.date == data.date, DailyContent.difficulty == diff)
        .first()
    )

    if existing:
        theme_changed = (existing.theme_zh, existing.theme_en, existing.category) != (
            data.theme_zh, data.theme_en, data.category,
        )
        existing.theme_zh = data.theme_zh
        existing.theme_en = data.theme_en
        existing.category = data.category
        existing.category_zh = data.category_zh
        existing.difficulty = diff
        existing.cefr_level = cefr
        existing.introduction = data.introduction
        existing.practice_tips = data.practice_tips
        existing.status = data.status or "scheduled"
        if theme_changed:
            existing.image_path = None
        db.query(Phrase).filter(Phrase.content_id == existing.id).delete()
        db.query(Word).filter(Word.content_id == existing.id).delete()
        content = existing
    else:
        content = DailyContent(
            date=data.date,
            theme_zh=data.theme_zh,
            theme_en=data.theme_en,
            category=data.category,
            category_zh=data.category_zh,
            difficulty=diff,
            cefr_level=cefr,
            introduction=data.introduction,
            practice_tips=data.practice_tips,
            status=data.status or "scheduled",
        )
        db.add(content)
        db.flush()

    for i, p in enumerate(data.phrases):
        db.add(Phrase(
            content_id=content.id,
            phrase=p.phrase,
            meaning=p.meaning,
            explanation=p.explanation,
            example_1=p.examples[0].en if len(p.examples) > 0 else None,
            example_1_cn=p.examples[0].cn if len(p.examples) > 0 else None,
            example_2=p.examples[1].en if len(p.examples) > 1 else None,
            example_2_cn=p.examples[1].cn if len(p.examples) > 1 else None,
            example_3=p.examples[2].en if len(p.examples) > 2 else None,
            example_3_cn=p.examples[2].cn if len(p.examples) > 2 else None,
            source=p.source,
            sort_order=i,
        ))

    for i, w in enumerate(data.words):
        db.add(Word(
            content_id=content.id,
            word=w.word,
            phonetic=w.phonetic,
            part_of_speech=w.part_of_speech,
            meaning=w.meaning,
            example=w.example,
            example_cn=w.example_cn,
            usage_note=w.usage_note,
            context_meanings=json.dumps(w.context_meanings, ensure_ascii=False) if w.context_meanings else None,
            sort_order=i,
        ))

    db.commit()
    db.refresh(content)

    return {
        "status": "ok",
        "content_id": content.id,
        "date": str(data.date),
        "difficulty": diff,
        "cefr_level": cefr,
        "category": data.category,
        "phrases": len(data.phrases),
        "words": len(data.words),
    }
