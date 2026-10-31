"""Favorite (生词本) — 收藏的单词/短语/查词生词，跨设备跟随账号。"""
from sqlalchemy import (
    Column,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
)
from sqlalchemy.orm import relationship
from datetime import datetime, timezone

from app.database import Base


class Favorite(Base):
    __tablename__ = "favorites"
    __table_args__ = (
        # Postgres 唯一索引对 NULL 不去重，按列拆约束即可保证不重复收藏
        UniqueConstraint("openid", "phrase_id", name="uq_favorite_phrase"),
        UniqueConstraint("openid", "word_id", name="uq_favorite_word"),
        # 查词生词唯一性：NULL 在 sqlite/postgres 唯一索引里互不冲突，普通唯一索引即可
        Index("uq_favorite_dict_word", "openid", "dict_word_id", unique=True),
    )

    id = Column(Integer, primary_key=True, autoincrement=True)
    openid = Column(String(64), ForeignKey("users.openid"), nullable=False, index=True)
    phrase_id = Column(Integer, ForeignKey("phrases.id"), nullable=True, index=True)
    word_id = Column(Integer, ForeignKey("words.id"), nullable=True, index=True)
    dict_word_id = Column(Integer, ForeignKey("dict_words.id"), nullable=True, index=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))

    phrase = relationship("Phrase")
    word = relationship("Word")
    dict_word = relationship("DictWord")

    def __repr__(self) -> str:
        item = self.dict_word_id or self.word_id or self.phrase_id
        return f"<Favorite {self.openid} item={item}>"
