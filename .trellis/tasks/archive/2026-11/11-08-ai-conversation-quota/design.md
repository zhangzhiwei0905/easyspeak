# 技术设计：AI 对话额度系统

## 1. 边界与总体结构

```
前端 Conversation 页                     后端 FastAPI                        ElevenLabs
─────────────────────                ──────────────────                  ─────────────
进入页面 → GET /quota/me ────────────▶ 懒初始化账户(赠15min)
开始对话 → GET /conversation/token ──▶ 预检余额≥60s
                                      ├─ 不足 → 402 quota_exhausted
                                      └─ 通过 → 建 session(pending) ─────▶ GET /v1/convai/conversation/token
             ◀── token+conversation_id+balance_seconds
WebRTC 直连通话（上限 = min(600, 余额)）◀───────────────────────────────▶ Agent 云端
挂断 → POST /conversation/session-end ▶ 结算：GET /v1/convai/conversations/{id} ─▶ 权威时长
             ◀── 本次消耗/最新余额        ├─ 成功 → verified 扣减
                                      └─ 失败 → 按客户端时长暂扣(unverified)
对账脚本（手动/cron）─────────────────▶ 扫 pending/unverified，按列表接口修正
```

新增独立路由 `app/routers/quota.py`（账户/流水/兑换），会话与结算逻辑留在 `app/routers/conversation.py`（同一资源域），管理端兑换码接口进 `app/routers/admin.py`。

## 2. 数据模型（新文件 `app/models/quota.py`）

无 Alembic，靠 `create_all()` 建表；全部只增不改现有表。

```python
class UserQuota(Base):            # 表 user_quota
    openid      = Column(String(64), ForeignKey("users.openid"), primary_key=True)
    balance_seconds = Column(Integer, nullable=False, default=0)   # 可为负？否：扣减时 clamp 0
    gifted_seconds  = Column(Integer, nullable=False, default=0)   # 累计赠送（含兑换码）
    consumed_seconds= Column(Integer, nullable=False, default=0)   # 累计消耗
    updated_at  = Column(DateTime, ...)

class QuotaTransaction(Base):     # 表 quota_transactions
    id          = Column(Integer, primary_key=True)
    openid      = Column(String(64), ForeignKey("users.openid"), index=True)
    kind        = Column(String(16))   # grant | consume | redeem | adjust
    amount_seconds = Column(Integer)   # 正=入账，负=扣减
    balance_after  = Column(Integer)
    conversation_id = Column(String(64), nullable=True, index=True)
    verified    = Column(Boolean, nullable=True)   # consume 专用：时长是否服务端核实
    note        = Column(Text, nullable=True)      # 超额秒数、批次、修正原因
    created_at  = Column(DateTime, ...)

class ConversationSession(Base):  # 表 conversation_sessions
    id          = Column(Integer, primary_key=True)
    openid      = Column(String(64), ForeignKey("users.openid"), index=True)
    conversation_id = Column(String(64), nullable=True, unique=True, index=True)
    token_issued_at = Column(DateTime)
    client_duration_seconds = Column(Integer, nullable=True)  # 前端上报
    server_duration_seconds = Column(Integer, nullable=True)  # ElevenLabs 核实
    credits_cost = Column(Integer, nullable=True)             # ElevenLabs cost
    cost_fiat    = Column(Float, nullable=True)
    status      = Column(String(16), default="pending")  # pending | settled_unverified | settled
    settled_at  = Column(DateTime, nullable=True)

class RedeemCode(Base):           # 表 redeem_codes
    code        = Column(String(32), primary_key=True)   # 大写，形如 ES-XXXX-XXXX
    minutes     = Column(Integer, nullable=False)
    batch       = Column(String(64), nullable=True)
    note        = Column(Text, nullable=True)
    used_by     = Column(String(64), ForeignKey("users.openid"), nullable=True)
    used_at     = Column(DateTime, nullable=True)
    created_at  = Column(DateTime, ...)
```

`app/models/__init__.py` 注册导出。

## 3. 契约（API）

| 方法/路径 | 鉴权 | 请求 | 响应 | 备注 |
|---|---|---|---|---|
| GET /api/v1/quota/me | JWT | - | `{balance_seconds, gifted_seconds, consumed_seconds, gift_minutes, transactions:[{kind,amount_seconds,balance_after,note,created_at} ≤10]}` | 懒初始化 |
| POST /api/v1/quota/redeem | JWT | `{code}` | `{balance_seconds, added_seconds}` | 400 无效/已用；429 限频（每用户 5 次/分钟） |
| GET /api/v1/conversation/token | JWT | - | 原响应 + `balance_seconds`, `session_limit_seconds` | 余额<60 → 402 `{detail, code:"quota_exhausted", balance_seconds}` |
| POST /api/v1/conversation/session-end | JWT | `{conversation_id, client_duration_seconds}` | `{consumed_seconds, verified, balance_seconds}` | conversation_id 不属于该用户 → 403；重复上报幂等返回已结算结果 |
| POST /api/v1/admin/redeem-codes | X-API-Key | `{count≤200, minutes≤600, batch?, note?}` | `{codes:[{code,minutes,batch}]}` | 明文仅此一次返回 |
| GET /api/v1/admin/redeem-codes | X-API-Key | `?page&size` | `{items:[{code_masked,minutes,batch,used_by,used_at,created_at}], total}` | 列表脱敏 `ES-****-XXXX` |

错误响应遵循项目现有 HTTPException(detail) 风格；402 附加结构化字段供前端识别（HTTPException detail 用 dict）。

## 4. 核心流程与决策

### 4.1 懒发放（幂等）
`ensure_quota(db, openid) -> UserQuota`：无行则插入 `balance = gift_minutes*60`，同事务写 grant 流水。gift_minutes 读 `get_setting(db, "conversation_gift_minutes")`，缺省回退 `settings.CONVERSATION_GIFT_MINUTES`（新配置，默认 15）。并发首访用 PostgreSQL `INSERT ... ON CONFLICT DO NOTHING`（SQLAlchemy `postgresql.insert`）防重；SQLite 测试同样支持该语法。

### 4.2 结算（幂等，服务端权威）
`settle_session(db, openid, conversation_id, client_duration)`：
1. 查该用户的 session 行；status == settled → 直接返回既有结果（幂等）。
2. 调 ElevenLabs `GET /v1/convai/conversations/{conversation_id}`（复用 httpx、8s 超时、不记敏感体）。
   - 成功且 `call_duration_secs` 有效 → duration=server 值，verified=true，status=settled。
   - 失败/未就绪 → duration=client 值（clamp 到 [0, 660]），verified=false，status=settled_unverified。
3. 扣减：`deduct = min(duration, balance)`；balance-=deduct；consumed+=deduct；超额部分 `duration-deducted` 写入流水 note。写 consume 流水（verified 标记）。
4. 更新 session 行 server/client duration、cost、settled_at。
5. client_duration 缺失且服务端也没有 → 保持 pending，不扣，等对账。

### 4.3 对账修正
`scripts/reconcile_conversation_usage.py`（手动/cron，走宿主机代理不需要）：拉 `GET /v1/convai/conversations`（分页），对 status ∈ {pending, settled_unverified} 且 conversation_id 匹配的会话：取权威时长；若与已扣不符 → 差额 adjust 流水（多退少补），status → settled。同时把"有 conversation_id 但库里没有的会话"（不该发生）记 warning。

### 4.4 前端上限
token 响应带 `balance_seconds`；前端 `sessionLimit = Math.min(600, Math.max(60, balance_seconds))`，现有 10 分钟计时器改为对照 sessionLimit；到时挂断提示文案区分"10 分钟上限"与"额度用完"。挂断（onDisconnect、手动结束、pagehide 前）POST session-end（pagehide 用 `navigator.sendBeacon` 或 fetch keepalive，失败可容忍——对账兜底）。

### 4.5 防滥用
- token 端点已有 JWT；增加限频（复用 `app/utils/ratelimit.py`，如 10 次/分钟/用户）防刷 pending 会话。
- redeem 限频 5 次/分钟/用户；码格式 `ES-` 前缀 + 10 位大写字母数字（secrets.choice），熵足够防枚举。
- session-end 只接受属于当前用户的 conversation_id。

## 5. 兼容性 / 回滚

- 全部为新表 + 新端点；对 `/conversation/token` 的改动是**增量字段 + 新增 402 分支**。旧版前端（缓存的 SW）拿到多余字段无感知；但旧前端不识别 402 → 需要前端同批次发布（deploy.sh 全量）。
- 回滚：还原代码即可，新表留存不影响旧逻辑；`__CONVERSATION_ENABLED__` 构建开关可整体下线对话入口。
- 上线顺序：先后端（懒发放自动生效）→ 后前端。中间态旧前端 + 新后端：token 正常签发但**不扣费**（无 session-end 上报）→ 靠对账脚本兜底扣减，可接受。

## 6. 测试策略

- `backend/tests/test_quota.py`（新增）：懒发放幂等、402 预检、结算三分支（verified / unverified / pending）、重复上报幂等、兑换（成功/重复/无效/限频）、管理端生成与脱敏。ElevenLabs 全部用 monkeypatch mock httpx，SQLite 内存库，遵循现有 test_conversation.py 的 fixture 风格。
- `web/tests/quota.spec.ts`（新增）+ 更新 `conversation.spec.ts`：额度卡片渲染、402 引导、动态上限挂断、recharge 页兑换流程、360–1920 无溢出。
- 对账脚本提供 `--dry-run`。
