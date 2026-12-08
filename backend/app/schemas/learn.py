"""Pydantic schemas for immersive learning sessions."""
from app.schemas.memory_activity import MemoryActivityContext, MemorySubmission
from pydantic import BaseModel, Field
from typing import Literal, Optional, Union
from datetime import datetime
from app.schemas.achievement import AchievementFeedback
from app.schemas.checkin import CheckInFeedback


class LearnQuizOption(BaseModel):
    key: str  # 'A', 'B', 'C', 'D'
    text: str


class LearnQuiz(BaseModel):
    """A pre-generated quiz for a learning stage."""
    question: str
    options: list[LearnQuizOption]
    answer: str  # correct option key
    hint: Optional[str] = None


class Stage4Quiz(BaseModel):
    """第四阶段（延迟回忆）的拼写题：词块或字母块拼出目标。"""
    type: str  # 'word_select'（短语词块）| 'letter_select'（单词字母）
    prompt: str
    word_tiles: list[str]
    correct_phrase: str


class LearnPhraseItem(BaseModel):
    """A phrase item with all data needed for the 4-stage learning flow."""
    id: int
    type: str = "phrase"
    phrase: str
    meaning: str
    explanation: str
    example_en: Optional[str] = None
    example_cn: Optional[str] = None
    source: Optional[str] = None
    # Pre-generated quizzes for stage 2 and 3
    stage2_quiz: LearnQuiz  # comprehension: English → Chinese meaning
    stage3_quiz: LearnQuiz  # practice: fill-in-the-blank
    stage4_quiz: Optional[Stage4Quiz] = None  # recall: word tiles


class LearnWordItem(BaseModel):
    """A word item with all data needed for the 4-stage learning flow."""
    id: int
    type: str = "word"
    word: str
    phonetic: Optional[str] = None
    part_of_speech: Optional[str] = None
    meaning: str
    example: Optional[str] = None
    example_cn: Optional[str] = None
    usage_note: Optional[str] = None
    context_meanings: list[dict[str, str]] = Field(default_factory=list)
    # Pre-generated quizzes for stage 2 and 3
    stage2_quiz: LearnQuiz  # comprehension: English → Chinese meaning
    stage3_quiz: LearnQuiz  # practice: meaning → pick word, or fill blank
    stage4_quiz: Optional[Stage4Quiz] = None  # recall: letter tiles


class LearnSessionRequest(BaseModel):
    """Request to create a learning session."""
    activity_id: Optional[str] = Field(default=None, min_length=1, max_length=128)
    memory_version: Optional[int] = None
    content_id: int  # daily_content.id
    learn_type: Literal["phrase", "word"] = "phrase"


class LearnSessionResponse(BaseModel):
    """Response containing all learning data for a session."""
    memory_activity: Optional[MemoryActivityContext] = None
    session_id: str
    learn_type: str  # 'phrase' or 'word'
    theme_zh: str
    theme_en: str
    items: list[Union[LearnPhraseItem, LearnWordItem]]
    total_items: int
    batch_size: int = 5
    content_date: Optional[str] = None  # 业务日期；前端据此拦截历史内容的新学习
    # 该类型在服务器端已全部有学习记录。换设备或旧缓存让入口误判时，
    # 前端据此提示「今天已学完」，而不是让用户从头再学一遍
    already_completed: bool = False
    other_type_completed: bool = False


class LearnProgressItem(BaseModel):
    """Progress update for a single item."""
    item_id: int
    item_type: str  # 'phrase' or 'word'
    mastery: int  # 0-4: 0=forgot, 1=fuzzy, 3=remembered, 4=solid (5=known/excluded)
    known: bool = False


class LearnProgressRequest(BaseModel):
    """Batch progress update after learning session."""
    memory: Optional[MemorySubmission] = None
    content_id: int
    learn_type: Literal["phrase", "word"]
    items: list[LearnProgressItem]


class LearnReportRequest(BaseModel):
    """Submit learning report with stats."""
    memory: Optional[MemorySubmission] = None
    content_id: int
    learn_type: Literal["phrase", "word"]
    total_items: int = Field(ge=1)
    first_pass_correct: int  # items correct on first try in stage 2+3
    retry_correct: int  # items correct after retry
    duration_seconds: int  # total learning time
    mastery_distribution: dict[str, int]  # {"forgot": 1, "fuzzy": 3, ...}


class LearnReportResponse(BaseModel):
    """Response after submitting learning report."""
    memory_results: list[dict] = Field(default_factory=list)
    capability_refresh: bool = False
    study_streak: int
    total_study_days: int
    daily_completed: bool = False
    message: str = "学习记录已保存"
    achievement_feedback: AchievementFeedback = Field(default_factory=AchievementFeedback)
    check_in: Optional[CheckInFeedback] = None


class LearnDraftUpsertRequest(BaseModel):
    content_id: int
    learn_type: Literal["phrase", "word"]
    phase: Literal["exposure", "quiz", "recall"]
    saved_at_ms: int = Field(..., ge=0)
    draft: dict


class LearnDraftResponse(BaseModel):
    draft: Optional[dict] = None
    saved_at_ms: Optional[int] = None
    already_completed: bool = False
