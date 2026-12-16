"""AI 对话额度模型：账户、流水、会话记录、兑换码（design.md §2，全部新增表不改旧表）。"""
import uuid
from sqlalchemy import Column, Integer, String, Text, Float, Boolean, DateTime, ForeignKey
from datetime import datetime, timezone
from app.database import Base


class UserQuota(Base):
    """每用户一行的秒级额度账户（懒初始化，首次触达时发放赠送额度）。"""
    __tablename__ = "user_quota"

    openid = Column(String(64), ForeignKey("users.openid"), primary_key=True)
    balance_seconds = Column(Integer, nullable=False, default=0)   # 扣减时 clamp 到 0，不为负
    active_session_id = Column(String(36), nullable=True)
    active_session_expires_at = Column(DateTime, nullable=True)
    gifted_seconds = Column(Integer, nullable=False, default=0)    # 累计赠送（含兑换码）
    consumed_seconds = Column(Integer, nullable=False, default=0)  # 累计消耗
    updated_at = Column(DateTime, default=lambda: datetime.now(timezone.utc),
                        onupdate=lambda: datetime.now(timezone.utc))

    def __repr__(self):
        return f"<UserQuota {self.openid} balance={self.balance_seconds}>"


class QuotaTransaction(Base):
    """所有额度变动的流水（grant/consume/redeem/adjust），为后续真实支付预留结构。"""
    __tablename__ = "quota_transactions"

    id = Column(Integer, primary_key=True, autoincrement=True)
    openid = Column(String(64), ForeignKey("users.openid"), nullable=False, index=True)
    kind = Column(String(16), nullable=False)       # grant | consume | redeem | adjust
    amount_seconds = Column(Integer, nullable=False)  # 正=入账，负=扣减
    balance_after = Column(Integer, nullable=False)
    conversation_id = Column(String(64), nullable=True, index=True)
    verified = Column(Boolean, nullable=True)       # consume 专用：时长是否服务端核实
    note = Column(Text, nullable=True)              # 超额秒数、批次、修正原因
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), index=True)

    def __repr__(self):
        return f"<QuotaTransaction {self.openid} {self.kind} {self.amount_seconds}>"


class ConversationSession(Base):
    """一次实时对话会话：签发 token 时创建（pending），结算后 settled / settled_unverified。"""
    __tablename__ = "conversation_sessions"

    id = Column(Integer, primary_key=True, autoincrement=True)
    openid = Column(String(64), ForeignKey("users.openid"), nullable=False, index=True)
    conversation_id = Column(String(64), nullable=True, unique=True, index=True)
    session_id = Column(String(36), nullable=False, unique=True, default=lambda: str(uuid.uuid4()))
    provider = Column(String(16), nullable=False, default="elevenlabs", index=True)
    provider_session_id = Column(Text, nullable=True)
    provider_model = Column(String(128), nullable=True)
    provider_region = Column(String(32), nullable=True)
    mode = Column(String(16), nullable=False, default="free", server_default="free")
    content_id = Column(Integer, nullable=True, index=True)
    scenario_snapshot_json = Column(Text, nullable=True)
    policy_snapshot_json = Column(Text, nullable=True)
    prompt_version = Column(String(64), nullable=True)
    prompt_hash = Column(String(64), nullable=True)
    session_limit_seconds = Column(Integer, nullable=False, default=600)
    started_at = Column(DateTime, nullable=True)
    ended_at = Column(DateTime, nullable=True)
    deadline_at = Column(DateTime, nullable=True)
    last_activity_at = Column(DateTime, nullable=True)
    relay_active_seconds = Column(Float, nullable=False, default=0)
    stop_requested_at = Column(DateTime, nullable=True)
    # Relay ownership survives admission release while the old transport drains.
    transport_expires_at = Column(DateTime, nullable=True)
    transport_closed_at = Column(DateTime, nullable=True)
    duration_source = Column(String(32), nullable=True)
    ticket_hash = Column(String(64), nullable=True, unique=True, index=True)
    ticket_expires_at = Column(DateTime, nullable=True)
    ticket_consumed_at = Column(DateTime, nullable=True)
    accounted_seconds = Column(Integer, nullable=False, default=0)
    provider_usage = Column(Text, nullable=True)
    usage_complete = Column(Boolean, nullable=False, default=False)
    transcript_status = Column(String(16), nullable=True)
    transcript_json = Column(Text, nullable=True)
    transcript_synced_at = Column(DateTime, nullable=True)
    transcript_deleted_at = Column(DateTime, nullable=True)
    transcript_message_count = Column(Integer, nullable=True)
    transcript_models_json = Column(Text, nullable=True)
    transcript_attempts = Column(Integer, nullable=False, default=0)
    transcript_next_attempt_at = Column(DateTime, nullable=True)
    transcript_revision = Column(Integer, nullable=False, default=0)
    history_duration_seconds = Column(Integer, nullable=True)
    voice_connected_at = Column(DateTime, nullable=True)
    wrap_cue_sent_at = Column(DateTime, nullable=True)
    audio_diagnostics_json = Column(Text, nullable=True)
    token_issued_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    client_duration_seconds = Column(Integer, nullable=True)  # 前端上报（暂扣依据）
    server_duration_seconds = Column(Integer, nullable=True)  # ElevenLabs 核实（权威）
    credits_cost = Column(Integer, nullable=True)             # ElevenLabs cost（积分）
    cost_fiat = Column(Float, nullable=True)
    status = Column(String(32), nullable=False, default="pending", index=True)
    settled_at = Column(DateTime, nullable=True)

    def __repr__(self):
        return f"<ConversationSession {self.openid} {self.conversation_id} {self.status}>"


class ConversationStartAttempt(Base):
    """Durable owner-scoped fence, including Stop arriving before bootstrap."""
    __tablename__ = "conversation_start_attempts"

    openid = Column(String(64), ForeignKey("users.openid"), primary_key=True)
    start_attempt_id = Column(String(36), primary_key=True)
    session_id = Column(String(36), nullable=True)
    cancelled_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), nullable=False)


class RedeemCode(Base):
    """兑换码：管理端批量生成，明文仅生成时返回一次，列表接口脱敏。"""
    __tablename__ = "redeem_codes"

    code = Column(String(32), primary_key=True)  # 大写，形如 ES-XXXXXXXXXX
    minutes = Column(Integer, nullable=False)
    batch = Column(String(64), nullable=True)
    note = Column(Text, nullable=True)
    used_by = Column(String(64), ForeignKey("users.openid"), nullable=True)
    used_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), index=True)

    def __repr__(self):
        return f"<RedeemCode {self.code[:6]}**** minutes={self.minutes} used_by={self.used_by}>"
