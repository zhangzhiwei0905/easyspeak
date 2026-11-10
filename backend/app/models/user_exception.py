"""Persistent, bounded-retention user exception events."""
from datetime import datetime

from sqlalchemy import Boolean, Column, DateTime, Index, Integer, String, Text

from app.database import Base


class UserExceptionLog(Base):
    __tablename__ = "user_exception_logs"

    id = Column(Integer, primary_key=True, autoincrement=True)
    event_id = Column(String(64), nullable=False, unique=True, index=True)
    occurred_at = Column(DateTime, nullable=False, default=datetime.utcnow, index=True)
    received_at = Column(DateTime, nullable=False, default=datetime.utcnow)

    # Deliberately no User foreign key: deleting a test user must not erase the
    # retained diagnostic snapshot.
    user_id = Column(String(64), nullable=True, index=True)
    authenticated = Column(Boolean, nullable=False, default=False)
    account_type = Column(String(16), nullable=False, default="anonymous")
    account_label = Column(String(100), nullable=False, default="未登录")
    phone = Column(String(20), nullable=True)

    source = Column(String(16), nullable=False)
    module = Column(String(32), nullable=False)
    kind = Column(String(16), nullable=False)
    severity = Column(String(16), nullable=False)
    error_code = Column(String(120), nullable=False, index=True)
    reason = Column(String(240), nullable=False)

    request_id = Column(String(36), nullable=True)
    session_id = Column(String(36), nullable=True)
    method = Column(String(8), nullable=True)
    route = Column(String(240), nullable=True)
    status_code = Column(Integer, nullable=True)
    app_version = Column(String(32), nullable=True)
    client_build = Column(String(40), nullable=True)
    metadata_json = Column(Text, nullable=False, default="{}")

    __table_args__ = (
        Index("ix_user_exception_kind_severity_time", "kind", "severity", "occurred_at"),
        Index("ix_user_exception_user_time", "user_id", "occurred_at"),
        Index("ix_user_exception_source_module_time", "source", "module", "occurred_at"),
        Index("ix_user_exception_code_time", "error_code", "occurred_at"),
    )
