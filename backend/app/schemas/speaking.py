"""Typed API and model-output contracts for category translation practice."""
import re
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.utils.speaking_text import normalize_chinese


class StartSessionRequest(BaseModel):
    category_key: Optional[str] = Field(default=None, min_length=1, max_length=40)
    scene_id: Optional[int] = Field(default=None, gt=0)

    @model_validator(mode="after")
    def exactly_one_target(self):
        if (self.category_key is None) == (self.scene_id is None):
            raise ValueError("provide exactly one of category_key or scene_id")
        return self


class PlaybackRequest(BaseModel):
    variant: Literal["corrected", "natural", "alternative"]
    alternative_index: Optional[int] = Field(default=None, ge=0, le=1)

    @model_validator(mode="after")
    def alternative_index_required(self):
        if self.variant == "alternative" and self.alternative_index is None:
            raise ValueError("alternative_index is required")
        return self


class DimensionScores(BaseModel):
    model_config = ConfigDict(extra="forbid")

    semantic_accuracy: int = Field(ge=0, le=30)
    grammar: int = Field(ge=0, le=25)
    expression_flow: int = Field(ge=0, le=20)
    naturalness: int = Field(ge=0, le=15)
    context_fit: int = Field(ge=0, le=10)


class DiagnosisContrast(BaseModel):
    model_config = ConfigDict(extra="forbid")

    correct_option: str = Field(min_length=1, max_length=300)
    user_option: str = Field(min_length=1, max_length=300)
    difference_zh: str = Field(min_length=1, max_length=1000)
    correct_example: str = Field(min_length=1, max_length=600)
    user_example: str = Field(min_length=1, max_length=600)


class Diagnosis(BaseModel):
    model_config = ConfigDict(extra="forbid")

    original: str = Field(min_length=1, max_length=500)
    issue_type: Literal[
        "grammar", "modal_verb", "tense", "collocation", "word_choice",
        "register", "structure", "other",
    ]
    problem_zh: str = Field(min_length=1, max_length=1000)
    contrast: Optional[DiagnosisContrast] = None

    @model_validator(mode="after")
    def explain_structural_confusions(self):
        if self.issue_type in {"modal_verb", "tense", "collocation", "register"} and self.contrast is None:
            raise ValueError("contrast is required for this issue_type")
        return self


_AUDIO_CLAIM_RE = re.compile(
    r"(发音|口音|重音|语调|语速|停顿|音素|"
    r"pronunciation|accent|intonation|speech rate|pausing|phoneme)",
    re.IGNORECASE,
)


def _strings(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for item in value.values():
            yield from _strings(item)
    elif isinstance(value, list):
        for item in value:
            yield from _strings(item)


class EvaluationPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    dimension_scores: DimensionScores
    corrected_translation: str = Field(min_length=1, max_length=1200)
    most_natural_version: str = Field(min_length=1, max_length=1200)
    alternative_versions: list[str] = Field(default_factory=list, max_length=2)
    diagnoses: list[Diagnosis] = Field(default_factory=list, max_length=3)
    overall_comment_zh: str = Field(min_length=1, max_length=1400)
    retry_focus: str = Field(min_length=1, max_length=800)

    @model_validator(mode="after")
    def reject_audio_claims(self):
        if any(_AUDIO_CLAIM_RE.search(text) for text in _strings(self.model_dump())):
            raise ValueError("audio delivery claims are not allowed")
        return self


class SummaryPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    strengths: list[str] = Field(min_length=1, max_length=4)
    recurring_problems: list[str] = Field(default_factory=list, max_length=4)
    recap_sequences: list[int] = Field(min_length=2, max_length=3)

    @model_validator(mode="after")
    def unique_recap_sequences(self):
        if len(set(self.recap_sequences)) != len(self.recap_sequences):
            raise ValueError("recap sequences must be unique")
        if any(sequence < 1 or sequence > 10 for sequence in self.recap_sequences):
            raise ValueError("recap sequence out of range")
        return self


class GeneratedSpeakingQuestion(BaseModel):
    model_config = ConfigDict(extra="forbid")

    chinese_text: str = Field(min_length=2, max_length=120)
    communicative_intent: str = Field(min_length=2, max_length=300)
    reference_answers: list[str] = Field(min_length=1, max_length=3)
    key_language: list[str] = Field(min_length=1, max_length=4)
    difficulty: Literal["basic", "intermediate", "advanced"]
    subscene_tags: list[str] = Field(min_length=1, max_length=3)
    register: Literal["casual", "neutral", "polite", "formal"]

    @model_validator(mode="after")
    def clean_fields(self):
        for name in ("reference_answers", "key_language", "subscene_tags"):
            values = [str(value).strip() for value in getattr(self, name)]
            if any(not value for value in values):
                raise ValueError(f"{name} cannot contain blank values")
            setattr(self, name, values)
        if not normalize_chinese(self.chinese_text):
            raise ValueError("chinese_text cannot be blank")
        return self


class SpeakingGenerationPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    questions: list[GeneratedSpeakingQuestion] = Field(min_length=20, max_length=20)

    @model_validator(mode="after")
    def unique_chinese(self):
        normalized = [normalize_chinese(item.chinese_text) for item in self.questions]
        if len(set(normalized)) != len(normalized):
            raise ValueError("generated Chinese questions must be unique")
        return self
