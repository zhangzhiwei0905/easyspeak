"""Server-owned evaluator prompt, strict validation and deterministic summary."""
from collections import Counter
from contextlib import nullcontext
import json
import logging
import re
from types import SimpleNamespace
from typing import Any, Optional

from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.schemas.speaking import EvaluationPayload, SummaryPayload
from app.utils.ai_call_log import (
    ai_call_scene,
    clear_last_ai_call_log_id,
    current_ai_call_scene,
    get_last_ai_call_log_id,
    mark_ai_call_error,
)
from app.utils.provider import ProviderError, chat_completion, resolve_provider

logger = logging.getLogger("easyspeak.speaking_evaluator")


EVALUATOR_SYSTEM_PROMPT = """你是一位面向中文母语者的资深英语口语教练。你的任务是根据中文原句、分类上下文、
本句子场景、口语语域、沟通意图、参考表达和用户的实际英文语音转写，对这句翻译进行准确、
具体、可执行的评价。

重要边界：
1. 你只看到语音转写后的英文文本，没有听到原始录音。
2. 严禁在任何字段出现「发音、口音、重音、语调、语速、停顿、音素、pronunciation、accent、intonation、speech rate、pausing、phoneme」等字眼（即使夸奖也不可出现），表达流畅请改写为「句子通顺/表达清晰/措辞地道」。
3. “表达流畅度”只表示文本中的句子组织、衔接和完整度。
4. 参考英文只是语义和自然度指导，不是唯一答案。必须接受语义正确、语域合适、表达自然的
   其他说法，不得因为与参考译文不同就判错。
5. 先判断用户整句是否已经准确、自然；确实存在影响理解、语法、搭配或自然度的问题时再纠正。
   用户表达已经可以时，corrected_translation 应保留原表达，并明确说明无需强行修改。
6. 优先使用日常口语中母语者会直接说出的表达，允许 I'd、gonna、What do you mean? 等常见形式；
   不要为了展示参考答案而硬塞生僻俚语、地域性表达或书面腔。
7. 最多列出 3 个主要问题；不要罗列所有小瑕疵，也不要把可选的润色写成错误。
8. 当用户的情态动词、时态、介词、搭配或语域使用不恰当时，必须解释正确项与用户
   选项的实际区别，并给出对比例句。
9. 不能编造错误。纠正必须指向用户实际转写中的片段。
10. 只返回合法 JSON，不要返回 Markdown、代码围栏或额外说明。

评分标准：
- semantic_accuracy：30 分，是否完整传达中文意图和关键信息。
- grammar：25 分，语法、时态、情态动词、介词、搭配和句法。
- expression_flow：20 分，句子组织是否顺畅完整，只基于文本。
- naturalness：15 分，是否为英语中常见、自然、地道的说法。
- context_fit：10 分，礼貌程度、角色关系和场景是否得体。

评价结果：
- 90-100：自然地道，只需轻微润色。
- 75-89：意思清楚，有小错误或可优化表达。
- 60-74：基本可理解，但存在影响自然度或准确性的问题。
- 0-59：关键含义或句子结构有明显问题，应重练。

返回结构（严格遵守各维度满分上限：semantic_accuracy 0-30、grammar 0-25、expression_flow 0-20、naturalness 0-15、context_fit 0-10；issue_type 仅允许 grammar / modal_verb / tense / collocation / word_choice / register / structure / other，使用 modal_verb / tense / collocation / register 时 contrast 5 个子字段必须全部非空）：
{
  "dimension_scores": {
    "semantic_accuracy": 0,
    "grammar": 0,
    "expression_flow": 0,
    "naturalness": 0,
    "context_fit": 0
  },
  "corrected_translation": "最小修改后的正确英文",
  "most_natural_version": "当前场景下最自然的一版英文",
  "alternative_versions": ["最多两个同样自然的表达"],
  "diagnoses": [
    {
      "original": "用户原文中的问题片段",
      "issue_type": "grammar | modal_verb | tense | collocation | word_choice | register | structure | other",
      "problem_zh": "用中文解释问题",
      "contrast": {
        "correct_option": "正确用法",
        "user_option": "用户用法",
        "difference_zh": "两者的区别和适用语境",
        "correct_example": "正确表达例句",
        "user_example": "用户用法在什么情况下反而正确"
      }
    }
  ],
  "overall_comment_zh": "两到三句话的总体评价，先肯定做到的部分，再说明核心问题。",
  "retry_focus": "下一次重录时只需要关注的一到两个重点。"
}"""


class SpeakingEvaluatorError(RuntimeError):
    def __init__(self, code: str, detail: str = ""):
        super().__init__(code)
        self.code = code
        self.detail = detail


def build_user_prompt(scene: dict, prompt: dict, transcript: str) -> str:
    references = prompt.get("reference_answers") or []
    reference_text = "\n".join(f"- {value}" for value in references)
    tags = "、".join(prompt.get("subscene_tags") or []) or "综合表达"
    register = prompt.get("register") or scene.get("register", "")
    category_title = scene.get("category_title") or scene.get("title", "")
    category_description = (
        scene.get("category_description") or scene.get("description", "")
    )
    return f"""分类：{category_title}
分类说明：{category_description}
本句子场景：{tags}
本句口语语域：{register}
用户角色：表达者
交流对象：日常交流对象
分类沟通目标：{scene.get('communicative_goal', '')}

第 {prompt.get('sequence')} 句中文原文：
{prompt.get('chinese_text', '')}

本句沟通意图：
{prompt.get('communicative_intent', '')}

参考表达（只作指导，不是唯一答案）：
{reference_text}

用户英文转写：
{transcript}"""


_DIMENSION_MAX = {
    "semantic_accuracy": 30,
    "grammar": 25,
    "expression_flow": 20,
    "naturalness": 15,
    "context_fit": 10,
}
_VALID_ISSUE_TYPES = {
    "grammar", "modal_verb", "tense", "collocation",
    "word_choice", "register", "structure", "other",
}
_ISSUE_TYPE_ALIASES = {
    "vocabulary": "word_choice",
    "word": "word_choice",
    "lexical": "word_choice",
    "diction": "word_choice",
    "phrasing": "word_choice",
    "syntax": "structure",
    "sentence": "structure",
    "sentence_structure": "structure",
    "word_order": "structure",
    "completeness": "structure",
}
_CONTRAST_ISSUE_ALIASES = {
    "tone": "register",
    "politeness": "register",
    "formality": "register",
    "preposition": "collocation",
    "idiom": "collocation",
    "phrase": "collocation",
}
_CONTRAST_FIELDS = (
    "correct_option", "user_option", "difference_zh",
    "correct_example", "user_example",
)


def _normalize_evaluation_raw(raw: dict) -> dict:
    """无损归一化：剔除额外总结字段、截断超长列表、数值取整限幅与常见枚举对齐，严格保留音频禁止与对比校验。"""
    data = dict(raw)
    for extra_key in ("score", "verdict", "total", "total_score", "overall_score"):
        data.pop(extra_key, None)

    dims = data.get("dimension_scores")
    if isinstance(dims, dict):
        norm_dims = dict(dims)
        for k, v in dims.items():
            val = v
            if isinstance(v, float) and not isinstance(v, bool):
                val = round(v)
            elif isinstance(v, str) and re.fullmatch(r"\s*-?\d+(?:\.\d+)?\s*", v):
                val = round(float(v))
            if k in _DIMENSION_MAX and isinstance(val, int) and not isinstance(val, bool):
                val = max(0, min(_DIMENSION_MAX[k], val))
            norm_dims[k] = val
        data["dimension_scores"] = norm_dims

    alts = data.get("alternative_versions")
    if isinstance(alts, list):
        cleaned_alts = []
        for x in alts:
            if isinstance(x, str):
                s = x.strip()
                if s:
                    cleaned_alts.append(s)
            else:
                cleaned_alts.append(x)
        data["alternative_versions"] = cleaned_alts[:2]

    diags = data.get("diagnoses")
    if isinstance(diags, list):
        norm_diags = []
        for item in diags:
            if not isinstance(item, dict):
                norm_diags.append(item)
                continue
            copy_item = dict(item)
            if isinstance(copy_item.get("original"), str):
                copy_item["original"] = copy_item["original"].strip()
                if not copy_item["original"]:
                    continue
            if isinstance(copy_item.get("problem_zh"), str):
                copy_item["problem_zh"] = copy_item["problem_zh"].strip()

            contrast = copy_item.get("contrast")
            if isinstance(contrast, dict):
                cleaned_contrast = {}
                for ck, cv in contrast.items():
                    cleaned_contrast[ck] = cv.strip() if isinstance(cv, str) else cv
                if not cleaned_contrast or all(
                    not str(cleaned_contrast.get(f) or "").strip() for f in _CONTRAST_FIELDS
                ):
                    copy_item["contrast"] = None
                else:
                    copy_item["contrast"] = cleaned_contrast

            raw_issue = copy_item.get("issue_type")
            if isinstance(raw_issue, str):
                key = re.sub(r"[\s-]+", "_", raw_issue.strip().lower())
                if key not in _VALID_ISSUE_TYPES:
                    if key in _ISSUE_TYPE_ALIASES:
                        copy_item["issue_type"] = _ISSUE_TYPE_ALIASES[key]
                    elif key in _CONTRAST_ISSUE_ALIASES and isinstance(copy_item.get("contrast"), dict):
                        copy_item["issue_type"] = _CONTRAST_ISSUE_ALIASES[key]
                    else:
                        copy_item["issue_type"] = "other"

            norm_diags.append(copy_item)
            if len(norm_diags) >= 3:
                break
        data["diagnoses"] = norm_diags

    return data


def _parse_payload(content: str) -> EvaluationPayload:
    if not isinstance(content, str):
        raise SpeakingEvaluatorError("evaluator_invalid_json")
    text = content.strip()
    if text.startswith("```"):
        text = text.split("\n", 1)[1] if "\n" in text else text[3:]
        if text.endswith("```"):
            text = text[:-3]
        text = text.strip()
    raw: Any = None
    try:
        raw = json.loads(text)
    except (TypeError, ValueError):
        decoder = json.JSONDecoder()
        idx = 0
        while idx < len(text):
            start = text.find("{", idx)
            if start == -1:
                break
            try:
                candidate, _ = decoder.raw_decode(text, start)
                if isinstance(candidate, dict):
                    raw = candidate
                    break
            except ValueError:
                pass
            idx = start + 1
        if raw is None:
            raise SpeakingEvaluatorError("evaluator_invalid_json")
    if not isinstance(raw, dict):
        raise SpeakingEvaluatorError("evaluator_invalid_json")
    try:
        return EvaluationPayload.model_validate(_normalize_evaluation_raw(raw))
    except ValidationError as exc:
        detail = "; ".join(
            f"{'.'.join(str(p) for p in err.get('loc', ()))}: {err.get('msg', '')}"
            for err in exc.errors()[:3]
        )
        raise SpeakingEvaluatorError("evaluator_invalid_output", detail=detail) from exc


def verdict_for(score: int) -> str:
    if score >= 90:
        return "excellent"
    if score >= 75:
        return "good"
    if score >= 60:
        return "needs_improvement"
    return "retry"


def feedback_from_payload(payload: EvaluationPayload) -> dict:
    dimensions = payload.dimension_scores.model_dump()
    score = sum(dimensions.values())
    return {
        "score": score,
        "verdict": verdict_for(score),
        "dimension_scores": dimensions,
        **payload.model_dump(exclude={"dimension_scores"}),
    }


async def evaluate_transcript(
    db: Session,
    scene: dict,
    prompt: dict,
    transcript: str,
) -> tuple[dict, dict]:
    cfg = resolve_provider(db, scene_key="speaking_eval")
    if not cfg.api_key:
        raise SpeakingEvaluatorError("evaluator_unavailable")
    db.rollback()
    user_prompt = build_user_prompt(scene, prompt, transcript)
    messages = [
        {"role": "system", "content": EVALUATOR_SYSTEM_PROMPT},
        {"role": "user", "content": user_prompt},
    ]
    try:
        with nullcontext() if current_ai_call_scene() else ai_call_scene("speaking_eval"):
            raw = await chat_completion(cfg, messages, temperature=0.2, max_tokens=2400, timeout=50.0, json_mode=True)
            first_log_id = get_last_ai_call_log_id()
            try:
                payload = _parse_payload(raw)
            except SpeakingEvaluatorError as first_parse_exc:
                detail_suffix = f": {first_parse_exc.detail[:240]}" if first_parse_exc.detail else ""
                mark_ai_call_error(
                    first_log_id,
                    f"Speaking payload parse/validation failed ({first_parse_exc.code}{detail_suffix})",
                    secrets=[cfg.api_key],
                )
                clear_last_ai_call_log_id()
                err_hint = f"校验失败原因：{first_parse_exc.detail[:400]}\n" if first_parse_exc.detail else ""
                repair_messages = messages + [
                    {"role": "assistant", "content": raw},
                    {"role": "user", "content": (
                        f"{err_hint}上一个输出未通过 JSON 结构或字段校验。请严格按同一结构重新返回合法 JSON，"
                        "不要添加 Markdown 或解释。"
                    )},
                ]
                repaired = await chat_completion(
                    cfg, repair_messages, temperature=0.0, max_tokens=2400, timeout=50.0, json_mode=True,
                )
                repaired_log_id = get_last_ai_call_log_id()
                try:
                    payload = _parse_payload(repaired)
                except SpeakingEvaluatorError as second_parse_exc:
                    second_suffix = f": {second_parse_exc.detail[:240]}" if second_parse_exc.detail else ""
                    mark_ai_call_error(
                        repaired_log_id,
                        f"Speaking repair parse/validation failed ({second_parse_exc.code}{second_suffix})",
                        secrets=[cfg.api_key],
                    )
                    raise
    except ProviderError as exc:
        logger.warning(
            "Speaking evaluator provider error model=%s protocol=%s err=%s detail=%s",
            getattr(cfg, "model", "unknown"),
            getattr(cfg, "protocol", "unknown"),
            type(exc).__name__,
            str(exc)[:160],
        )
        raise SpeakingEvaluatorError("evaluator_failed") from exc
    except Exception as exc:
        if isinstance(exc, SpeakingEvaluatorError):
            logger.warning(
                "Speaking evaluator invalid output model=%s protocol=%s code=%s",
                getattr(cfg, "model", "unknown"),
                getattr(cfg, "protocol", "unknown"),
                exc.code,
            )
            if exc.code == "evaluator_invalid_json":
                raise SpeakingEvaluatorError("evaluator_invalid_output") from exc
            raise
        logger.warning(
            "Speaking evaluator unexpected error model=%s protocol=%s err=%s",
            getattr(cfg, "model", "unknown"),
            getattr(cfg, "protocol", "unknown"),
            type(exc).__name__,
        )
        raise SpeakingEvaluatorError("evaluator_failed") from exc
    return feedback_from_payload(payload), {
        "model": cfg.model,
        "is_deepseek": "deepseek" in cfg.model.lower(),
    }


_ISSUE_LABELS = {
    "grammar": "句子结构",
    "modal_verb": "情态动词",
    "tense": "时态",
    "collocation": "固定搭配",
    "word_choice": "用词",
    "register": "语域",
    "structure": "组织衔接",
    "other": "表达细节",
}


def deterministic_summary(scene: dict, attempts_by_sequence: dict[int, Any]) -> dict:
    attempts = [attempts_by_sequence[sequence] for sequence in range(1, 11)]
    score = round(sum(attempt.score for attempt in attempts) / 10)
    dimension_names = (
        "semantic_accuracy", "grammar", "expression_flow",
        "naturalness", "context_fit",
    )
    dimension_averages = {
        name: round(sum(attempt.feedback_json["dimension_scores"][name] for attempt in attempts) / 10, 1)
        for name in dimension_names
    }
    issue_counts = Counter(
        diagnosis["issue_type"]
        for attempt in attempts
        for diagnosis in (attempt.feedback_json.get("diagnoses") or [])
    )
    highest_dimension = max(dimension_averages, key=dimension_averages.get)
    strength_labels = {
        "semantic_accuracy": "能够完整传达句子的核心意思",
        "grammar": "句子结构稳定，语法错误较少",
        "expression_flow": "句子组织清楚，前后衔接自然",
        "naturalness": "用词和表达方式较为自然",
        "context_fit": "礼貌程度和场景语域把握得当",
    }
    lowest = sorted(attempts, key=lambda attempt: (attempt.score, -attempt.id))[:3]
    prompt_snapshot = {
        item["sequence"]: item for item in (scene.get("prompts") or [])
    }
    recap_prompts = [
        {
            "sequence": attempt.sequence,
            "chinese_text": prompt_snapshot.get(attempt.sequence, {}).get("chinese_text", ""),
            "score": attempt.score,
        }
        for attempt in lowest
    ]
    return {
        "score": score,
        "dimension_scores": dimension_averages,
        "strengths": [strength_labels[highest_dimension]],
        "recurring_problems": [
            f"{_ISSUE_LABELS.get(issue_type, '表达细节')}出现了 {count} 次"
            for issue_type, count in issue_counts.most_common(3)
        ],
        "recap_prompts": recap_prompts,
        "narrative_status": "fallback",
    }


def apply_summary_payload(
    base: dict,
    payload: SummaryPayload,
    scene: Optional[dict] = None,
    attempts_by_sequence: Optional[dict[int, Any]] = None,
) -> dict:
    prompt_snapshot = {
        item["sequence"]: item for item in ((scene or {}).get("prompts") or [])
    }
    recap_prompts = []
    for sequence in payload.recap_sequences:
        prompt = prompt_snapshot.get(sequence, {})
        attempt = (attempts_by_sequence or {}).get(sequence)
        base_item = next(
            (item for item in base["recap_prompts"] if item["sequence"] == sequence),
            {},
        )
        recap_prompts.append({
            "sequence": sequence,
            "chinese_text": prompt.get("chinese_text", base_item.get("chinese_text", "")),
            "score": attempt.score if attempt is not None else base_item.get("score", 0),
        })
    return {
        **base,
        "strengths": payload.strengths,
        "recurring_problems": payload.recurring_problems,
        "recap_prompts": recap_prompts,
        "narrative_status": "ready",
    }


def build_summary_prompt(scene: dict, deterministic: dict, attempts_by_sequence: dict[int, Any]) -> str:
    lines = []
    for sequence in range(1, 11):
        attempt = attempts_by_sequence[sequence]
        issue_types = [
            diagnosis["issue_type"]
            for diagnosis in (attempt.feedback_json.get("diagnoses") or [])
        ]
        lines.append(
            f"第 {sequence} 句：得分 {attempt.score}；问题类型 {', '.join(issue_types) or '无'}"
        )
    category_title = scene.get("category_title") or scene.get("title", "")
    return f"""口语分类：{category_title}
本轮确定性均分：{deterministic['score']}
维度均分：{json.dumps(deterministic['dimension_scores'], ensure_ascii=False)}

逐句结果：
{chr(10).join(lines)}

请只返回合法 JSON：
{{
  "strengths": ["1-4 条具体优势"],
  "recurring_problems": ["最多 4 条重复问题"],
  "recap_sequences": [2 到 3 个最值得重练的题号]
}}"""


async def generate_summary(
    db: Session,
    scene: dict,
    deterministic: dict,
    attempts_by_sequence: dict[int, Any],
) -> tuple[dict, str]:
    cfg = resolve_provider(db, scene_key="speaking_summary")
    if not cfg.api_key:
        raise SpeakingEvaluatorError("evaluator_unavailable")
    prompt = build_summary_prompt(scene, deterministic, attempts_by_sequence)
    attempt_stubs = {
        seq: SimpleNamespace(score=att.score)
        for seq, att in attempts_by_sequence.items()
    }
    db.rollback()
    try:
        with ai_call_scene("speaking_summary"):
            raw = await chat_completion(
                cfg,
                [
                    {"role": "system", "content": "你是一位严谨的英语学习复盘教练，只返回合法 JSON。"},
                    {"role": "user", "content": prompt},
                ],
                temperature=0.2,
                max_tokens=1200,
                timeout=40.0,
                json_mode=True,
            )
            try:
                payload = SummaryPayload.model_validate(json.loads(raw))
            except (ValueError, ValidationError) as parse_exc:
                mark_ai_call_error(
                    get_last_ai_call_log_id(),
                    f"Speaking summary parse failed: {type(parse_exc).__name__}",
                    secrets=[cfg.api_key],
                )
                raise
    except (ValueError, ValidationError, ProviderError) as exc:
        raise SpeakingEvaluatorError("summary_failed") from exc
    return (
        apply_summary_payload(
            deterministic,
            payload,
            scene=scene,
            attempts_by_sequence=attempt_stubs,
        ),
        cfg.model,
    )
