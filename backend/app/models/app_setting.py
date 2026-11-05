"""运行时可改的应用配置（后台管理页读写，优先级高于 .env）。"""

from datetime import datetime, timezone

from sqlalchemy import Column, Text, DateTime

from app.database import Base


class AppSetting(Base):
    __tablename__ = "app_settings"

    key = Column(Text, primary_key=True)
    value = Column(Text, nullable=False)
    updated_at = Column(
        DateTime, nullable=False,
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )
