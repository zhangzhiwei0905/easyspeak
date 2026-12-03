"""Persistent one-time email verification codes."""
from sqlalchemy import Column, DateTime, Integer, String

from app.database import Base


class EmailOtp(Base):
    __tablename__ = "email_otps"

    email = Column(String(255), primary_key=True)
    purpose = Column(String(32), primary_key=True, default="login")
    code_hash = Column(String(64), nullable=False)
    salt = Column(String(32), nullable=False)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    sent_at = Column(DateTime(timezone=True), nullable=False)
    attempts = Column(Integer, nullable=False, default=0)
