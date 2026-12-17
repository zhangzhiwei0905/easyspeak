"""Pydantic schemas for daily content."""
from pydantic import BaseModel, Field, model_serializer, model_validator
from typing import Literal, Optional
from datetime import date, datetime


# --- Phrases ---
class PhraseExample(BaseModel):
    en: str
    cn: str


class PhraseBase(BaseModel):
    phrase: str
    meaning: Optional[str] = None
    explanation: str
    examples: list[PhraseExample] = []
    source: Optional[str] = None
    sort_order: int = 0


class PhraseOut(PhraseBase):
    id: int
    content_id: int

    # Flat columns from ORM (used internally for validation, excluded from API output)
    example_1: Optional[str] = None
    example_1_cn: Optional[str] = None
    example_2: Optional[str] = None
    example_2_cn: Optional[str] = None
    example_3: Optional[str] = None
    example_3_cn: Optional[str] = None

    model_config = {"from_attributes": True}

    @model_validator(mode="before")
    @classmethod
    def build_examples(cls, values):
        """Convert flat example columns into examples list."""
        if not isinstance(values, dict):
            # ORM 对象：平铺列取自属性（examples 列不存在，走默认值会丢例句）
            values = {
                "id": getattr(values, "id", None),
                "content_id": getattr(values, "content_id", None),
                "phrase": getattr(values, "phrase", None),
                "meaning": getattr(values, "meaning", None),
                "explanation": getattr(values, "explanation", None),
                "source": getattr(values, "source", None),
                "sort_order": getattr(values, "sort_order", 0),
                **{f"example_{i}": getattr(values, f"example_{i}", None) for i in range(1, 4)},
                **{f"example_{i}_cn": getattr(values, f"example_{i}_cn", None) for i in range(1, 4)},
            }
        if not values.get("examples"):
            examples = []
            for i in range(1, 4):
                en = values.get(f"example_{i}")
                cn = values.get(f"example_{i}_cn")
                if en:
                    examples.append({"en": en, "cn": cn or ""})
            values["examples"] = examples
        return values


# --- Words ---
class WordBase(BaseModel):
    word: str
    phonetic: Optional[str] = None
    part_of_speech: Optional[str] = None
    meaning: Optional[str] = None
    example: Optional[str] = None
    example_cn: Optional[str] = None
    usage_note: Optional[str] = None
    context_meanings: list[dict[str, str]] = Field(default_factory=list)
    sort_order: int = 0
    # "dict" = 双击查词加入的生词（无内容库词条/例句）；None = 内容库单词
    source: Optional[str] = None


class WordOut(WordBase):
    id: int
    content_id: int

    model_config = {"from_attributes": True}

    @model_validator(mode="before")
    @classmethod
    def parse_context_meanings(cls, values):
        if not isinstance(values, dict):
            data = {
                "word": getattr(values, "word", ""),
                "phonetic": getattr(values, "phonetic", None),
                "part_of_speech": getattr(values, "part_of_speech", None),
                "meaning": getattr(values, "meaning", None),
                "example": getattr(values, "example", None),
                "example_cn": getattr(values, "example_cn", None),
                "usage_note": getattr(values, "usage_note", None),
                "context_meanings": getattr(values, "context_meanings", None),
                "sort_order": getattr(values, "sort_order", 0),
                "id": getattr(values, "id", None),
                "content_id": getattr(values, "content_id", None),
            }
            values = data

        raw = values.get("context_meanings")
        if isinstance(raw, str):
            try:
                import json
                parsed = json.loads(raw)
                values["context_meanings"] = parsed if isinstance(parsed, list) else []
            except (TypeError, ValueError):
                values["context_meanings"] = []
        elif raw is None:
            values["context_meanings"] = []
        return values


# --- Daily Content ---
class DailyContentBase(BaseModel):
    date: date
    theme_zh: str
    theme_en: str
    introduction: Optional[str] = None
    practice_tips: Optional[str] = None
    category: str
    category_zh: str
    difficulty: str = "intermediate"
    cefr_level: str = "B1-B2"
    status: str = "scheduled"


class DailyContentOut(DailyContentBase):
    id: int
    image_url: Optional[str] = None
    phrases: list[PhraseOut] = []
    words: list[WordOut] = []

    model_config = {"from_attributes": True}


class DailyContentListItem(BaseModel):
    id: int
    date: date
    theme_zh: str
    theme_en: str
    category: str
    category_zh: str
    difficulty: str = "intermediate"
    cefr_level: str = "B1-B2"
    phrase_count: int = 0
    word_count: int = 0
    image_url: Optional[str] = None

    model_config = {"from_attributes": True}


# --- Admin Import ---
class PhraseImport(BaseModel):
    phrase: str
    meaning: Optional[str] = None
    explanation: str
    examples: list[PhraseExample] = []
    source: Optional[str] = None


class WordImport(BaseModel):
    word: str
    phonetic: Optional[str] = None
    part_of_speech: Optional[str] = None
    meaning: Optional[str] = None
    example: Optional[str] = None
    example_cn: Optional[str] = None
    usage_note: Optional[str] = None
    context_meanings: list[dict[str, str]] = Field(default_factory=list)


class ContentImport(BaseModel):
    date: date
    theme_zh: str
    theme_en: str
    category: str
    category_zh: str
    difficulty: str = "intermediate"
    cefr_level: Optional[str] = None
    introduction: Optional[str] = None
    practice_tips: Optional[str] = None
    status: str = "scheduled"
    phrases: list[PhraseImport] = []
    words: list[WordImport] = []


class ContentImportBatch(BaseModel):
    batch_id: Optional[str] = None
    mode: str = "upsert"
    items: list[ContentImport]


# --- Today response (frontend expected format) ---
class ProgressInfo(BaseModel):
    phrases_learned: int = 0
    phrases_total: int = 0
    words_learned: int = 0
    words_total: int = 0
    active_draft_type: Optional[Literal["phrase", "word"]] = None
    active_draft_updated_at: Optional[int] = None

    @model_serializer(mode="wrap")
    def _serialize(self, handler):
        data = handler(self)
        if data.get("active_draft_type") is None:
            data.pop("active_draft_type", None)
            data.pop("active_draft_updated_at", None)
        return data


class ReviewInfo(BaseModel):
    due_count: int = 0


class TomorrowInfo(BaseModel):
    theme_zh: str
    theme_en: str = ""
    category_zh: str = ""
    difficulty: str = "intermediate"
    cefr_level: str = "B1-B2"


class PreviousContentInfo(BaseModel):
    id: int
    date: date
    theme_zh: str
    theme_en: str = ""
    category_zh: str = ""


class TodayResponse(BaseModel):
    content: Optional[DailyContentOut] = None
    progress: ProgressInfo = ProgressInfo()
    review: ReviewInfo = ReviewInfo()
    tomorrow: Optional[TomorrowInfo] = None
    today_preview: Optional[TomorrowInfo] = None
    availability: Literal["available", "before_release", "unavailable"] = "unavailable"
    release_at: Optional[datetime] = None
    business_date: Optional[date] = None
    checkin_deadline_at: Optional[datetime] = None
    previous_content: Optional[PreviousContentInfo] = None
    difficulty: str = "intermediate"
    cefr_level: str = "B1-B2"
    fallback_from_difficulty: Optional[str] = None


# --- Paginated response ---
class PaginatedResponse(BaseModel):
    items: list
    total: int
    page: int
    size: int
    pages: int

# --- Calendar response ---
class CalendarItem(BaseModel):
    date: date
    theme_zh: str
    has_content: bool = True

class CalendarResponse(BaseModel):
    year: int
    month: int
    items: list[CalendarItem]
