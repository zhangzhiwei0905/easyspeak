#!/usr/bin/env python3
"""对账脚本：用 ElevenLabs 会话列表接口的权威时长修正 pending / settled_unverified 会话。

用法（宿主机，backend 目录下）：
    python scripts/reconcile_conversation_usage.py            # 实际写库
    python scripts/reconcile_conversation_usage.py --dry-run  # 只打印计划，不写库

DATABASE_URL / ELEVENLABS_API_KEY 等从 backend/.env 或环境变量读取（复用 app.config）。
不打印上游响应体（可能含转写文本），只输出 conversation_id 与时长/差额。
"""
import argparse
import asyncio
import logging
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import httpx  # noqa: E402

from app.config import get_settings  # noqa: E402
from app.database import SessionLocal  # noqa: E402
import app.models  # noqa: F401,E402  确保全部模型注册到 Base
from app.models.quota import ConversationSession  # noqa: E402
from app.utils.quota import (  # noqa: E402
    apply_adjustment,
    ensure_quota,
    net_deducted_seconds,
    parse_server_duration,
)

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
logger = logging.getLogger("easyspeak.reconcile")

MAX_PAGES = 5
PAGE_SIZE = 100
RECONCILEABLE = ("pending", "settled_unverified")


def fetch_conversations(api_base: str, api_key: str) -> dict:
    """拉 GET /v1/convai/conversations（cursor 分页，最多 MAX_PAGES 页）→ {id: 会话摘要}。"""
    url = f"{api_base.rstrip('/')}/v1/convai/conversations"
    result: dict = {}
    cursor = None
    with httpx.Client(timeout=30.0) as client:
        for page in range(MAX_PAGES):
            params = {"page_size": PAGE_SIZE}
            if cursor:
                params["cursor"] = cursor
            resp = client.get(url, params=params, headers={"xi-api-key": api_key})
            resp.raise_for_status()
            data = resp.json()
            for item in data.get("conversations") or []:
                if isinstance(item, dict) and isinstance(item.get("id"), str):
                    result[item["id"]] = item
            cursor = data.get("next_cursor")
            if not data.get("has_more") or not cursor:
                break
        else:
            logger.warning("达到 %s 页上限仍有更多数据，本次对账可能不完整", MAX_PAGES)
    return result


def reconcile(dry_run: bool) -> int:
    settings = get_settings()
    if not settings.ELEVENLABS_API_KEY:
        logger.warning("ELEVENLABS_API_KEY 未配置，跳过 ElevenLabs 对账")
        upstream = {}
    else:
        upstream = fetch_conversations(settings.ELEVENLABS_API_BASE, settings.ELEVENLABS_API_KEY)
        logger.info("ElevenLabs 上游会话 %s 条", len(upstream))

    db = SessionLocal()
    adjusted = settled = missing = 0
    try:
        sessions = (
            db.query(ConversationSession)
            .filter(ConversationSession.provider == "elevenlabs")
            .filter(ConversationSession.status.in_(RECONCILEABLE))
            .filter(ConversationSession.conversation_id.isnot(None))
            .all()
        )
        matched_ids = set()
        for session in sessions:
            item = upstream.get(session.conversation_id)
            if item is None:
                # 数据延迟或未连通：保持原状态，下次对账再试
                logger.info("会话 %s 未在上游列表中找到，跳过", session.conversation_id)
                continue
            matched_ids.add(session.conversation_id)
            authoritative = parse_server_duration(item)
            if authoritative is None:
                logger.info("会话 %s 上游无有效时长，跳过", session.conversation_id)
                continue

            quota = ensure_quota(db, session.openid)
            previous = net_deducted_seconds(db, session.openid, session.conversation_id)
            diff = authoritative - previous
            action = "无需修正" if diff == 0 else ("补扣" if diff > 0 else "退还")
            logger.info(
                "会话 %s [%s] 权威 %ss / 已扣 %ss → %s %ss",
                session.conversation_id, session.status, authoritative, previous, action, abs(diff),
            )
            if dry_run:
                settled += 1
                continue
            if diff != 0:
                apply_adjustment(
                    db, quota, diff, session.conversation_id,
                    note=f"对账脚本修正：暂扣 {previous}s → 权威 {authoritative}s",
                )
                adjusted += 1
            session.server_duration_seconds = authoritative
            cost = item.get("cost")
            if isinstance(cost, (int, float)) and not isinstance(cost, bool):
                session.credits_cost = int(cost)
            fiat = item.get("cost_fiat")
            if isinstance(fiat, (int, float)) and not isinstance(fiat, bool):
                session.cost_fiat = float(fiat)
            session.status = "settled"
            session.settled_at = datetime.now(timezone.utc)
            settled += 1

        # 上游有、库里没有 conversation_id 的会话（不该发生）→ warning
        for conv_id in upstream:
            if conv_id in matched_ids:
                continue
            exists = (
                db.query(ConversationSession.id)
                .filter(ConversationSession.conversation_id == conv_id)
                .first()
            )
            if exists is None:
                missing += 1
                logger.warning("上游会话 %s 在库中无对应记录", conv_id)

        if dry_run:
            db.rollback()
            logger.info("dry-run：计划结算 %s 条（差额修正 %s 条不写库）", settled, adjusted)
        else:
            db.commit()
            logger.info("完成：结算 %s 条，差额修正 %s 条，库中缺失 %s 条", settled, adjusted, missing)

        from app.utils.fish_audio import (
            FishUpstreamError, apply_fish_detail, get_agent_session,
        )
        fish_sessions = db.query(ConversationSession).filter(
            ConversationSession.provider == "fish_audio",
            ConversationSession.status.in_(RECONCILEABLE),
            ConversationSession.provider_session_id.isnot(None),
        ).all()
        fish_settled = 0
        for session in fish_sessions:
            try:
                item = asyncio.run(get_agent_session(settings, session.provider_session_id))
            except (FishUpstreamError, ValueError) as exc:
                logger.warning("Fish 会话状态暂不可用：%s", type(exc).__name__)
                continue
            if dry_run:
                logger.info("Fish 会话 %s [%s] 已获取权威状态，dry-run 不写库", session.session_id, session.status)
                fish_settled += 1
                continue
            result, _ = apply_fish_detail(db, session.session_id, item)
            if result and result["status"] == "settled":
                fish_settled += 1
        logger.info("Fish 对账：%s %s 条", "计划处理" if dry_run else "已结算", fish_settled)
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="对账 ElevenLabs 对话用量并修正额度")
    parser.add_argument("--dry-run", action="store_true", help="只打印计划，不写库")
    args = parser.parse_args()
    return reconcile(dry_run=args.dry_run)


if __name__ == "__main__":
    sys.exit(main())
