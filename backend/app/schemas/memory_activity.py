"""Versioned first-response envelopes. Recall answers are explicit user self-reports."""
from __future__ import annotations
from typing import Literal, Optional, Union
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictStr


class MemoryActivityContext(BaseModel):
    version: Literal[2] = 2
    activity_id: str = Field(min_length=1, max_length=128)
    source: Literal["learn", "quiz", "review"]


class MemoryAnswer(BaseModel):
    model_config = ConfigDict(extra="forbid")
    check_id: str
    answer: Optional[Union[StrictStr, StrictBool]] = None
    revealed: bool = False
    skipped: bool = False


class MemoryItemSubmission(BaseModel):
    model_config = ConfigDict(extra="forbid")
    item_type: Literal["word", "phrase"]
    item_id: int = Field(gt=0)
    answers: list[MemoryAnswer] = Field(default_factory=list)
    receipt_id: Optional[int] = None
    # Final completion history is separate from the already sealed failure evidence.
    completion_answers: list[MemoryAnswer] = Field(default_factory=list)
    known: bool = False
    mastered_30d: bool = False


class MemorySubmission(MemoryActivityContext):
    model_config = ConfigDict(extra="forbid")
    items: list[MemoryItemSubmission] = Field(min_length=1)
