"""Turn-based LLM helpers for travel camp roleplay and evaluation."""
from __future__ import annotations

from contextlib import nullcontext
import json
import logging
from typing import Any, Optional

from sqlalchemy.orm import Session

from app.utils.ai_call_log import (
    ai_call_scene,
    clear_last_ai_call_log_id,
    get_last_ai_call_log_id,
    mark_ai_call_error,
)
from app.utils.provider import ProviderError, chat_completion, resolve_provider

logger = logging.getLogger("easyspeak.camp_ai")


class CampAIError(RuntimeError):
    def __init__(self, code: str, message: str = "AI 服务暂时不可用"):
        super().__init__(message)
        self.code = code
        self.message = message


def _extract_json_dict(raw: str) -> Optional[dict[str, Any]]:
    text = (raw or "").strip()
    if not text:
        return None
    if text.startswith("```"):
        text = text.split("\n", 1)[1] if "\n" in text else text[3:]
        if text.endswith("```"):
            text = text[:-3]
        text = text.strip()
    try:
        parsed = json.loads(text)
        if isinstance(parsed, dict):
            return parsed
    except (TypeError, ValueError):
        pass

    decoder = json.JSONDecoder()
    idx = 0
    while idx < len(text):
        start = text.find("{", idx)
        if start == -1:
            break
        try:
            parsed, _ = decoder.raw_decode(text, start)
            if isinstance(parsed, dict):
                return parsed
        except ValueError:
            pass
        idx = start + 1
    return None


async def _call_json_llm(
    db: Session,
    messages: list[dict[str, str]],
    *,
    temperature: float,
    max_tokens: int,
    timeout: float = 40.0,
    scene: Optional[str] = None,
) -> dict[str, Any]:
    cfg = resolve_provider(db, scene_key=scene)
    if not cfg.api_key:
        raise CampAIError("ai_unavailable", "AI 服务未配置")
    # Never hold an open read transaction across an upstream network request.
    db.rollback()
    provider_label = getattr(cfg, "provider_name", None) or getattr(cfg, "base_url", None) or "default"
    protocol = getattr(cfg, "protocol", "unknown")
    model = getattr(cfg, "model", "unknown")
    safe_budget = max(max_tokens, 2400)
    try:
        with ai_call_scene(scene) if scene else nullcontext():
            try:
                raw = await chat_completion(
                    cfg,
                    messages,
                    temperature=temperature,
                    max_tokens=max_tokens,
                    timeout=timeout,
                    json_mode=True,
                )
            except ProviderError as first_exc:
                logger.warning(
                    "Camp AI first attempt failed provider=%s protocol=%s model=%s err=%s detail=%s; retrying",
                    provider_label,
                    protocol,
                    model,
                    type(first_exc).__name__,
                    str(first_exc)[:160],
                )
                raw = await chat_completion(
                    cfg,
                    messages,
                    temperature=min(temperature, 0.2),
                    max_tokens=safe_budget,
                    timeout=timeout,
                    json_mode=True,
                )

            first_log_id = get_last_ai_call_log_id()
            parsed = _extract_json_dict(raw)
            if parsed is not None:
                return parsed

            mark_ai_call_error(
                first_log_id,
                f"Camp AI JSON parse failed (raw_len={len(raw or '')})",
                secrets=[cfg.api_key],
            )
            clear_last_ai_call_log_id()
            logger.warning(
                "Camp AI invalid JSON provider=%s protocol=%s model=%s raw_len=%d; repairing",
                provider_label,
                protocol,
                model,
                len(raw or ""),
            )
            repair_messages = messages + [
                {"role": "assistant", "content": raw},
                {
                    "role": "user",
                    "content": "上一个输出不是合法 JSON 对象。请严格按要求只返回一个合法 JSON 对象，不要包含 Markdown 代码围栏或额外说明。",
                },
            ]
            repaired = await chat_completion(
                cfg,
                repair_messages,
                temperature=0.0,
                max_tokens=safe_budget,
                timeout=timeout,
                json_mode=True,
            )
            repaired_log_id = get_last_ai_call_log_id()
            parsed = _extract_json_dict(repaired)
            if parsed is None:
                mark_ai_call_error(
                    repaired_log_id,
                    f"Camp AI repair JSON parse failed (repaired_len={len(repaired or '')})",
                    secrets=[cfg.api_key],
                )
                logger.warning(
                    "Camp AI repair failed provider=%s protocol=%s model=%s repaired_len=%d",
                    provider_label,
                    protocol,
                    model,
                    len(repaired or ""),
                )
                raise CampAIError("ai_invalid_output", "AI 返回格式异常，请重试")
            return parsed
    except CampAIError:
        raise
    except (ProviderError, ValueError, TypeError) as exc:
        logger.warning(
            "Camp AI call failed provider=%s protocol=%s model=%s err=%s detail=%s",
            provider_label,
            protocol,
            model,
            type(exc).__name__,
            str(exc)[:160],
        )
        raise CampAIError("roleplay_ai_failed", "AI 暂时没有回应，请重试") from exc
    except Exception as exc:
        logger.warning(
            "Camp AI unexpected failure provider=%s protocol=%s model=%s err=%s",
            provider_label,
            protocol,
            model,
            type(exc).__name__,
        )
        raise CampAIError("roleplay_ai_failed", "AI 暂时没有回应，请重试") from exc


def _build_turn_system_prompt(
    *,
    day: int,
    day_content: dict[str, Any],
    city: str,
    level: str,
    tasks_state: dict[str, bool],
    complication_due: Optional[dict[str, str]],
    user_turns: int,
    camp_title: str = "出国旅行 7 天打卡营",
    context_label: str = "目的地",
    extra_rules: Optional[str] = None,
) -> str:
    roleplay = day_content["final_roleplay"] if day == 7 else day_content["roleplay"]
    station_count = max(1, len(roleplay["tasks"]))
    max_turns_hint = max(10, station_count * 2)
    tasks_lines = "\n".join(
        f"- {t['id']} (已完成={bool(tasks_state.get(t['id']))}): {t['criteria_en']}"
        for t in roleplay["tasks"]
    )
    diff_guide = (
        "难度 basic：请用短而清晰的日常简单句，关键数字、时间、金额或确认细节用清楚方式重复确认一次。"
        if level == "basic"
        else "难度 advanced：请用自然地道语速与较完整表达，不刻意简化。"
    )
    complication_block = (
        f"【本轮必须触发突发状况】：请在你的英语回复中自然引入以下突发情况：{complication_due['instruction_en']}，并把 complication_triggered 设为 true。"
        if complication_due
        else "本轮无需引入新的突发状况，complication_triggered 设为 false。"
    )
    station_guide = (
        f"你是全程考官，请按 Station 1→{station_count} 顺序自然推进（当前用户第 "
        f"{user_turns + 1} 轮，最多约 {max_turns_hint} 轮内完成 {station_count} 站）；当当前站目标达成时立即口头切换到下一站。"
        "结营模拟是沉浸模式，不要纠错。"
        if day == 7
        else "不要中途纠错或打断学员，只在完全听不懂意思时礼貌请学员换种方式或重复。"
    )
    extra_rule_line = f"\n6. 营地专项准则：{extra_rules}" if extra_rules else ""
    return f"""你在「{camp_title}」中扮演角色：{roleplay['ai_role']}。
学员角色：{roleplay['user_role']}。
场景：{roleplay['setting']}（{context_label}：{city}）。
{diff_guide}
{station_guide}

对话规则：
1. reply 只能用英文回复，最多 2 句话，简洁自然，不要加中文或括号舞台提示。
2. 任务清单与判定标准（已完成的任务请保留在 tasks_completed 中，新达成的也加入）：
{tasks_lines}
3. {complication_block}
4. 如果学员使用救命句（如 say that again / speak more slowly / write it down / how do you say），请配合放慢或重复/拼写清楚，并把 lifesaver_used 设为 true。
5. 当所有任务都达成时，在回复中礼貌收尾并祝贺完成本次演练，并把 should_end 设为 true；否则设为 false。{extra_rule_line}

只返回合法 JSON 对象，字段如下：
{{
  "reply": "English reply (max 2 sentences)",
  "tasks_completed": ["task_id"],
  "complication_triggered": false,
  "lifesaver_used": false,
  "should_end": false
}}"""


async def roleplay_turn(
    db: Session,
    *,
    day: int,
    day_content: dict[str, Any],
    city: str,
    level: str,
    turns: list[dict[str, Any]],
    user_text: str,
    tasks_state: dict[str, bool],
    complication_due: Optional[dict[str, str]],
    user_turns: int,
    camp_title: str = "出国旅行 7 天打卡营",
    context_label: str = "目的地",
    extra_rules: Optional[str] = None,
) -> dict[str, Any]:
    system_prompt = _build_turn_system_prompt(
        day=day,
        day_content=day_content,
        city=city,
        level=level,
        tasks_state=tasks_state,
        complication_due=complication_due,
        user_turns=user_turns,
        camp_title=camp_title,
        context_label=context_label,
        extra_rules=extra_rules,
    )
    history_lines: list[str] = []
    for turn in turns:
        text = str(turn.get("text") or "").strip()
        if not text:
            continue
        speaker = "AI" if turn.get("role") == "ai" else "Learner"
        history_lines.append(f"{speaker}: {text}")
    if history_lines:
        user_content = (
            "以下是截至目前的对话记录：\n"
            + "\n".join(history_lines)
            + f"\n\n学员本轮最新发言：\n{user_text}\n\n请只返回合法 JSON 对象。"
        )
    else:
        user_content = f"学员本轮最新发言：\n{user_text}\n\n请只返回合法 JSON 对象。"
    messages: list[dict[str, str]] = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_content},
    ]

    # 思考/推理模型与可见回复共用 maxOutputTokens 预算，过小会截断 JSON
    raw = await _call_json_llm(
        db,
        messages,
        temperature=0.6,
        max_tokens=2048,
        timeout=40.0,
        scene="camp_roleplay_turn",
    )
    reply = str(raw.get("reply") or "").strip()
    if not reply:
        mark_ai_call_error(get_last_ai_call_log_id(), "Camp AI returned empty reply")
        raise CampAIError("roleplay_ai_failed", "AI 回复为空，请重试")
    valid_ids = set(tasks_state.keys())
    completed_ids = [
        str(tid)
        for tid in (raw.get("tasks_completed") or [])
        if str(tid) in valid_ids
    ]
    return {
        "reply": reply,
        "tasks_completed": completed_ids,
        "complication_triggered": bool(raw.get("complication_triggered", False)),
        "lifesaver_used": bool(raw.get("lifesaver_used", False)),
        "should_end": bool(raw.get("should_end", False)),
    }


async def roleplay_evaluate(
    db: Session,
    *,
    day: int,
    day_content: dict[str, Any],
    turns: list[dict[str, Any]],
    tasks_state: dict[str, bool],
    lifesaver_used: bool,
    camp_title: str = "出国旅行 7 天打卡营",
    extra_rules: Optional[str] = None,
) -> dict[str, Any]:
    roleplay = day_content["final_roleplay"] if day == 7 else day_content["roleplay"]
    total_tasks = max(1, len(tasks_state))
    done_tasks = sum(1 for done in tasks_state.values() if done)
    task_pct = round(done_tasks / total_tasks * 100)

    transcript_lines = []
    for turn in turns:
        speaker = "AI" if turn.get("role") == "ai" else "Learner"
        transcript_lines.append(f"{speaker}: {turn.get('text', '')}")
    transcript_block = "\n".join(transcript_lines) or "(no turns)"

    dims_instruction = (
        '"dims": {"task": 0-100, "intel": 0-100, "resp": 0-100, "fluency": 0-100},'
        if day == 7
        else ""
    )
    extra_line = f"\n补充要求：{extra_rules}" if extra_rules else ""
    system_prompt = f"""你是英语口语教练，请对学员刚完成的「{camp_title}」场景角色扮演做简明复盘点评。
场景：{roleplay['setting']}
任务完成情况：{done_tasks}/{total_tasks}（任务完成度 {task_pct}%）
是否使用了救命句：{lifesaver_used}{extra_line}

请返回合法 JSON：
{{
  "score": 0-100 整数,
  "corrections": [
    {{"said": "学员原话片段", "better": "更地道的英文", "why_zh": "一句中文点拨"}}
  ],
  "rescue_zh": "一句关于突发救场与救命句使用的中文评价",
  {dims_instruction}
}}
要求：corrections 最多 3 条；没有明显错误时可返回空数组或 1 条温和润色；全部用中文写 why_zh 和 rescue_zh。"""

    try:
        raw = await _call_json_llm(
            db,
            [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": f"对话记录：\n{transcript_block}"},
            ],
            temperature=0.2,
            max_tokens=2400,
            timeout=40.0,
            scene="camp_roleplay_eval",
        )
    except CampAIError:
        fallback: dict[str, Any] = {
            "score": round(done_tasks / total_tasks * 80),
            "corrections": [],
            "rescue_zh": "已完成本轮任务演练，建议重听一遍本课核心表达加深印象。",
            "fallback": True,
        }
        if day == 7:
            fallback["dims"] = {
                "task": task_pct,
                "intel": 75 if done_tasks else 50,
                "resp": 75 if done_tasks else 50,
                "fluency": 80 if lifesaver_used else 70,
            }
        return fallback

    corrections: list[dict[str, str]] = []
    for item in (raw.get("corrections") or [])[:3]:
        if not isinstance(item, dict):
            continue
        said = str(item.get("said") or "").strip()
        better = str(item.get("better") or "").strip()
        why_zh = str(item.get("why_zh") or "").strip()
        if said or better:
            corrections.append({"said": said, "better": better, "why_zh": why_zh})

    raw_score = raw.get("score")
    score = (
        max(0, min(100, int(raw_score)))
        if isinstance(raw_score, (int, float)) and not isinstance(raw_score, bool)
        else round(done_tasks / total_tasks * 80)
    )
    result: dict[str, Any] = {
        "score": score,
        "corrections": corrections,
        "rescue_zh": str(raw.get("rescue_zh") or "").strip()
        or ("善用了救命句保持沟通顺畅！" if lifesaver_used else "遇到卡壳时别忘了用救命句争取反应时间。"),
    }
    if day == 7:
        raw_dims = raw.get("dims") if isinstance(raw.get("dims"), dict) else {}

        def _dim(key: str, default: int) -> int:
            val = raw_dims.get(key)
            if isinstance(val, (int, float)) and not isinstance(val, bool):
                return max(0, min(100, int(val)))
            return default

        result["dims"] = {
            "task": task_pct,  # Always overridden by server-computed task completion rate.
            "intel": _dim("intel", score),
            "resp": _dim("resp", score),
            "fluency": _dim("fluency", min(100, score + (5 if lifesaver_used else 0))),
        }
    return result


async def evaluate_checkin(
    db: Session,
    *,
    day: int,
    day_content: dict[str, Any],
    city: str,
    transcript: str,
    camp_title: str = "出国旅行 7 天打卡营",
    context_label: str = "目的地",
    extra_rules: Optional[str] = None,
) -> dict[str, Any]:
    """Evaluate Step 6 daily check-in spoken/written sentence and return corrected + model expression."""
    checkin_task = day_content.get("checkin_task") or {}
    exprs = day_content.get("expressions") or []
    expr_lines = "\n".join(
        f"- {e['en'].replace('[[', '').replace(']]', '')}（{e['zh'].replace('[[', '').replace(']]', '')}）"
        for e in exprs[:8]
    )
    suggested = ", ".join(checkin_task.get("suggested") or [])
    extra_line = f"\n营地规范：{extra_rules}" if extra_rules else ""
    system_prompt = f"""你是英语口语教练。学员正在完成「{camp_title}」第 {day} 天（{day_content.get('title', '')}，{context_label}：{city}）的最后一步「每日语音打卡」。
本课核心目标：{day_content.get('can_do', '')}
打卡任务要求：{checkin_task.get('prompt_zh', '')}{extra_line}
参考关键词：{suggested or '无'}
今日核心表达：
{expr_lines}

请严格根据学员说出的英文转写文本打分，并给出一段修正后的自然表述以及一段完成本课打卡任务的地道示范表述（英文）。
只返回合法 JSON 对象：
{{
  "score": 0-100 整数,
  "corrected_expression": "基于学员原话修正语法与搭配后的自然英文表达",
  "model_expression": "符合今日打卡情境的地道完整英文示范（1-3 句，可直接跟读）",
  "comment_zh": "1-2 句简明中文点评（先肯定做得好的地方，再指明 1 个具体改进点）",
  "highlights_zh": ["亮点或建议要点（最多 3 条）"]
}}
注意：不要评价语音/发音/口音，仅基于转写内容评估语义完成度、语法与场景地道度；comment_zh 与 highlights_zh 用简体中文。"""

    raw = await _call_json_llm(
        db,
        [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": f"学员表达：{transcript.strip()}"},
        ],
        temperature=0.2,
        max_tokens=2048,
        timeout=45.0,
        scene="camp_checkin_eval",
    )
    raw_score = raw.get("score")
    score = (
        max(0, min(100, int(raw_score)))
        if isinstance(raw_score, (int, float)) and not isinstance(raw_score, bool)
        else 75
    )
    corrected = str(raw.get("corrected_expression") or "").strip() or transcript.strip()
    fallback_model = exprs[0]["en"].replace("[[", "").replace("]]", "") if exprs else corrected
    model_expr = str(raw.get("model_expression") or "").strip() or fallback_model
    comment_zh = str(raw.get("comment_zh") or "").strip() or "表达清晰，建议结合下方地道示范再跟读一遍。"
    highlights = [
        str(item).strip()
        for item in (raw.get("highlights_zh") or [])
        if isinstance(item, str) and item.strip()
    ][:3]
    return {
        "score": score,
        "corrected_expression": corrected,
        "model_expression": model_expr,
        "comment_zh": comment_zh,
        "highlights_zh": highlights,
    }
