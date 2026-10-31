"""双击查词的词条缓存表（有道 jsonapi 代理命中后落库，后续不再打上游）。"""
from sqlalchemy import Column, Integer, String, Text, DateTime
from datetime import datetime, timezone

from app.database import Base


class DictWord(Base):
    __tablename__ = "dict_words"

    id = Column(Integer, primary_key=True, autoincrement=True)
    word = Column(String(64), unique=True, nullable=False, index=True)
    phonetic = Column(String(64), nullable=True)
    # 多行释义，按 \n 分隔；首行作为生词本列表里的 meaning
    translation = Column(Text, nullable=False, default="")
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))

    def __repr__(self) -> str:
        return f"<DictWord {self.word}>"
