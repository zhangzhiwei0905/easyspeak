"""每日内容生成：默认提示词 + 三档难度指引 + 同日共享主题 + OpenAI 兼容调用 + 结构校验。

短语规范（2026-11 调整）：必须是 2-6 个单词的短表达，禁止完整句子，
完整句子放进 examples 里演示用法——此前生成的 phrase 经常是整句，
导致短语和例句内容重复。
"""

import inspect
import json
import re
from datetime import date
from typing import Any, Callable, Optional

from sqlalchemy.orm import Session

from app.categories import CATEGORY_LABELS
from app.utils.difficulty import cefr_for_difficulty, label_for_difficulty, normalize_difficulty
from app.utils.ai_call_log import ai_call_scene
from app.utils.provider import (
    ProviderError, chat_completion, chat_completion_stream, get_setting, resolve_provider,
)
from app.utils.rotation import EPOCH, rotation_for

PROMPT_KEY = "prompt.daily_content"
DIFFICULTY_PROMPT_KEYS = {
    "beginner": "prompt.difficulty.beginner",
    "intermediate": "prompt.difficulty.intermediate",
    "advanced": "prompt.difficulty.advanced",
}

DIFFICULTY_PROMPT_DEFAULTS = {
    "beginner": (
        "目标学习者为英语初级（CEFR A1–A2，基础入门）。\n"
        "- phrases：挑选最贴近日常生存与高频口语的基础 2–5 词短表达，避免冷僻习语或复杂从句；例句简短清晰、易跟读（8–14 词为宜）。\n"
        "- words：挑选 A1–A2 级别核心高频词，释义直白准确，例句尽量使用常见基础词汇。\n"
        "- introduction 与 practice_tips 用温和鼓励的口吻，强调基础开口与常见场景替换。"
    ),
    "intermediate": (
        "目标学习者为英语中级（CEFR B1–B2，日常与职场流利表达）。\n"
        "- phrases：挑选地道自然的日常/职场高频固定搭配与口语表达，有画面感和实用语境，避免过于幼稚或过于生僻的表达。\n"
        "- words：挑选 B1–B2 级别实用进阶词汇，能明显提升表达精准度，附带清晰语境搭配。\n"
        "- introduction 与 practice_tips 聚焦语境辨析与地道替换。"
    ),
    "advanced": (
        "目标学习者为英语高级（CEFR C1–C2，高阶地道表达）。\n"
        "- phrases：挑选母语者常用的高阶习语、委婉修辞、职场博弈或情绪细腻的短表达（避免基础入门词汇拼凑），例句体现真实语域与语气层次。\n"
        "- words：挑选 C1–C2 级别高阶精准词汇（含微妙语气、书面/口语正式度差异），usage_note 点明高级辨析。\n"
        "- introduction 与 practice_tips 聚焦语气拿捏、修辞分寸与母语级表达细节。"
    ),
}

DAILY_PHRASE_COUNT = 10
DAILY_WORD_COUNT = 10
PHRASE_MIN_WORDS = 2
PHRASE_MAX_WORDS = 6
# 一天内容的 JSON 大约 6-8k 字符，用于把已收字符数换算成进度百分比
EXPECTED_OUTPUT_CHARS = 7000

DEFAULT_DAILY_PROMPT = """你是英语学习内容编辑。为中文母语的英语学习者生成一天的「{difficulty_label}（CEFR {cefr_level}）」难度学习内容。

大主题：{big}
小主题：{sub_zh}（{sub_en}）
日期：{date_str}
难度档位：{difficulty_label}（CEFR {cefr_level}）
{difficulty_guide}
{variation}
要求：
1. phrases：恰好 {phrase_count} 条，每条都是「短表达」——地道、常用、能直接嵌入句子的短语或固定搭配。
   - 每条 {min_words}-{max_words} 个英文单词；禁止完整句子（不得同时含主语和谓语动词），不要以句号/问号/感叹号结尾；
     正例：make your point / play devil's advocate / find common ground / talk it through
     反例（禁止）：Here's where I stand. / Let me finish that thought. / Can I add something?
   - phrase 不得与本条例句重复或高度相似：完整句子属于 examples，每条例句需自然地包含该短语；
   - 禁止 "I'm ok" 这类无信息量的过简表达——要短小精悍、有画面感和使用价值，而不是长句。
   - 其中 2-3 条可以是知名影视剧中的标志性短语表达，但必须紧密贴合本日小主题与真实使用场景，
     严禁为凑影视出处强行塞入与主题无关的通用名言或鸡汤句；source 字段写 "《剧名》·角色名"，
     不确定出处的一律用 "场景编写"，严禁编造。其余 source 写 "场景编写"。
   - 每条含：phrase(英文短表达), meaning(中文), explanation(用法/语境深度解析, 中文, 不超过60字),
     examples(1条英中对照), source。
2. words：恰好 {word_count} 个与小主题相关、符合 {cefr_level} 难度的单词，含：word, phonetic(标准国际音标，须与当前词性重音对应，英式或美式均可),
   part_of_speech, meaning(中文), example(英文例句), example_cn(例句的中文翻译),
   usage_note(中文用法注记), context_meanings(1条: context+meaning。
   context 是中文场景标签；meaning 是与 meaning 字段同风格的自然中文短语，
   不得以「指」「指的是」开头——释义风格不能和别的单词释义有明显差异)。
3. introduction(中文一句) 和 practice_tips(中文一句)。
4. 只输出 JSON 对象：{{"date":"{date_str}","difficulty":"{difficulty}","cefr_level":"{cefr_level}","theme_zh":"{sub_zh}","theme_en":"{sub_en}",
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
    """轻度清洗：剥掉 phrase 误加的句末标点；theme 去首尾空白；examples / context_meanings 形状归一。"""
    for key in ("theme_zh", "theme_en"):
        if isinstance(day.get(key), str):
            day[key] = day[key].strip()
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
                "个单词的短表达（完整句子放例句里）"
            )
        if text.endswith((".", "!", "?")):
            raise ValueError(f"phrases[{i}] 「{text}」不得以句末标点结尾")
        if text.lower() == examples[0]["en"].strip().lower():
            raise ValueError(f"phrases[{i}] phrase 与例句重复")

    for i, w in enumerate(words):
        for f in ("word", "phonetic", "meaning", "example"):
            if not w.get(f):
                raise ValueError(f"words[{i}] 缺少 {f}")


DYNAMIC_THEME_PLACEHOLDERS = ("自拟", "全新细分", "custom new sub-topic", "new sub-topic")


def _existing_same_day_theme(
    db: Optional[Session], target: date,
) -> Optional[tuple[str, str, str, str]]:
    """若目标日已有任意难度（已发布课或未驳回草稿）定好主题，同日其余难度直接复用该主题。"""
    if db is None:
        return None
    from app.models.content_revision import ContentRevision
    from app.models.daily import DailyContent

    # 优先用已发布的同日课程，其次用中级或最新草稿
    row = (
        db.query(DailyContent)
        .filter(DailyContent.date == target)
        .order_by(DailyContent.id.asc())
        .first()
    )
    if row and row.theme_zh and row.theme_en:
        return row.theme_zh, row.theme_en, row.category, row.category_zh

    revisions = (
        db.query(ContentRevision)
        .filter(
            ContentRevision.target_date == target,
            ContentRevision.status.in_(("pending", "approved", "released")),
        )
        .order_by(ContentRevision.created_at.asc(), ContentRevision.id.asc())
        .all()
    )
    for rev in revisions:
        if not rev.payload_json:
            continue
        try:
            payload = json.loads(rev.payload_json)
        except ValueError:
            continue
        zh = (payload.get("theme_zh") or "").strip()
        en = (payload.get("theme_en") or "").strip()
        cat = (payload.get("category") or "").strip()
        cat_zh = (payload.get("category_zh") or "").strip()
        if zh and en and cat and cat_zh:
            return zh, en, cat, cat_zh
    return None


def _existing_themes(db: Optional[Session], target: date) -> tuple[dict[str, list[tuple[str, str]]], set[str], set[str]]:
    """收集除目标日外所有已发布与待发布/已审批草稿的小主题，用于提示词去重与硬校验。"""
    if db is None:
        return {}, set(), set()
    from app.models.content_revision import ContentRevision
    from app.models.daily import DailyContent

    by_category: dict[str, list[tuple[str, str]]] = {}
    seen_pairs: dict[str, set[tuple[str, str]]] = {}
    all_zh: set[str] = set()
    all_en: set[str] = set()

    def record(cat: Optional[str], zh: Optional[str], en: Optional[str]) -> None:
        zh_clean = (zh or "").strip()
        en_clean = (en or "").strip()
        if zh_clean:
            all_zh.add(normalize_text(zh_clean))
        if en_clean:
            all_en.add(normalize_text(en_clean))
        if cat and zh_clean:
            key = (normalize_text(zh_clean), normalize_text(en_clean))
            bucket = seen_pairs.setdefault(cat, set())
            if key not in bucket:
                bucket.add(key)
                by_category.setdefault(cat, []).append((zh_clean, en_clean))

    for cat, zh, en in (
        db.query(DailyContent.category, DailyContent.theme_zh, DailyContent.theme_en)
        .filter(DailyContent.date != target)
        .order_by(DailyContent.date.asc())
        .all()
    ):
        record(cat, zh, en)

    for (raw_payload,) in (
        db.query(ContentRevision.payload_json)
        .filter(
            ContentRevision.target_date != target,
            ContentRevision.status.in_(("pending", "approved", "released")),
        )
        .order_by(ContentRevision.target_date.asc())
        .all()
    ):
        if not raw_payload:
            continue
        try:
            payload = json.loads(raw_payload)
        except ValueError:
            continue
        record(payload.get("category"), payload.get("theme_zh"), payload.get("theme_en"))

    return by_category, all_zh, all_en


def _validate_dynamic_theme(
    day: dict,
    meta: dict,
    existing_zh: set[str],
    existing_en: set[str],
) -> tuple[str, str]:
    theme_zh = str(day.get("theme_zh") or "").strip()
    theme_en = str(day.get("theme_en") or "").strip()
    if not (2 <= len(theme_zh) <= 30):
        raise ValueError(f"theme_zh「{theme_zh}」长度须在 2-30 字之间")
    if not (2 <= len(theme_en) <= 80):
        raise ValueError(f"theme_en「{theme_en}」长度须在 2-80 字符之间")
    lowered = f"{theme_zh} {theme_en}".lower()
    if any(token in lowered for token in DYNAMIC_THEME_PLACEHOLDERS):
        raise ValueError(f"小主题不能使用占位提示词：「{theme_zh}」")
    broad = {normalize_text(meta["big"]), normalize_text(meta["category_zh"])}
    if normalize_text(theme_zh) in broad:
        raise ValueError(f"小主题「{theme_zh}」不能直接照搬大主题名称，请拟定具体细分场景")
    if normalize_text(theme_zh) in existing_zh or normalize_text(theme_en) in existing_en:
        raise ValueError(
            f"小主题与往期重复：「{theme_zh}」（{theme_en}），请换一个全新的细分场景"
        )
    return theme_zh, theme_en


def _current_day_themes(db: Optional[Session], target: date) -> list[tuple[str, str, str]]:
    """收集目标日当前所有课（已入库或有效修订）使用的 (category, theme_zh, theme_en)，用于换主题去重。"""
    if db is None:
        return []
    from app.models.content_revision import ContentRevision
    from app.models.daily import DailyContent

    seen: set[tuple[str, str, str]] = set()
    items: list[tuple[str, str, str]] = []

    def add(cat: Optional[str], zh: Optional[str], en: Optional[str]) -> None:
        cat_clean = (cat or "").strip()
        zh_clean = (zh or "").strip()
        en_clean = (en or "").strip()
        if not zh_clean and not en_clean:
            return
        key = (cat_clean, normalize_text(zh_clean), normalize_text(en_clean))
        if key not in seen:
            seen.add(key)
            items.append((cat_clean, zh_clean, en_clean))

    for cat, zh, en in (
        db.query(DailyContent.category, DailyContent.theme_zh, DailyContent.theme_en)
        .filter(DailyContent.date == target)
        .all()
    ):
        add(cat, zh, en)

    for (raw_payload,) in (
        db.query(ContentRevision.payload_json)
        .filter(
            ContentRevision.target_date == target,
            ContentRevision.status.in_(("pending", "approved", "released")),
        )
        .all()
    ):
        if not raw_payload:
            continue
        try:
            payload = json.loads(raw_payload)
        except ValueError:
            continue
        add(payload.get("category"), payload.get("theme_zh"), payload.get("theme_en"))

    return items


def _merge_excluded_themes(
    existing_themes: tuple[dict[str, list[tuple[str, str]]], set[str], set[str]],
    extra_excluded_themes: Optional[list[tuple[str, str, str]]] = None,
) -> tuple[dict[str, list[tuple[str, str]]], set[str], set[str]]:
    """复制并合并额外禁用的主题列表，不修改调用方原容器。"""
    raw_by_cat, raw_zh, raw_en = existing_themes
    by_category = {k: list(v) for k, v in raw_by_cat.items()}
    all_zh = set(raw_zh)
    all_en = set(raw_en)
    for cat, zh, en in extra_excluded_themes or ():
        zh_clean = (zh or "").strip()
        en_clean = (en or "").strip()
        if zh_clean:
            all_zh.add(normalize_text(zh_clean))
        if en_clean:
            all_en.add(normalize_text(en_clean))
        if cat and zh_clean:
            bucket = by_category.setdefault(cat, [])
            if (zh_clean, en_clean) not in bucket:
                bucket.append((zh_clean, en_clean))
    return by_category, all_zh, all_en


def build_prompt(
    db: Optional[Session],
    target: date,
    exclude_phrases: Optional[set[str]] = None,
    existing_themes: Optional[tuple[dict[str, list[tuple[str, str]]], set[str], set[str]]] = None,
    difficulty: str = "intermediate",
    *,
    force_new_theme: bool = False,
    override_category: Optional[str] = None,
    override_theme: Optional[dict[str, str]] = None,
    extra_excluded_themes: Optional[list[tuple[str, str, str]]] = None,
) -> tuple[str, dict]:
    """组装当天提示词；支持固定复用同日主题、自定义覆盖主题或强制 AI 更换全新主题。"""
    diff = normalize_difficulty(difficulty) or "intermediate"
    diff_label = label_for_difficulty(diff)
    cefr_level = cefr_for_difficulty(diff)
    guide_key = DIFFICULTY_PROMPT_KEYS[diff]
    custom_guide = (get_setting(db, guide_key) or "").strip() if db is not None else ""
    difficulty_guide = custom_guide or DIFFICULTY_PROMPT_DEFAULTS[diff]

    idx = (target - EPOCH).days + 1
    if idx < 1:
        raise ProviderError(f"{target} 早于内容库起点 {EPOCH}，无对应主题")
    loop, (big, sub_zh, sub_en, cat, cat_zh) = rotation_for(idx)
    base_existing = existing_themes if existing_themes is not None else _existing_themes(db, target)
    by_category, all_zh, _ = _merge_excluded_themes(base_existing, extra_excluded_themes)

    fill_theme_en = False
    if override_theme is not None:
        cat = (override_theme.get("category") or cat).strip()
        cat_zh = (override_theme.get("category_zh") or CATEGORY_LABELS.get(cat, cat_zh)).strip()
        big = cat_zh
        sub_zh = (override_theme.get("theme_zh") or "").strip()
        sub_en = (override_theme.get("theme_en") or "").strip()
        dynamic_theme = False
        if not sub_en:
            fill_theme_en = True
    elif force_new_theme:
        if override_category:
            clean_cat = override_category.strip()
            cat = clean_cat
            cat_zh = CATEGORY_LABELS.get(clean_cat, cat_zh)
            big = cat_zh
        dynamic_theme = True
    else:
        shared = _existing_same_day_theme(db, target)
        if shared is not None:
            sub_zh, sub_en, cat, cat_zh = shared
            dynamic_theme = False
        else:
            dynamic_theme = loop >= 1 or normalize_text(sub_zh) in all_zh

    if dynamic_theme:
        prompt_sub_zh = f"请在大主题「{big}」下自拟一个全新细分场景（2-8字）"
        prompt_sub_en = "Custom New Sub-topic (2-5 English words)"
        if force_new_theme:
            variation = (
                f"本次为管理员更换「{big}」大类当日主题：严禁沿用该日期当前主题或下方任一往期小主题，"
                f"必须在大主题「{big}」下自拟一个全新的、具体且有画面感的细分场景作为小主题"
                "（中文标题 2-8 字、自然简洁，英文标题 2-5 词），"
                "将新拟小主题写入 JSON 的 theme_zh 和 theme_en 字段，"
                "全部短语、单词、导语与例句都紧密围绕这个新小主题展开。"
            )
        else:
            variation = (
                f"这是「{big}」大类的第 {loop + 1} 轮内容：请不要沿用往期小主题，"
                f"必须在大主题「{big}」下自拟一个全新的、具体且有画面感的细分场景作为小主题"
                "（例如换一个具体子场景或切入角度，中文标题 2-8 字、自然简洁，英文标题 2-5 词），"
                "将新拟小主题写入 JSON 的 theme_zh 和 theme_en 字段，"
                "全部短语、单词、导语与例句都紧密围绕这个新小主题展开。"
            )
    elif fill_theme_en:
        prompt_sub_zh = sub_zh
        prompt_sub_en = "请为该中文小主题拟定简洁自然的英文标题（2-5个英文单词）"
        variation = (
            f"本次为管理员指定的新主题「{sub_zh}」：请保持 JSON 中的 theme_zh 严格为「{sub_zh}」，"
            "并为其拟定简洁自然的英文标题（2-5 个英文单词）填入 JSON 的 theme_en 字段，"
            "全部短语、单词、导语与例句都紧密围绕该主题展开。"
        )
    else:
        prompt_sub_zh, prompt_sub_en = sub_zh, sub_en
        variation = ""

    template = (get_setting(db, PROMPT_KEY) or "").strip() or DEFAULT_DAILY_PROMPT
    if "{difficulty_guide}" not in template:
        template += "\n\n本次目标难度：{difficulty_label}（CEFR {cefr_level}）\n{difficulty_guide}"
    base_placeholders = {
        "{big}": big, "{sub_zh}": prompt_sub_zh, "{sub_en}": prompt_sub_en,
        "{date_str}": target.isoformat(), "{cat}": cat, "{cat_zh}": cat_zh,
        "{variation}": variation,
        "{min_words}": PHRASE_MIN_WORDS, "{max_words}": PHRASE_MAX_WORDS,
        "{phrase_count}": DAILY_PHRASE_COUNT, "{word_count}": DAILY_WORD_COUNT,
        "{difficulty}": diff,
        "{difficulty_label}": diff_label,
        "{cefr_level}": cefr_level,
    }
    filled_guide = fill_prompt(difficulty_guide, base_placeholders)
    prompt = fill_prompt(template, {
        **base_placeholders,
        "{difficulty_guide}": filled_guide,
    })
    if dynamic_theme:
        cat_themes = by_category.get(cat) or []
        if cat_themes:
            listed_themes = "；".join(
                f"{zh}（{en}）" if en else zh for zh, en in cat_themes
            )
            prompt += (
                f"\n\n「{big}」大类下已用过的小主题（严禁重名或换汤不换药，请选一个全新的具体子场景）：\n"
                f"{listed_themes}"
            )
    if exclude_phrases:
        # 逐日独立生成时模型看不到往期，必须显式给出禁用表（影视名句尤其爱重复）
        listed = "；".join(sorted(exclude_phrases))
        prompt += f"\n\n以下表达已在往期内容里用过，本批次严禁再用（含原句与明显变体）：\n{listed}"
    meta = {
        "day_index": idx, "loop": loop, "big": big, "sub_zh": sub_zh,
        "sub_en": sub_en, "category": cat, "category_zh": cat_zh,
        "dynamic_theme": dynamic_theme,
        "fill_theme_en": fill_theme_en,
        "difficulty": diff, "cefr_level": cefr_level,
    }
    return prompt, meta


# 提示词禁用表只带最近 N 天（封住 token 成本上限）；跨天重复高发于近期主题，
# 更早的漏网之鱼由全量硬校验兜底（查库便宜、零 token 成本）。
PROMPT_EXCLUSION_DAYS = 90


def _all_phrase_set(db: Optional[Session], target: date, difficulty: str = "intermediate") -> set[str]:
    """除目标日外，同难度档位下库里全部短语（归一化后），作为重复校验基准。"""
    if db is None:
        return set()
    from app.models.content_revision import ContentRevision
    from app.models.daily import DailyContent
    from app.models.phrase import Phrase as PhraseModel

    diff = normalize_difficulty(difficulty) or "intermediate"
    rows = (
        db.query(PhraseModel.phrase)
        .join(DailyContent, DailyContent.id == PhraseModel.content_id)
        .filter(DailyContent.date != target, DailyContent.difficulty == diff)
        .all()
    )
    phrases = {normalize_text(r[0]) for r in rows if r[0]}
    for (raw_payload,) in (
        db.query(ContentRevision.payload_json)
        .filter(
            ContentRevision.target_date != target,
            ContentRevision.difficulty == diff,
            ContentRevision.status.in_(("pending", "approved")),
        )
        .all()
    ):
        if not raw_payload:
            continue
        try:
            payload = json.loads(raw_payload)
        except ValueError:
            continue
        for item in payload.get("phrases") or []:
            if isinstance(item, dict) and item.get("phrase"):
                phrases.add(normalize_text(str(item["phrase"])))
    return phrases


def _recent_phrase_list(
    db: Optional[Session],
    target: date,
    days: int = PROMPT_EXCLUSION_DAYS,
    difficulty: str = "intermediate",
) -> list[str]:
    """提示词禁用表：最近 N 天同难度档位的短语原文（按天倒序）。"""
    if db is None:
        return []
    from datetime import timedelta

    from app.models.daily import DailyContent
    from app.models.phrase import Phrase as PhraseModel

    diff = normalize_difficulty(difficulty) or "intermediate"
    rows = (
        db.query(PhraseModel.phrase, DailyContent.date)
        .join(DailyContent, DailyContent.id == PhraseModel.content_id)
        .filter(
            DailyContent.date != target,
            DailyContent.difficulty == diff,
            DailyContent.date >= target - timedelta(days=days),
        )
        .order_by(DailyContent.date.desc())
        .all()
    )
    return [r[0] for r in rows if r[0]]


def normalize_text(text: str) -> str:
    return re.sub(r"[^\w\s]", "", (text or "").lower()).replace(" ", "").strip()


def _accepts_kwarg(fn: Any, name: str) -> bool:
    """Detect whether a helper or test mock accepts a keyword argument."""
    try:
        sig = inspect.signature(fn)
    except (TypeError, ValueError):
        return False
    for param in sig.parameters.values():
        if param.kind == inspect.Parameter.VAR_KEYWORD:
            return True
        if param.name == name and param.kind in (
            inspect.Parameter.POSITIONAL_OR_KEYWORD,
            inspect.Parameter.KEYWORD_ONLY,
        ):
            return True
    return False


async def _chat(
    cfg,
    messages: list[dict],
    on_progress: Optional[Callable[[int], None]] = None,
    on_status: Optional[Callable[..., None]] = None,
) -> str:
    """流式优先（能出进度条）；流式不可用时回退非流式。鉴权类错误不回退直接抛。"""
    thinking_chars = 0
    received = 0
    last_pct = 0

    def emit_progress(pct: int, stage: Optional[str] = None, stage_label: Optional[str] = None) -> None:
        nonlocal last_pct
        clamped = max(last_pct, min(92 if on_status else 95, int(pct)))
        last_pct = clamped
        if on_progress:
            on_progress(clamped)
        if on_status:
            on_status(pct=clamped, stage=stage, stage_label=stage_label)

    def on_thinking(piece: str) -> None:
        nonlocal thinking_chars
        thinking_chars += len(piece or "")
        pct = min(32, 10 + int(thinking_chars / 2000 * 22))
        emit_progress(pct, "thinking", "模型深度思考中…")

    def on_delta(piece: str) -> None:
        nonlocal received
        received += len(piece or "")
        if on_status:
            pct = min(92, 32 + int(received / EXPECTED_OUTPUT_CHARS * 60))
        else:
            pct = min(95, int(received / EXPECTED_OUTPUT_CHARS * 100))
        emit_progress(pct, "streaming", f"正在流式生成课程内容（已接收 {received} 字）…")

    stream_kwargs: dict[str, Any] = {"on_delta": on_delta}
    if _accepts_kwarg(chat_completion_stream, "on_thinking"):
        stream_kwargs["on_thinking"] = on_thinking

    with ai_call_scene("content_gen"):
        try:
            return await chat_completion_stream(cfg, messages, **stream_kwargs)
        except ProviderError as exc:
            msg = str(exc)
            if "上游返回 401" in msg or "上游返回 403" in msg or "未配置 API Key" in msg:
                raise  # 鉴权问题回退也没意义
            if on_status:
                on_status(pct=max(last_pct, 45), stage="streaming", stage_label="流式通道不可用，已切换普通请求等待模型响应…")
            return await chat_completion(cfg, messages, max_tokens=None, timeout=300.0)


def resolve_content_provider(db: Optional[Session], difficulty: str = "intermediate"):
    """Resolve model provider for daily content generation (difficulty prompt > daily prompt > default)."""
    diff = normalize_difficulty(difficulty) or "intermediate"
    return resolve_provider(
        db,
        prompt_key=DIFFICULTY_PROMPT_KEYS[diff],
        fallback_prompt_key=PROMPT_KEY,
    )


async def generate_day_content(
    db: Optional[Session],
    target: date,
    attempts: int = 2,
    on_progress: Optional[Callable[[int], None]] = None,
    difficulty: str = "intermediate",
    on_status: Optional[Callable[..., None]] = None,
    *,
    force_new_theme: bool = False,
    override_category: Optional[str] = None,
    override_theme: Optional[dict[str, str]] = None,
    extra_excluded_themes: Optional[list[tuple[str, str, str]]] = None,
) -> dict:
    """生成一天指定难度的内容（含重试）。提示词带同难度近期短语与已有小主题禁用表，校验对同难度全量做。"""
    def emit_status(pct: Optional[int] = None, stage: Optional[str] = None, stage_label: Optional[str] = None) -> None:
        if pct is not None and on_progress:
            on_progress(pct)
        if on_status:
            on_status(pct=pct, stage=stage, stage_label=stage_label)

    emit_status(5, "preparing", "正在准备主题、难度规范与历史去重词库…")
    diff = normalize_difficulty(difficulty) or "intermediate"
    cfg = resolve_content_provider(db, diff)
    existing = _all_phrase_set(db, target, difficulty=diff)
    base_themes = _existing_themes(db, target)
    existing_themes = _merge_excluded_themes(base_themes, extra_excluded_themes)
    _, existing_theme_zh, existing_theme_en = existing_themes
    prompt, meta = build_prompt(
        db,
        target,
        exclude_phrases=set(_recent_phrase_list(db, target, difficulty=diff)),
        existing_themes=existing_themes,
        difficulty=diff,
        force_new_theme=force_new_theme,
        override_category=override_category,
        override_theme=override_theme,
    )
    if db is not None:
        # Release read-only transaction before long LLM wait (PG 25s idle_in_transaction_session_timeout).
        db.rollback()

    messages: list[dict] = [{"role": "user", "content": prompt}]
    last_error = "未知错误"
    for attempt_idx in range(1, attempts + 1):
        if attempt_idx == 1:
            emit_status(8, "preparing", f"正在连接 {cfg.model} 准备生成课程内容…")
        else:
            emit_status(25, "repairing", f"校验未通过，正在第 {attempt_idx}/{attempts} 次自动重试…")
        try:
            chat_kwargs: dict[str, Any] = {"on_progress": on_progress}
            if on_status is not None and _accepts_kwarg(_chat, "on_status"):
                chat_kwargs["on_status"] = on_status
            raw = await _chat(cfg, messages, **chat_kwargs)
        except ProviderError as exc:
            msg = str(exc)
            if "上游返回 401" in msg or "上游返回 403" in msg or "未配置 API Key" in msg:
                raise  # 配置问题重试也没意义，直接失败给用户看
            last_error = msg
            messages = messages + [
                {"role": "user", "content": f"上一条调用失败（{last_error}）。请重新生成，只输出一个 JSON 对象。"},
            ]
            continue
        emit_status(93, "validating", "正在校验 JSON 结构、条目数量与历史去重…")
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
            if meta["dynamic_theme"]:
                theme_zh, theme_en = _validate_dynamic_theme(
                    day, meta, existing_theme_zh, existing_theme_en,
                )
            elif meta.get("fill_theme_en"):
                theme_zh = meta["sub_zh"]
                theme_en = str(day.get("theme_en") or "").strip()
                if not (2 <= len(theme_en) <= 80) or not re.search(r"[A-Za-z]{2,}", theme_en):
                    raise ValueError(f"theme_en「{theme_en}」需为 2-80 字符的英文主题标题")
                if any(token in theme_en.lower() for token in DYNAMIC_THEME_PLACEHOLDERS):
                    raise ValueError(f"theme_en 不能使用占位提示词：「{theme_en}」")
            else:
                theme_zh, theme_en = meta["sub_zh"], meta["sub_en"]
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
        day["theme_zh"], day["theme_en"] = theme_zh, theme_en
        day["category"], day["category_zh"] = meta["category"], meta["category_zh"]
        day["difficulty"] = diff
        day["cefr_level"] = meta["cefr_level"]
        return day
    raise ProviderError(f"生成不合规（已重试 {attempts} 次）：{last_error}")
