"""每日内容生成：默认提示词 + OpenAI 兼容调用 + 结构校验。

短语规范（2026-11 调整）：必须是 2-6 个单词的短表达，禁止完整句子，
完整句子放进 examples 里演示用法——此前生成的 phrase 经常是整句，
导致短语和例句内容重复。
"""

import json
import re
from datetime import date
from typing import Callable, Optional

from sqlalchemy.orm import Session

from app.utils.provider import (
    ProviderError, chat_completion, chat_completion_stream, get_setting, resolve_provider,
)
from app.utils.rotation import EPOCH, rotation_for

PROMPT_KEY = "prompt.daily_content"

DAILY_PHRASE_COUNT = 10
DAILY_WORD_COUNT = 10
PHRASE_MIN_WORDS = 2
PHRASE_MAX_WORDS = 6
# 一天内容的 JSON 大约 6-8k 字符，用于把已收字符数换算成进度百分比
EXPECTED_OUTPUT_CHARS = 7000

DEFAULT_DAILY_PROMPT = """你是英语学习内容编辑。为中文母语的进阶学习者生成一天的学习内容。

大主题：{big}
小主题：{sub_zh}（{sub_en}）
日期：{date_str}
{variation}
要求：
1. phrases：恰好 {phrase_count} 条，每条都是「短表达」——地道、常用、能直接嵌入句子的短语或固定搭配。
   - 每条 {min_words}-{max_words} 个英文单词；禁止完整句子（不得同时含主语和谓语动词），不要以句号/问号/感叹号结尾；
     正例：make your point / play devil's advocate / find common ground / talk it through
     反例（禁止）：Here's where I stand. / Let me finish that thought. / Can I add something?
   - phrase 不得与本条例句重复或高度相似：完整句子属于 examples，每条例句需自然地包含该短语；
   - 禁止 "I'm ok" 这类无信息量的过简表达——要短小精悍、有画面感和使用价值，而不是长句。
   - 其中 3-4 条可以是知名影视剧中的标志性短语表达，source 字段写 "《剧名》·角色名"；
     不确定出处的一律用 "场景编写"，严禁编造。其余 source 写 "场景编写"。
   - 每条含：phrase(英文短表达), meaning(中文), explanation(用法/语境深度解析, 中文, 不超过60字),
     examples(1条英中对照), source。
2. words：恰好 {word_count} 个与小主题相关、B2-C1 难度的单词，含：word, phonetic(国际音标),
   part_of_speech, meaning(中文), example(英文例句), example_cn(例句的中文翻译),
   usage_note(中文用法注记), context_meanings(1条: context+meaning。
   context 是中文场景标签；meaning 是与 meaning 字段同风格的自然中文短语，
   不得以「指」「指的是」开头——释义风格不能和别的单词释义有明显差异)。
3. introduction(中文一句) 和 practice_tips(中文一句)。
4. 只输出 JSON 对象：{{"date":"{date_str}","theme_zh":"{sub_zh}","theme_en":"{sub_en}",
   "category":"{cat}","category_zh":"{cat_zh}","introduction":"...","practice_tips":"...",
   "phrases":[...],"words":[...]}}"""


def fill_prompt(template: str, mapping: dict) -> str:
    """逐占位符替换（不用 str.format：自定义提示词里的 JSON 花括号无需转义）。"""
    for key, value in mapping.items():
        template = template.replace(key, str(value))
    return template


def strip_fence(text: str) -> str:
    """剥掉 ```json ... ``` 围栏。"""
    text = text.strip()
    if text.startswith("```"):
        text = text.split("\n", 1)[1] if "\n" in text else text[3:]
        if text.endswith("```"):
            text = text[:-3]
    return text.strip()


def _clean_context_meanings(raw) -> list[dict]:
    """模型输出的 context_meanings 形状不一（dict / 字符串列表 / 嵌套），统一洗成
    [{context, meaning, example?}]；洗不出来的条目直接丢弃，字段可为空。
    meaning 统一剥「指 / 指的是」前缀，避免语境题正确答案风格泄露。"""
    from app.utils.word_enrichment import strip_zhi_prefix

    if isinstance(raw, dict):
        raw = [raw]
    cleaned = []
    if isinstance(raw, list):
        for item in raw:
            if not isinstance(item, dict):
                continue
            ctx = str(item.get("context") or item.get("scene") or "").strip()
            meaning = strip_zhi_prefix(str(item.get("meaning") or item.get("definition") or ""))
            if not ctx or not meaning:
                continue
            entry = {"context": ctx[:40], "meaning": meaning[:80]}
            example = str(item.get("example") or "").strip()
            if example:
                entry["example"] = example[:120]
            cleaned.append(entry)
            if len(cleaned) >= 2:
                break
    return cleaned


def _clean_examples(raw) -> list[dict]:
    """examples 形状归一：模型偶尔返回单个对象/字符串/null 字段，统一洗成 [{en, cn}]。"""
    if isinstance(raw, dict):
        raw = [raw]
    out = []
    if isinstance(raw, list):
        for item in raw:
            if isinstance(item, str):
                item = {"en": item}
            if not isinstance(item, dict):
                continue
            en_val = item.get("en") or item.get("english")
            cn_val = item.get("cn") or item.get("zh") or item.get("chinese")
            if isinstance(en_val, str) and en_val.strip():
                out.append({"en": en_val.strip()[:300],
                            "cn": cn_val.strip()[:300] if isinstance(cn_val, str) else ""})
            if len(out) >= 3:
                break
    return out


def normalize_day(day: dict) -> dict:
    """轻度清洗：剥掉 phrase 误加的句末标点；examples / context_meanings 形状归一。"""
    if not isinstance(day.get("phrases"), list):
        day["phrases"] = []
    if not isinstance(day.get("words"), list):
        day["words"] = []
    for p in day.get("phrases") or []:
        if isinstance(p, dict):
            if p.get("phrase"):
                p["phrase"] = re.sub(r"\s*[.!?。！？…]+\s*$", "", str(p["phrase"]).strip())
            p["examples"] = _clean_examples(p.get("examples"))
    for w in day.get("words") or []:
        if isinstance(w, dict):
            w["context_meanings"] = _clean_context_meanings(w.get("context_meanings"))
    return day


def validate_day(day: dict) -> None:
    """结构 + 短语长度校验，不合规抛 ValueError（消息可直接给模型/管理页看）。"""
    phrases = day.get("phrases") or []
    if len(phrases) != DAILY_PHRASE_COUNT:
        raise ValueError(f"phrases 必须 {DAILY_PHRASE_COUNT} 条，得到 {len(phrases)}")
    words = day.get("words") or []
    if len(words) != DAILY_WORD_COUNT:
        raise ValueError(f"words 必须 {DAILY_WORD_COUNT} 个，得到 {len(words)}")

    for i, p in enumerate(phrases):
        text = str(p.get("phrase") or "").strip()
        if not text:
            raise ValueError(f"phrases[{i}].phrase 为空")
        for f in ("phrase", "meaning", "explanation", "source"):
            if not p.get(f):
                raise ValueError(f"phrases[{i}] 缺少 {f}")
        examples = p.get("examples") or []
        if (
            not examples
            or not isinstance(examples[0], dict)
            or not (examples[0].get("en") or "").strip()
        ):
            raise ValueError(f"phrases[{i}] 缺少英文例句")
        n = len(text.split())
        if not (PHRASE_MIN_WORDS <= n <= PHRASE_MAX_WORDS):
            raise ValueError(
                f"phrases[{i}] 「{text}」是 {n} 个单词，必须是 {PHRASE_MIN_WORDS}-{PHRASE_MAX_WORDS} "
                f"个单词的短表达（完整句子放例句里）"
            )
        if text.endswith((".", "!", "?")):
            raise ValueError(f"phrases[{i}] 「{text}」不得以句末标点结尾")
        if text.lower() == examples[0]["en"].strip().lower():
            raise ValueError(f"phrases[{i}] phrase 与例句重复")

    for i, w in enumerate(words):
        for f in ("word", "phonetic", "meaning", "example"):
            if not w.get(f):
                raise ValueError(f"words[{i}] 缺少 {f}")


def build_prompt(db: Session, target: date, exclude_phrases: Optional[set[str]] = None) -> tuple[str, dict]:
    """组装当天提示词；DB 有自定义模板则优先。exclude_phrases 注入往期禁用表防跨天重复。"""
    idx = (target - EPOCH).days + 1
    if idx < 1:
        raise ProviderError(f"{target} 早于内容库起点 {EPOCH}，无对应主题")
    loop, (big, sub_zh, sub_en, cat, cat_zh) = rotation_for(idx)
    variation = (
        f"这是该小主题的第 {loop + 1} 次循环，请全部换用新的表达和词条，避免与往期重复。"
        if loop else ""
    )
    template = (get_setting(db, PROMPT_KEY) or "").strip() or DEFAULT_DAILY_PROMPT
    prompt = fill_prompt(template, {
        "{big}": big, "{sub_zh}": sub_zh, "{sub_en}": sub_en,
        "{date_str}": target.isoformat(), "{cat}": cat, "{cat_zh}": cat_zh,
        "{variation}": variation,
        "{min_words}": PHRASE_MIN_WORDS, "{max_words}": PHRASE_MAX_WORDS,
        "{phrase_count}": DAILY_PHRASE_COUNT, "{word_count}": DAILY_WORD_COUNT,
    })
    if exclude_phrases:
        # 逐日独立生成时模型看不到往期，必须显式给出禁用表（影视名句尤其爱重复）
        listed = "；".join(sorted(exclude_phrases))
        prompt += f"\n\n以下表达已在往期内容里用过，本批次严禁再用（含原句与明显变体）：\n{listed}"
    meta = {"day_index": idx, "loop": loop, "big": big, "sub_zh": sub_zh,
            "sub_en": sub_en, "category": cat, "category_zh": cat_zh}
    return prompt, meta


# 提示词禁用表只带最近 N 天（封住 token 成本上限）；跨天重复高发于近期主题，
# 更早的漏网之鱼由全量硬校验兜底（查库便宜、零 token 成本）。
PROMPT_EXCLUSION_DAYS = 90


def _all_phrase_set(db: Session, target: date) -> set[str]:
    """除目标日外，库里全部短语（归一化后），作为重复校验基准。"""
    if db is None:
        return set()
    from app.models.daily import DailyContent
    from app.models.phrase import Phrase as PhraseModel

    rows = (
        db.query(PhraseModel.phrase)
        .join(DailyContent, DailyContent.id == PhraseModel.content_id)
        .filter(DailyContent.date != target)
        .all()
    )
    return {normalize_text(r[0]) for r in rows if r[0]}


def _recent_phrase_list(db: Session, target: date, days: int = PROMPT_EXCLUSION_DAYS) -> list[str]:
    """提示词禁用表：最近 N 天的短语原文（按天倒序，防止将来截断时丢最近的）。"""
    if db is None:
        return []
    from datetime import timedelta

    from app.models.daily import DailyContent
    from app.models.phrase import Phrase as PhraseModel

    rows = (
        db.query(PhraseModel.phrase, DailyContent.date)
        .join(DailyContent, DailyContent.id == PhraseModel.content_id)
        .filter(
            DailyContent.date != target,
            DailyContent.date >= target - timedelta(days=days),
        )
        .order_by(DailyContent.date.desc())
        .all()
    )
    return [r[0] for r in rows if r[0]]


def normalize_text(text: str) -> str:
    return re.sub(r"[^\w\s]", "", (text or "").lower()).replace(" ", "").strip()


async def _chat(cfg, messages: list[dict], on_progress: Optional[Callable[[int], None]] = None) -> str:
    """流式优先（能出进度条）；流式不可用时回退非流式。鉴权类错误不回退直接抛。"""
    received = 0

    def on_delta(piece: str) -> None:
        nonlocal received
        received += len(piece)
        if on_progress:
            on_progress(min(95, int(received / EXPECTED_OUTPUT_CHARS * 100)))

    try:
        return await chat_completion_stream(cfg, messages, on_delta=on_delta)
    except ProviderError as exc:
        msg = str(exc)
        if "上游返回 401" in msg or "上游返回 403" in msg or "未配置 API Key" in msg:
            raise  # 鉴权问题回退也没意义
        return await chat_completion(cfg, messages, max_tokens=None, timeout=300.0)


async def generate_day_content(
    db: Session,
    target: date,
    attempts: int = 2,
    on_progress: Optional[Callable[[int], None]] = None,
) -> dict:
    """生成一天的内容（含重试）。提示词带近期禁用表、校验对全量做，防跨天重复。"""
    cfg = resolve_provider(db)
    existing = _all_phrase_set(db, target)
    prompt, meta = build_prompt(db, target, exclude_phrases=set(_recent_phrase_list(db, target)))

    messages: list[dict] = [{"role": "user", "content": prompt}]
    last_error = "未知错误"
    for _ in range(attempts):
        try:
            raw = await _chat(cfg, messages, on_progress=on_progress)
        except ProviderError as exc:
            msg = str(exc)
            if "上游返回 401" in msg or "上游返回 403" in msg or "未配置 API Key" in msg:
                raise  # 配置问题重试也没意义，直接失败给用户看
            last_error = msg
            messages = messages + [
                {"role": "user", "content": f"上一条调用失败（{last_error}）。请重新生成，只输出一个 JSON 对象。"},
            ]
            continue
        try:
            day = json.loads(strip_fence(raw))
        except json.JSONDecodeError as exc:
            last_error = f"输出不是合法 JSON：{exc}"
            messages = messages + [
                {"role": "assistant", "content": raw[:4000]},
                {"role": "user", "content": f"上一条输出不合规（{last_error}）。请严格按规则只输出一个 JSON 对象。"},
            ]
            continue
        day = normalize_day(day)
        try:
            validate_day(day)
            duplicated = sorted({
                p["phrase"] for p in day["phrases"]
                if normalize_text(p["phrase"]) in existing
            })
            if duplicated:
                raise ValueError(f"与往期重复：{'、'.join(duplicated)}")
        except (ValueError, KeyError, TypeError, AttributeError) as exc:
            # 形状异常也走重试（历史教训：KeyError(0) 曾绕过 ValueError 直接炸任务）
            last_error = str(exc)
            messages = messages + [
                {"role": "assistant", "content": raw[:4000]},
                {"role": "user", "content": f"上一条输出不合规（{last_error}）。请严格按规则重新生成，只输出一个 JSON 对象，phrases 每条的 examples 必须是数组。"},
            ]
            continue
        day["date"] = target.isoformat()
        day["theme_zh"], day["theme_en"] = meta["sub_zh"], meta["sub_en"]
        day["category"], day["category_zh"] = meta["category"], meta["category_zh"]
        return day
    raise ProviderError(f"生成不合规（已重试 {attempts} 次）：{last_error}")
