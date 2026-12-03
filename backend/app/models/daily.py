"""Daily content model - each day's push."""
from sqlalchemy import Column, Integer, String, Text, Date, UniqueConstraint, DateTime
from sqlalchemy.sql import func
from sqlalchemy.orm import relationship
from app.database import Base


class DailyContent(Base):
    __tablename__ = "daily_content"

    id = Column(Integer, primary_key=True, autoincrement=True)
    date = Column(Date, nullable=False, index=True)
    theme_zh = Column(String(100), nullable=False)
    theme_en = Column(String(100), nullable=False)
    introduction = Column(Text)
    practice_tips = Column(Text)
    category = Column(String(20), nullable=False)
    category_zh = Column(String(50), nullable=False)
    difficulty = Column(String(20), nullable=False, default="intermediate", server_default="intermediate", index=True)
    cefr_level = Column(String(16), nullable=False, default="B1-B2", server_default="B1-B2")
    status = Column(String(20), nullable=False, default="scheduled")
    image_path = Column(String(255), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    phrases = relationship("Phrase", back_populates="content", order_by="Phrase.sort_order")
    words = relationship("Word", back_populates="content", order_by="Word.sort_order")

    __table_args__ = (
        UniqueConstraint("date", "difficulty", name="uq_date_difficulty"),
    )

    def __repr__(self):
        return f"<DailyContent {self.date}: {self.theme_zh}>"

    @property
    def image_url(self):
        return f"/api/v1/daily/image/{self.id}/{self.image_path}" if self.image_path else None
