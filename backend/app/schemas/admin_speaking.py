"""Admin contracts for reviewed speaking question bank management."""
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.utils.speaking_text import normalize_chinese


class SpeakingQuestionUpdate(BaseModel):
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


class SpeakingGenerateRequest(BaseModel):
    focus: Optional[str] = Field(default=None, max_length=300)


class SpeakingRejectRequest(BaseModel):
    reason: str = Field(min_length=1, max_length=500)


class SpeakingBatchReviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ids: list[int] = Field(min_length=1, max_length=50)
    action: Literal["publish", "reject"]
    reason: Optional[str] = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def clean_batch(self):
        self.ids = list(dict.fromkeys(self.ids))
        if self.action == "reject" and not (self.reason or "").strip():
            raise ValueError("reason is required when rejecting")
        if self.action == "publish":
            self.reason = None
        return self
