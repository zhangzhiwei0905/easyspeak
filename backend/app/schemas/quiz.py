"""Pydantic schemas for quiz."""
from app.schemas.memory_activity import MemoryActivityContext, MemorySubmission
from pydantic import BaseModel, Field
from typing import Optional
from app.schemas.achievement import AchievementFeedback


class QuizOption(BaseModel):
    key: str  # 'A', 'B', 'C', 'D'
    text: str
    is_answer: bool = False


class QuizQuestion(BaseModel):
    memory_activity: Optional[MemoryActivityContext] = None
    check_id: Optional[str] = None
    question_id: int
    question_type: str  # phrase/word choice, listening, fill, reorder question type
    interaction_type: str  # 'choice' | 'word_select' | 'listening_choice' | 'reorder'
    prompt: str
    options: list[QuizOption] = []
    placeholder: Optional[str] = None
    accepted_answers: list[str] = []
    hint: Optional[str] = None
    item_type: Optional[str] = None  # 'phrase' or 'word'
    tts_text: Optional[str] = None  # text for frontend TTS playback
    meaning: Optional[str] = None  # canonical target meaning, displayed after answering
    explanation: Optional[str] = None  # detailed explanation for review


class QuizGenerateRequest(BaseModel):
    activity_id: Optional[str] = Field(default=None, min_length=1, max_length=128)
    memory_version: Optional[int] = None
    mode: Optional[str] = "random"  # 'random' | 'theme' | 'wrong_review'
    question_count: int = Field(default=10, ge=1, le=50)
    content_ids: Optional[list[int]] = None
    question_types: Optional[list[str]] = None
    category: Optional[list[str]] = None  # filter by content category keys


class QuizSubmitAnswer(BaseModel):
    question_id: int
    question_type: str
    answer: str


class QuizSubmitRequest(BaseModel):
    memory: Optional[MemorySubmission] = None
    answers: list[QuizSubmitAnswer]


class QuizResultItem(BaseModel):
    question_id: int
    question_type: str
    prompt: str
    user_answer: str
    correct_answer: str
    correct: bool
    hint: Optional[str] = None  # explanation or hint for review
    tts_text: Optional[str] = None
    meaning: Optional[str] = None
    explanation: Optional[str] = None


class QuizResult(BaseModel):
    memory_results: list[dict] = Field(default_factory=list)
    capability_refresh: bool = False
    total: int
    correct: int
    accuracy: float
    details: list[QuizResultItem]
    achievement_feedback: AchievementFeedback = Field(default_factory=AchievementFeedback)


class QuizStats(BaseModel):
    memory: Optional[dict[str, int]] = None
    total_answered: int = 0
    total_correct: int = 0
    accuracy: float = 0.0
    streak_days: int = 0
    weekly_answered: int = 0
    weekly_goal: int = 50
    weekly_percent: int = 0
    wrong_count: int = 0
    by_type: list[dict] = []


class QuizThemeItem(BaseModel):
    content_id: int
    theme_zh: str
    theme_en: str
    question_count: int = 0


class QuizCategoryItem(BaseModel):
    key: str
    label: str
    content_count: int = 0
    question_count: int = 0
