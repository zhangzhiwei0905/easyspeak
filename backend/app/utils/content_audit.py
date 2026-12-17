"""跨模型内容交叉审计：盲审队列、低质自动替换校验、审计报告落库与原稿恢复。"""

import asyncio
import copy
import inspect
import json
import re
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Callable, Optional, Union

import httpx
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import case
from sqlalchemy.orm import Session

from app.models.content_revision import ContentRevision, ContentRevisionAudit, GenerationJob
from app.models.daily import DailyContent
from app.models.phrase import Phrase
from app.models.word import Word
from app.schemas.admin import RevisionAuditSubmitRequest
from app.schemas.daily import ContentImport
from app.utils.activity import _as_utc_datetime, utc_iso
from app.utils.content_gen import (
    DIFFICULTY_PROMPT_DEFAULTS,
    DIFFICULTY_PROMPT_KEYS,
    PHRASE_MAX_WORDS,
    PHRASE_MIN_WORDS,
    _all_phrase_set,
    _recent_phrase_list,
    fill_prompt,
    normalize_day,
    normalize_text,
    strip_fence,
)
from app.utils.difficulty import cefr_for_difficulty, normalize_difficulty
from app.utils.ai_call_log import ai_call_scene
from app.utils.provider import (
    ProviderError,
    chat_completion,
    chat_completion_stream,
    get_setting,
    resolve_provider,
)

AUDIT_PROMPT_KEY = "prompt.content_audit"
AUDIT_PROMPT_RECENT_DAYS = 30
AUDIT_PROMPT_MAX_RECENT_PHRASES = 120
_TIER_LABELS = {
    "beginner": "初级 (A1-A2)",
    "intermediate": "中级 (B1-B2)",
    "advanced": "高级 (C1-C2)",
}

DEFAULT_AUDIT_PROMPT = """你是 EasySpeak 的资深英语教研主编与内容质量审计官，负责对另一模型生成的每日英语口语学习草稿进行独立、严格、客观的盲审，并将低质量条目直接替换为真正高质量、完全合规的内容。

【核心原则】
- 严格把关，绝不敷衍给高分；也不要吹毛求疵把本身自然高价值的表达硬换掉。
- 优先顺序：语义与语用准确 > 主题紧密贴合 > 难度档位精准匹配 > 地道交际价值 > 测验出题适配 > 影视趣味性。
- 禁止编造任何影视出处或虚构词典评级；不确定出处的影视表达一律改为 "场景编写"。
- 严格锁定 date、difficulty、cefr_level、theme_zh、theme_en、category、category_zh 不可修改（同日三档共享主题与封面）。
- 若输入中给出 locked_phrases 或 locked_words（已有用户学习/收藏引用的词条），严禁删除或更换其英文原文，仅可优化释义/例句或在评语中提示风险。

【当前后台生效的三档难度标准】
- 初级 beginner（CEFR A1-A2）：
{guide_beginner}

- 中级 intermediate（CEFR B1-B2）：
{guide_intermediate}

- 高级 advanced（CEFR C1-C2）：
{guide_advanced}

【五维评分标准（每项 0–100 分）】
1. topic_relevance（主题贴合度，权重 25%）
   - 10 条短语和 10 个单词是否紧密服务本日小主题的真实高频沟通任务。
   - 严惩：与小主题关系牵强的万金油口语、鸡汤句、为凑影视出处强行塞入的无关台词。
2. difficulty_fit（难度精准匹配，权重 25%）
   - 必须按「当前例句所用具体义项和语用」判定实际 CEFR，不得仅凭词长或陌生感误判。
   - 初级（A1–A2）：日常生存高频短表达（2–5 词优先）与核心基础词，例句简短易跟读（8–14 词为宜）；禁止混入冷僻习语、复杂从句或 C1 词。
   - 中级（B1–B2）：日常/职场高频地道搭配与进阶词，明显提升表达精准度；禁止用大量 A1/A2 极基础词基础义项凑数（如 guest / happy / buy），也不宜塞入晦涩书面词。
   - 高级（C1–C2）：母语者高阶习语、委婉修辞、职场博弈、精细语气词（含语域/正式度辨析）；严禁基础词拼凑或停留在 B1 泛泛表达。
   - 若本批同时包含同日多档草稿，必须做跨档位梯度校验：确保初级 < 中级 < 高级层次分明，且相邻档位不要无差别照搬相同表达。
3. authenticity（地道度与迁移价值，权重 20%）
   - 表达是否自然地道、有画面感、跨场景可复用；禁止 "I'm ok"、"no problem" 这类低信息量敷衍表达，也禁止中式英语或生硬翻译腔。
4. quiz_readiness（结构规范与出题适配，权重 15%）
   - 短语硬规范：
     * 必须为 2–6 个英文单词的短表达；严禁完整句子（不得同时含主语和谓语动词，如 Here's where I stand / Can I add something 均不合格）；不得以 . ! ? 结尾。
     * examples[0].en 必须是自然完整句（不能与 phrase 重复或仅加人名修饰），且必须原样完整包含 phrase（大小写可不同，但时态/单复数/缩写/标点不可变形，确保填空题正则 re.sub(re.escape(phrase), "______", example, IGNORECASE) 能精确挖空且挖空后剩余 ≥ 8 个非空字符）。
     * explanation 为中文、不超过 60 字，讲清语境/语气/搭配/易混点，禁用"最高频/高段位/老外最爱"等空洞宣传词。
   - 单词硬规范：
     * context_meanings 至少 1 条 {context, meaning}；meaning 须为该词本身在该场景的自然中文短语，严禁以「指」「指的是」开头，严禁把关联动作当词义（如把 leftover 写成"打包"）。
     * example 为自然完整句（非残缺标题片段），example_cn 非空且翻译自然准确。
5. accuracy（语言与事实严谨性，权重 15%）
   - 国际音标 phonetic 须准确且与当前 part_of_speech 对应（如 refund 名词与动词重音不同，不得混用）；美式 IPA 与英式 IPA 均可接受，严禁仅因英式/美式音标口音差异而扣分或触发替换/精修。
   - 单词 meaning 必须是该单词本身的含义，不得把整个搭配意思安在单词头上（如把 impulse 译成"冲动购物"）。
   - 例句中的数字、金额单位（如 $10 off vs 10% off）、冠词、介词搭配与中文翻译一一对应。
   - 影视 source 仅允许 0–3 条且必须确有可信出处并贴合主题；存疑一律改写为 "场景编写"。
   - 本篇内部无重复或近义重复；不与输入的 recent_phrases（近 90 天同难度历史短语）重复。

【逐条判定与替换规则】
对每一条 phrase（index 0..9）和 word（index 0..9）分别严格审查并判定：
- 必须替换（action: "replace"），只要满足以下任一条件：
  1. 单条评分 < 75；
  2. 触发任意硬伤：完整句子当短语、词数不在 2–6 范围、严重跑题、明显错档（偏差 ≥ 1 个大档）、例句不含 phrase 原串导致无法出填空题、音标/词性/释义事实错误、与同篇或历史重复、context_meanings 释义错误或定义腔。
- 保留（action: "keep"）：评分 ≥ 75 且无硬伤（英式/美式音标口音差异不算瑕疵，直接保留）。若仅有轻微瑕疵（如 explanation 超 60 字、例句微调对齐原串、去掉未核实影视出处、补全缺失 example_cn），同样标为 action: "replace" 并在 issues 注明为"精修"，提交修正后的完整对象。
- 【精简输出原则（大幅提速）】：phrase_reviews 与 word_reviews 只输出需要替换/精修（action: "replace"）或存在瑕疵需提醒（单条评分 < 82）的条目；完全达标保留（action: "keep" 且评分 ≥ 82）的条目直接省略，切勿逐条重复输出无问题的 20 条保留对象。
- 整篇判定 verdict：
  - "pass"：0 条需替换/精修，且原稿综合分 ≥ 80；
  - "revised"：替换/精修了 1–11 条（含 introduction / practice_tips 精修），替换后整体达高质量标准（≥ 85）；
  - "flag"：主题本身严重不当，或 ≥ 60%（≥ 12/20）条目严重跑题/错档无法局部修补 → 不强行替换，标 flag 并在 summary 说明应驳回重生成的原因。

【严格输出格式】
只输出一个合法 JSON 对象（不含多余正文，保持精炼）：
{
  "run_id": "<输入中的 run_id>",
  "auditor_model": "<实际使用的模型 ID，如 gemini-4-neon-high>",
  "results": [
    {
      "revision_id": "<草稿 ID>",
      "expected_payload_hash": "<输入中的 payload_hash>",
      "verdict": "pass | revised | flag",
      "overall_score": 82,
      "post_revision_score": 93,
      "dimension_scores": {
        "topic_relevance": 86,
        "difficulty_fit": 78,
        "authenticity": 84,
        "quiz_readiness": 80,
        "accuracy": 82
      },
      "summary": "中文总评（60-140字）：核心结论 + 优点 + 主要问题与替换亮点。",
      "cross_tier_note": "同日跨难度梯度简评（20-60字，单档可为空串）",
      "phrase_reviews": [
        {
          "index": 1,
          "original_text": "原短语",
          "action": "replace",
          "score": 66,
          "estimated_cefr": "A2",
          "issues": ["difficulty_too_low"],
          "comment": "偏基础（10-35字）",
          "replace_reason": "替换为更贴合目标档位的地道短语",
          "replacement": {
            "phrase": "...",
            "meaning": "...",
            "explanation": "...",
            "examples": [{"en": "...", "cn": "..."}],
            "source": "场景编写"
          }
        }
      ],
      "word_reviews": [
        {
          "index": 0,
          "original_text": "原单词",
          "action": "replace",
          "score": 62,
          "estimated_cefr": "A2",
          "issues": ["difficulty_too_low"],
          "comment": "该词当前义项仅 A2，放在中级 B1-B2 明显偏浅",
          "replace_reason": "替换为贴合主题且位于 B2 的进阶词 ...",
          "replacement": {
            "word": "...",
            "phonetic": "/.../",
            "part_of_speech": "v.",
            "meaning": "...",
            "example": "...",
            "example_cn": "...",
            "usage_note": "...",
            "context_meanings": [{"context": "...", "meaning": "..."}]
          }
        }
      ],
      "meta_updates": {
        "introduction": null,
        "practice_tips": null
      }
    }
  ]
}"""

_LOCKED_META_FIELDS = (
    "date",
    "difficulty",
    "cefr_level",
    "theme_zh",
    "theme_en",
    "category",
    "category_zh",
)


def compute_payload_hash(payload: Union[dict, str]) -> str:
    """Compute canonical SHA-256 hex digest of a revision payload."""
    import hashlib

    obj = json.loads(payload) if isinstance(payload, str) else payload
    encoded = json.dumps(obj, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def render_audit_prompt(db: Optional[Session]) -> str:
    """Render the active audit prompt with current per-tier difficulty guides."""
    template = ((get_setting(db, AUDIT_PROMPT_KEY) or "").strip() if db is not None else "") or DEFAULT_AUDIT_PROMPT
    guides: dict[str, str] = {}
    for tier, key in DIFFICULTY_PROMPT_KEYS.items():
        custom = (get_setting(db, key) or "").strip() if db is not None else ""
        guides[f"{{guide_{tier}}}"] = custom or DIFFICULTY_PROMPT_DEFAULTS[tier]
    return fill_prompt(template, guides)


def audit_out(audit: ContentRevisionAudit, *, include_report: bool = False) -> dict:
    """Serialize ContentRevisionAudit for admin list/detail views."""
    try:
        dimension_scores = json.loads(audit.dimension_scores_json)
    except (TypeError, ValueError):
        dimension_scores = {}

    try:
        report = json.loads(audit.report_json)
    except (TypeError, ValueError):
        report = {}

    if audit.verdict == "reverted":
        replacements_preview: list[dict] = []
    else:
        replacements_preview = [
            {
                "kind": "phrase",
                "index": item.get("index"),
                "before": (item.get("before") or {}).get("phrase") or item.get("original_text") or "",
                "after": (item.get("after") or {}).get("phrase") or "",
            }
            for item in (report.get("phrase_reviews") or [])
            if isinstance(item, dict) and item.get("action") == "replace"
        ] + [
            {
                "kind": "word",
                "index": item.get("index"),
                "before": (item.get("before") or {}).get("word") or item.get("original_text") or "",
                "after": (item.get("after") or {}).get("word") or "",
            }
            for item in (report.get("word_reviews") or [])
            if isinstance(item, dict) and item.get("action") == "replace"
        ]

    result = {
        "id": audit.id,
        "revision_id": audit.revision_id,
        "auditor_model": audit.auditor_model,
        "generator_model": audit.generator_model,
        "verdict": audit.verdict,
        "overall_score": audit.overall_score,
        "post_revision_score": audit.post_revision_score,
        "dimension_scores": dimension_scores,
        "summary": audit.summary,
        "cross_tier_note": audit.cross_tier_note or "",
        "replaced_phrase_count": audit.replaced_phrase_count,
        "replaced_word_count": audit.replaced_word_count,
        "replacements_preview": replacements_preview,
        "can_revert": bool(audit.verdict == "revised" and audit.payload_before_json),
        "created_at": utc_iso(audit.created_at),
    }
    if include_report:
        result["phrase_reviews"] = report.get("phrase_reviews") or []
        result["word_reviews"] = report.get("word_reviews") or []
        result["meta_before"] = report.get("meta_before")
        result["meta_after"] = report.get("meta_after")
    return result


def validate_phrase_quiz_readiness(phrase_obj: dict) -> None:
    """Verify phrase appears verbatim in examples[0].en with enough context for fill-blank quiz."""
    phrase_text = str(phrase_obj.get("phrase") or "").strip()
    examples = phrase_obj.get("examples") or []
    example_en = ""
    if examples and isinstance(examples[0], dict):
        example_en = str(examples[0].get("en") or "").strip()
    if not phrase_text or not example_en:
        raise ValueError(f"短语「{phrase_text or '?'}」缺少英文例句")
    blanked = re.sub(re.escape(phrase_text), "______", example_en, flags=re.IGNORECASE)
    if blanked == example_en:
        raise ValueError(f"短语「{phrase_text}」未原样出现在例句中，无法生成填空题")
    if len(re.sub(r"[\s_]", "", blanked)) < 8:
        raise ValueError(f"短语「{phrase_text}」例句挖空后语境过短（少于 8 个有效字符）")


def validate_audited_day(
    day: dict,
    *,
    expected_phrase_count: int,
    expected_word_count: int,
    replaced_phrase_indices: Optional[set[int]] = None,
    replaced_word_indices: Optional[set[int]] = None,
) -> None:
    """Validate structure, quiz readiness, and intra-day uniqueness after replacements."""
    replaced_p = replaced_phrase_indices or set()
    replaced_w = replaced_word_indices or set()
    phrases = day.get("phrases") or []
    words = day.get("words") or []
    if len(phrases) != expected_phrase_count:
        raise ValueError(f"phrases 数量必须保持 {expected_phrase_count} 条，得到 {len(phrases)}")
    if len(words) != expected_word_count:
        raise ValueError(f"words 数量必须保持 {expected_word_count} 个，得到 {len(words)}")

    seen_phrases: set[str] = set()
    for i, p in enumerate(phrases):
        if not isinstance(p, dict):
            raise ValueError(f"phrases[{i}] 格式无效")
        text = str(p.get("phrase") or "").strip()
        if not text:
            raise ValueError(f"phrases[{i}].phrase 为空")
        for field in ("phrase", "meaning", "explanation", "source"):
            if not str(p.get(field) or "").strip():
                raise ValueError(f"phrases[{i}] 缺少 {field}")
        examples = p.get("examples") or []
        if not examples or not isinstance(examples[0], dict) or not str(examples[0].get("en") or "").strip():
            raise ValueError(f"phrases[{i}] 缺少英文例句")
        word_count = len(text.split())
        if not (PHRASE_MIN_WORDS <= word_count <= PHRASE_MAX_WORDS):
            raise ValueError(
                f"phrases[{i}] 「{text}」是 {word_count} 个单词，必须是 {PHRASE_MIN_WORDS}-{PHRASE_MAX_WORDS} 词的短表达"
            )
        if text.endswith((".", "!", "?", "。", "！", "？")):
            raise ValueError(f"phrases[{i}] 「{text}」不得以句末标点结尾")
        if text.lower() == str(examples[0]["en"]).strip().lower():
            raise ValueError(f"phrases[{i}] phrase 与例句重复")
        if i in replaced_p:
            if not str(examples[0].get("cn") or "").strip():
                raise ValueError(f"替换短语 phrases[{i}] 「{text}」缺少中文例句翻译")
            validate_phrase_quiz_readiness(p)
        norm_p = normalize_text(text)
        if norm_p in seen_phrases:
            raise ValueError(f"篇内短语重复：「{text}」")
        seen_phrases.add(norm_p)

    seen_words: set[str] = set()
    for i, w in enumerate(words):
        if not isinstance(w, dict):
            raise ValueError(f"words[{i}] 格式无效")
        word_text = str(w.get("word") or "").strip()
        for field in ("word", "phonetic", "meaning", "example"):
            if not str(w.get(field) or "").strip():
                raise ValueError(f"words[{i}] 缺少 {field}")
        if i in replaced_w:
            for field in ("part_of_speech", "example_cn", "usage_note"):
                if not str(w.get(field) or "").strip():
                    raise ValueError(f"替换单词 words[{i}] 「{word_text}」缺少 {field}")
        norm_w = word_text.lower()
        if norm_w in seen_words:
            raise ValueError(f"篇内单词重复：「{word_text}」")
        seen_words.add(norm_w)


def _locked_referenced_items_for_live(
    db: Session,
    target_date: date,
    diff: str,
) -> tuple[list[str], list[str]]:
    """Return live phrases/words on (target_date, diff) referenced by user history."""
    live = db.query(DailyContent).filter_by(date=target_date, difficulty=diff).first()
    if live is None:
        return [], []

    from app.utils.publication import _referenced

    locked_phrases = [
        p.phrase for p in db.query(Phrase).filter_by(content_id=live.id).all()
        if p.phrase and _referenced(db, p, "phrase")
    ]
    locked_words = [
        w.word for w in db.query(Word).filter_by(content_id=live.id).all()
        if w.word and _referenced(db, w, "word")
    ]
    return locked_phrases, locked_words


def _locked_referenced_items(db: Session, revision: ContentRevision) -> tuple[list[str], list[str]]:
    """Return live phrases/words on the same (date, difficulty) referenced by user history."""
    if revision.base_hash == "absent":
        return [], []
    diff = normalize_difficulty(getattr(revision, "difficulty", None)) or "intermediate"
    return _locked_referenced_items_for_live(db, revision.target_date, diff)


def _sibling_tier_summaries(db: Session, target_date, exclude_revision_id: str) -> list[dict]:
    """Summarize same-day sibling difficulty tiers (without generator model) for cross-tier comparison."""
    summaries: list[dict] = []
    seen_tiers: set[str] = set()

    revisions = (
        db.query(ContentRevision)
        .filter(
            ContentRevision.target_date == target_date,
            ContentRevision.status.in_(("pending", "approved", "released")),
            ContentRevision.id != exclude_revision_id,
        )
        .order_by(ContentRevision.created_at.desc(), ContentRevision.id.desc())
        .all()
    )
    for rev in revisions:
        diff = normalize_difficulty(getattr(rev, "difficulty", None)) or "intermediate"
        if diff in seen_tiers:
            continue
        try:
            payload = json.loads(rev.payload_json)
        except (TypeError, ValueError):
            continue
        seen_tiers.add(diff)
        summaries.append({
            "difficulty": diff,
            "cefr_level": rev.cefr_level or cefr_for_difficulty(diff),
            "status": rev.status,
            "theme_zh": payload.get("theme_zh", ""),
            "phrases": [str(p.get("phrase") or "") for p in (payload.get("phrases") or []) if isinstance(p, dict)],
            "words": [str(w.get("word") or "") for w in (payload.get("words") or []) if isinstance(w, dict)],
        })

    live_rows = db.query(DailyContent).filter(DailyContent.date == target_date).all()
    for dc in live_rows:
        diff = normalize_difficulty(getattr(dc, "difficulty", None)) or "intermediate"
        if diff in seen_tiers:
            continue
        seen_tiers.add(diff)
        summaries.append({
            "difficulty": diff,
            "cefr_level": dc.cefr_level or cefr_for_difficulty(diff),
            "status": dc.status,
            "theme_zh": dc.theme_zh or "",
            "phrases": [p.phrase for p in dc.phrases if p.phrase],
            "words": [w.word for w in dc.words if w.word],
        })

    tier_rank = {"beginner": 0, "intermediate": 1, "advanced": 2}
    summaries.sort(key=lambda item: tier_rank.get(item["difficulty"], 9))
    return summaries


def build_audit_queue(
    db: Session,
    *,
    limit: int = 3,
    revision_id: Optional[str] = None,
    target_date: Optional[date] = None,
) -> dict:
    """Fetch earliest unaudited pending revisions grouped by target_date for blind audit."""
    run_id = uuid.uuid4().hex[:12]

    if revision_id:
        rev = db.get(ContentRevision, revision_id)
        if rev is None:
            raise HTTPException(status_code=404, detail="草稿不存在")
        if rev.status != "pending":
            raise HTTPException(status_code=409, detail="仅待审核状态的草稿可以审计")
        selected = [rev]
        total_unaudited = 1
    else:
        tier_order = case(
            (ContentRevision.difficulty == "beginner", 0),
            (ContentRevision.difficulty == "intermediate", 1),
            (ContentRevision.difficulty == "advanced", 2),
            else_=3,
        )
        pending_query = db.query(ContentRevision).filter(ContentRevision.status == "pending")
        if target_date is not None:
            pending_query = pending_query.filter(ContentRevision.target_date == target_date)
        pending = (
            pending_query
            .order_by(
                ContentRevision.target_date.asc(),
                tier_order.asc(),
                ContentRevision.created_at.asc(),
                ContentRevision.id.asc(),
            )
            .all()
        )
        latest_audits: dict[str, ContentRevisionAudit] = {}
        if pending:
            ids = [rev.id for rev in pending]
            for row in (
                db.query(ContentRevisionAudit)
                .filter(ContentRevisionAudit.revision_id.in_(ids))
                .order_by(ContentRevisionAudit.created_at.desc(), ContentRevisionAudit.id.desc())
                .all()
            ):
                latest_audits.setdefault(row.revision_id, row)

        unaudited: list[ContentRevision] = []
        for rev in pending:
            latest = latest_audits.get(rev.id)
            if latest is None:
                unaudited.append(rev)
                continue
            try:
                cur_hash = compute_payload_hash(rev.payload_json)
            except (TypeError, ValueError):
                cur_hash = ""
            if latest.payload_hash_after != cur_hash:
                unaudited.append(rev)

        total_unaudited = len(unaudited)
        selected = []
        if unaudited:
            first_date = unaudited[0].target_date
            for rev in unaudited:
                if rev.target_date != first_date and len(selected) > 0:
                    # Prefer one complete calendar day per run for coherent cross-tier comparison.
                    break
                selected.append(rev)
                if len(selected) >= limit:
                    break

    items: list[dict] = []
    for rev in selected:
        payload = json.loads(rev.payload_json)
        diff = normalize_difficulty(getattr(rev, "difficulty", None) or payload.get("difficulty")) or "intermediate"
        cefr = (getattr(rev, "cefr_level", None) or payload.get("cefr_level") or "").strip() or cefr_for_difficulty(diff)
        locked_phrases, locked_words = _locked_referenced_items(db, rev)
        items.append({
            "revision_id": rev.id,
            "date": str(rev.target_date),
            "difficulty": diff,
            "cefr_level": cefr,
            "payload_hash": compute_payload_hash(payload),
            "content": payload,
            "locked_phrases": locked_phrases,
            "locked_words": locked_words,
            "recent_phrases": _recent_phrase_list(db, rev.target_date, difficulty=diff),
            "sibling_tiers": _sibling_tier_summaries(db, rev.target_date, rev.id),
        })

    return {
        "run_id": run_id,
        "audit_prompt": render_audit_prompt(db),
        "total_unaudited": total_unaudited,
        "items": items,
    }


def _latest_generator_model(db: Session, revision_id: str) -> Optional[str]:
    for row in (
        db.query(GenerationJob)
        .filter(GenerationJob.revision_id == revision_id)
        .order_by(GenerationJob.started_at.desc(), GenerationJob.id.desc())
        .all()
    ):
        try:
            snap = json.loads(row.snapshot_json)
        except (TypeError, ValueError):
            continue
        if snap.get("kind") in ("preview", "regenerate", "autofill"):
            model = str(snap.get("model") or "").strip()
            return model or None
    return None


def _next_audit_timestamp(db: Session, revision_id: str) -> datetime:
    now = datetime.now(timezone.utc)
    latest = (
        db.query(ContentRevisionAudit)
        .filter(ContentRevisionAudit.revision_id == revision_id)
        .order_by(ContentRevisionAudit.created_at.desc(), ContentRevisionAudit.id.desc())
        .first()
    )
    if latest is not None and latest.created_at is not None:
        prev = latest.created_at
        if prev.tzinfo is None:
            prev = prev.replace(tzinfo=timezone.utc)
        if now <= prev:
            return prev + timedelta(microseconds=1)
    return now


def _validate_review_indices(reviews, total: int, label: str) -> tuple[set[int], list]:
    seen: set[int] = set()
    replaced_indices: set[int] = set()
    ordered = sorted(reviews, key=lambda r: r.index)
    for item in ordered:
        if item.index >= total:
            raise HTTPException(status_code=422, detail=f"{label}[{item.index}] 下标越界（共 {total} 条）")
        if item.index in seen:
            raise HTTPException(status_code=422, detail=f"{label}[{item.index}] 下标重复")
        seen.add(item.index)
        if item.action == "replace":
            if item.replacement is None:
                raise HTTPException(status_code=422, detail=f"{label}[{item.index}] 标记为 replace 但缺少 replacement")
            replaced_indices.add(item.index)
    return replaced_indices, ordered


def _prepare_audit_application(
    db: Optional[Session],
    orig_payload: dict,
    current_hash: str,
    target_date: date,
    diff: str,
    locked_phrases: list[str],
    locked_words: list[str],
    submission: RevisionAuditSubmitRequest,
    *,
    existing_history: Optional[set[str]] = None,
) -> dict:
    """Validate audit submission against payload and return prepared merged payload & report."""
    if submission.expected_payload_hash != current_hash:
        raise HTTPException(status_code=409, detail="草稿内容已发生变化，请重新拉取审计队列")

    orig_phrases = orig_payload.get("phrases") or []
    orig_words = orig_payload.get("words") or []
    replaced_p_idx, ordered_p_reviews = _validate_review_indices(
        submission.phrase_reviews, len(orig_phrases), "phrase_reviews",
    )
    replaced_w_idx, ordered_w_reviews = _validate_review_indices(
        submission.word_reviews, len(orig_words), "word_reviews",
    )

    meta_updates = submission.meta_updates
    has_meta_update = bool(
        meta_updates
        and (
            (meta_updates.introduction is not None and meta_updates.introduction.strip() != (orig_payload.get("introduction") or "").strip())
            or (meta_updates.practice_tips is not None and meta_updates.practice_tips.strip() != (orig_payload.get("practice_tips") or "").strip())
        )
    )
    has_any_change = bool(replaced_p_idx or replaced_w_idx or has_meta_update)

    if submission.verdict in ("pass", "flag") and has_any_change:
        raise HTTPException(status_code=422, detail=f"verdict={submission.verdict} 不得包含替换条目或导语修改")
    if submission.verdict == "revised" and not has_any_change:
        raise HTTPException(status_code=422, detail="verdict=revised 必须至少包含一条替换或导语精修")

    merged = copy.deepcopy(orig_payload)
    meta_before = {
        "introduction": orig_payload.get("introduction"),
        "practice_tips": orig_payload.get("practice_tips"),
    }
    meta_after = dict(meta_before)

    if submission.verdict == "revised":
        for review in ordered_p_reviews:
            if review.action == "replace" and review.replacement is not None:
                merged["phrases"][review.index] = review.replacement.model_dump(mode="json")
        for review in ordered_w_reviews:
            if review.action == "replace" and review.replacement is not None:
                merged["words"][review.index] = review.replacement.model_dump(mode="json")
        if meta_updates is not None:
            if meta_updates.introduction is not None and meta_updates.introduction.strip():
                merged["introduction"] = meta_updates.introduction.strip()
            if meta_updates.practice_tips is not None and meta_updates.practice_tips.strip():
                merged["practice_tips"] = meta_updates.practice_tips.strip()

        # Lock metadata fields unconditionally.
        for key in _LOCKED_META_FIELDS:
            if key in orig_payload:
                merged[key] = orig_payload[key]
        if "status" in orig_payload:
            merged["status"] = orig_payload["status"]

        merged = normalize_day(merged)

        # Protect referenced items when auditing a replacement draft.
        if locked_phrases:
            new_phrase_keys = {normalize_text(str(p.get("phrase") or "")) for p in merged.get("phrases") or []}
            missing_locked = [p for p in locked_phrases if normalize_text(p) not in new_phrase_keys]
            if missing_locked:
                raise HTTPException(
                    status_code=422,
                    detail=f"以下短语已有用户学习/收藏记录，严禁替换或删除：{'、'.join(missing_locked)}",
                )
        if locked_words:
            new_word_keys = {str(w.get("word") or "").strip().lower() for w in merged.get("words") or []}
            missing_locked_w = [w for w in locked_words if w.strip().lower() not in new_word_keys]
            if missing_locked_w:
                raise HTTPException(
                    status_code=422,
                    detail=f"以下单词已有用户学习/收藏记录，严禁替换或删除：{'、'.join(missing_locked_w)}",
                )

        try:
            validate_audited_day(
                merged,
                expected_phrase_count=len(orig_phrases),
                expected_word_count=len(orig_words),
                replaced_phrase_indices=replaced_p_idx,
                replaced_word_indices=replaced_w_idx,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

        history_pool = (
            existing_history
            if existing_history is not None
            else _all_phrase_set(db, target_date, difficulty=diff)
        )
        dup_history = sorted({
            str(merged["phrases"][idx].get("phrase") or "")
            for idx in replaced_p_idx
            if normalize_text(str(merged["phrases"][idx].get("phrase") or "")) in history_pool
        })
        if dup_history:
            raise HTTPException(status_code=422, detail=f"替换短语与同难度往期重复：{'、'.join(dup_history)}")

        validated = ContentImport.model_validate(merged)
        validated_json = validated.model_dump_json()
        after_payload = json.loads(validated_json)
        meta_after = {
            "introduction": after_payload.get("introduction"),
            "practice_tips": after_payload.get("practice_tips"),
        }
        payload_before_json = json.dumps(orig_payload, ensure_ascii=False)
        hash_after = compute_payload_hash(after_payload)
    else:
        validated_json = None
        after_payload = orig_payload
        payload_before_json = None
        hash_after = current_hash

    phrase_report: list[dict] = []
    for item in ordered_p_reviews:
        entry = item.model_dump(mode="json", exclude={"replacement"})
        before_obj = orig_phrases[item.index]
        entry["original_text"] = entry["original_text"] or str(before_obj.get("phrase") or "")
        if item.action == "replace":
            entry["before"] = before_obj
            entry["after"] = after_payload["phrases"][item.index]
        phrase_report.append(entry)

    word_report: list[dict] = []
    for item in ordered_w_reviews:
        entry = item.model_dump(mode="json", exclude={"replacement"})
        before_obj = orig_words[item.index]
        entry["original_text"] = entry["original_text"] or str(before_obj.get("word") or "")
        if item.action == "replace":
            entry["before"] = before_obj
            entry["after"] = after_payload["words"][item.index]
        word_report.append(entry)

    report_payload = {
        "phrase_reviews": phrase_report,
        "word_reviews": word_report,
        "meta_before": meta_before if has_meta_update else None,
        "meta_after": meta_after if has_meta_update else None,
    }
    return {
        "validated_json": validated_json,
        "payload_before_json": payload_before_json,
        "hash_before": current_hash,
        "hash_after": hash_after,
        "replaced_phrase_count": len(replaced_p_idx),
        "replaced_word_count": len(replaced_w_idx),
        "report_payload": report_payload,
    }


def apply_revision_audit(
    db: Session,
    revision_id: str,
    submission: RevisionAuditSubmitRequest,
) -> dict:
    """Validate and apply a cross-model audit (and optional replacements) to a pending revision."""
    revision = db.query(ContentRevision).filter_by(id=revision_id).with_for_update().first()
    if revision is None:
        raise HTTPException(status_code=404, detail="草稿不存在")
    if revision.status != "pending":
        raise HTTPException(status_code=409, detail="仅待审核状态的草稿可以提交审计")

    orig_payload = json.loads(revision.payload_json)
    current_hash = compute_payload_hash(orig_payload)
    diff = normalize_difficulty(getattr(revision, "difficulty", None) or orig_payload.get("difficulty")) or "intermediate"
    locked_phrases, locked_words = _locked_referenced_items(db, revision)
    prepared = _prepare_audit_application(
        db,
        orig_payload,
        current_hash,
        revision.target_date,
        diff,
        locked_phrases,
        locked_words,
        submission,
    )

    if submission.verdict == "revised" and prepared["validated_json"] is not None:
        revision.payload_json = prepared["validated_json"]

    audit = ContentRevisionAudit(
        id=uuid.uuid4().hex,
        revision_id=revision.id,
        auditor_model=submission.auditor_model.strip(),
        generator_model=_latest_generator_model(db, revision.id),
        verdict=submission.verdict,
        overall_score=submission.overall_score,
        post_revision_score=(
            submission.post_revision_score
            if submission.post_revision_score is not None
            else (submission.overall_score if submission.verdict == "pass" else None)
        ),
        dimension_scores_json=json.dumps(submission.dimension_scores.model_dump(), ensure_ascii=False),
        summary=submission.summary.strip(),
        cross_tier_note=(submission.cross_tier_note or "").strip() or None,
        replaced_phrase_count=prepared["replaced_phrase_count"],
        replaced_word_count=prepared["replaced_word_count"],
        report_json=json.dumps(prepared["report_payload"], ensure_ascii=False),
        payload_before_json=prepared["payload_before_json"],
        payload_hash_before=prepared["hash_before"],
        payload_hash_after=prepared["hash_after"],
        run_id=(submission.run_id or "").strip() or None,
        created_at=_next_audit_timestamp(db, revision.id),
    )
    db.add(audit)
    db.commit()
    db.refresh(revision)

    from app.utils.publication import revision_outputs

    return revision_outputs(db, [revision], include_payload=True)[0]


def revert_revision_audit(db: Session, revision_id: str) -> dict:
    """Restore a pending revision back to its pre-audit original payload."""
    revision = db.query(ContentRevision).filter_by(id=revision_id).with_for_update().first()
    if revision is None:
        raise HTTPException(status_code=404, detail="草稿不存在")
    if revision.status != "pending":
        raise HTTPException(status_code=409, detail="仅待审核状态的草稿可以恢复原稿")

    latest = (
        db.query(ContentRevisionAudit)
        .filter(ContentRevisionAudit.revision_id == revision.id)
        .order_by(ContentRevisionAudit.created_at.desc(), ContentRevisionAudit.id.desc())
        .first()
    )
    if latest is None or latest.verdict != "revised" or not latest.payload_before_json:
        raise HTTPException(status_code=409, detail="当前草稿没有可恢复的替换前原稿")

    current_hash = compute_payload_hash(revision.payload_json)
    restored_obj = json.loads(latest.payload_before_json)
    validated = ContentImport.model_validate(restored_obj)
    revision.payload_json = validated.model_dump_json()
    restored_hash = compute_payload_hash(revision.payload_json)

    reverted = ContentRevisionAudit(
        id=uuid.uuid4().hex,
        revision_id=revision.id,
        auditor_model=latest.auditor_model,
        generator_model=latest.generator_model,
        verdict="reverted",
        overall_score=latest.overall_score,
        post_revision_score=None,
        dimension_scores_json=latest.dimension_scores_json,
        summary=f"管理员已恢复替换前原稿（原审计结论：{latest.summary}）",
        cross_tier_note=latest.cross_tier_note,
        replaced_phrase_count=0,
        replaced_word_count=0,
        report_json=latest.report_json,
        payload_before_json=None,
        payload_hash_before=current_hash,
        payload_hash_after=restored_hash,
        run_id=latest.run_id,
        created_at=_next_audit_timestamp(db, revision.id),
    )
    db.add(reverted)
    db.commit()
    db.refresh(revision)

    from app.utils.publication import revision_outputs

    return revision_outputs(db, [revision], include_payload=True)[0]


def _resolve_day_tiers(
    db: Session,
    target: date,
    difficulties: Optional[list[str]] = None,
) -> list[dict]:
    """Inspect all three difficulty tiers for a calendar date (pending draft or live/published)."""
    from app.utils.publication import content_payload, public_filters

    tiers_order = ("beginner", "intermediate", "advanced")
    allowed = (
        {normalize_difficulty(d) for d in difficulties if d}
        if difficulties
        else None
    )
    public_live_ids = {
        row[0]
        for row in db.query(DailyContent.id)
        .filter(DailyContent.date == target, *public_filters())
        .all()
    }

    tiers: list[dict] = []
    for diff in tiers_order:
        if allowed is not None and diff not in allowed:
            continue

        pending_rev = (
            db.query(ContentRevision)
            .filter(
                ContentRevision.target_date == target,
                ContentRevision.difficulty == diff,
                ContentRevision.status == "pending",
            )
            .order_by(ContentRevision.created_at.desc(), ContentRevision.id.desc())
            .first()
        )
        active_rev = (
            db.query(ContentRevision)
            .filter(
                ContentRevision.target_date == target,
                ContentRevision.difficulty == diff,
                ContentRevision.status.in_(("approved", "released")),
            )
            .order_by(ContentRevision.created_at.desc(), ContentRevision.id.desc())
            .first()
        )
        live = db.query(DailyContent).filter_by(date=target, difficulty=diff).first()
        is_live_public = live is not None and live.id in public_live_ids
        unreleased_approved = (
            active_rev
            if (active_rev is not None and active_rev.status == "approved" and not is_live_public)
            else None
        )

        # If both a pending draft and an unreleased approved draft coexist, pick the newer canonical candidate.
        prefer_approved = False
        if pending_rev is not None and unreleased_approved is not None:
            pending_ts = _as_utc_datetime(pending_rev.created_at)
            approved_ts = max(
                _as_utc_datetime(unreleased_approved.created_at),
                _as_utc_datetime(unreleased_approved.reviewed_at)
                if unreleased_approved.reviewed_at is not None
                else _as_utc_datetime(unreleased_approved.created_at),
            )
            prefer_approved = (approved_ts, unreleased_approved.id) > (pending_ts, pending_rev.id)

        if pending_rev is not None and not prefer_approved:
            payload = json.loads(pending_rev.payload_json)
            source_kind = "pending_revision"
            existing_rev = pending_rev
            status = "pending"
            target_id = pending_rev.id
            content_id = pending_rev.content_id
        elif unreleased_approved is not None:
            payload = json.loads(unreleased_approved.payload_json)
            source_kind = "approved_revision"
            existing_rev = unreleased_approved
            status = "approved"
            target_id = unreleased_approved.id
            content_id = unreleased_approved.content_id
        elif live is not None:
            payload = content_payload(live)
            source_kind = "published_content"
            existing_rev = active_rev
            status = "published" if is_live_public else (active_rev.status if active_rev else live.status)
            target_id = f"live:{target.isoformat()}:{diff}"
            content_id = live.id
        elif active_rev is not None:
            payload = json.loads(active_rev.payload_json)
            source_kind = "published_content"
            existing_rev = active_rev
            status = active_rev.status
            target_id = f"live:{target.isoformat()}:{diff}"
            content_id = active_rev.content_id
        else:
            tiers.append({
                "difficulty": diff,
                "cefr_level": cefr_for_difficulty(diff),
                "exists": False,
                "source_kind": "missing",
                "status": "missing",
                "target_id": None,
                "revision_id": None,
                "content_id": None,
                "theme_zh": "",
                "theme_en": "",
                "category": "",
                "category_zh": "",
                "phrase_count": 0,
                "word_count": 0,
                "audit_status": "unaudited",
                "audit": None,
            })
            continue

        cefr = (
            (getattr(existing_rev, "cefr_level", None) if existing_rev is not None else None)
            or payload.get("cefr_level")
            or ""
        ).strip() or cefr_for_difficulty(diff)
        payload_hash = compute_payload_hash(payload)

        latest_audit = None
        if existing_rev is not None:
            cand = (
                db.query(ContentRevisionAudit)
                .filter(ContentRevisionAudit.revision_id == existing_rev.id)
                .order_by(ContentRevisionAudit.created_at.desc(), ContentRevisionAudit.id.desc())
                .first()
            )
            if cand is not None and cand.payload_hash_after == payload_hash:
                latest_audit = cand

        tiers.append({
            "difficulty": diff,
            "cefr_level": cefr,
            "exists": True,
            "source_kind": source_kind,
            "status": status,
            "target_id": target_id,
            "revision_id": existing_rev.id if existing_rev is not None else None,
            "content_id": content_id,
            "theme_zh": payload.get("theme_zh", ""),
            "theme_en": payload.get("theme_en", ""),
            "category": payload.get("category", ""),
            "category_zh": payload.get("category_zh", ""),
            "phrase_count": len(payload.get("phrases") or []),
            "word_count": len(payload.get("words") or []),
            "payload": payload,
            "payload_hash": payload_hash,
            "audit_status": latest_audit.verdict if latest_audit is not None else "unaudited",
            "audit": audit_out(latest_audit) if latest_audit is not None else None,
        })

    return tiers


def get_day_audit_preview(db: Session, target: date) -> dict:
    """Return 3-tier audit overview for any calendar date and the default resolved audit provider."""
    tiers = _resolve_day_tiers(db, target)
    existing = [t for t in tiers if t["exists"]]
    lead = next((t for t in existing if t["difficulty"] == "intermediate"), existing[0] if existing else None)

    try:
        cfg = resolve_provider(db, prompt_key=AUDIT_PROMPT_KEY)
        resolved = {
            "provider_id": cfg.provider_id or "default",
            "provider_name": cfg.provider_name or "默认配置",
            "protocol": getattr(cfg, "protocol", "openai_compatible") or "openai_compatible",
            "model": cfg.model,
            "api_key_set": bool(cfg.api_key),
            "source": cfg.sources.get("model", "default"),
        }
    except ProviderError as exc:
        resolved = {
            "provider_id": "",
            "provider_name": "",
            "protocol": "openai_compatible",
            "model": "",
            "api_key_set": False,
            "source": "error",
            "error": str(exc),
        }

    preview_tiers = [
        {k: v for k, v in tier.items() if k not in ("payload", "payload_hash")}
        for tier in tiers
    ]
    return {
        "date": target.isoformat(),
        "theme_zh": lead["theme_zh"] if lead else "",
        "theme_en": lead["theme_en"] if lead else "",
        "category_zh": lead["category_zh"] if lead else "",
        "available_count": len(existing),
        "tiers": preview_tiers,
        "resolved_provider": resolved,
    }


def build_day_audit_batch(
    db: Session,
    target: date,
    *,
    difficulties: Optional[list[str]] = None,
) -> dict:
    """Build a joint same-day audit batch for pending drafts and/or published lessons."""
    all_tiers = [t for t in _resolve_day_tiers(db, target) if t["exists"]]
    if not all_tiers:
        raise HTTPException(status_code=404, detail=f"{target.isoformat()} 暂无可审核的课程内容")

    allowed = (
        {normalize_difficulty(d) for d in difficulties if d}
        if difficulties
        else None
    )
    selected_tiers = [
        t for t in all_tiers
        if allowed is None or t["difficulty"] in allowed
    ]
    if not selected_tiers:
        raise HTTPException(status_code=404, detail=f"{target.isoformat()} 所选难度暂无可审核内容")

    run_id = uuid.uuid4().hex[:12]
    sibling_summaries = {
        t["difficulty"]: {
            "difficulty": t["difficulty"],
            "cefr_level": t["cefr_level"],
            "status": t["status"],
            "theme_zh": t["theme_zh"],
            "phrases": [
                str(p.get("phrase") or "")
                for p in (t["payload"].get("phrases") or [])
                if isinstance(p, dict)
            ],
            "words": [
                str(w.get("word") or "")
                for w in (t["payload"].get("words") or [])
                if isinstance(w, dict)
            ],
        }
        for t in all_tiers
    }

    items: list[dict] = []
    for tier in selected_tiers:
        diff = tier["difficulty"]
        if tier["source_kind"] in ("pending_revision", "approved_revision") and tier["revision_id"]:
            rev = db.get(ContentRevision, tier["revision_id"])
            locked_phrases, locked_words = _locked_referenced_items(db, rev) if rev is not None else ([], [])
        else:
            locked_phrases, locked_words = _locked_referenced_items_for_live(db, target, diff)

        siblings = [
            sibling_summaries[d]
            for d in ("beginner", "intermediate", "advanced")
            if d in sibling_summaries and d != diff
        ]
        items.append({
            "revision_id": tier["target_id"],
            "date": target.isoformat(),
            "difficulty": diff,
            "cefr_level": tier["cefr_level"],
            "payload_hash": tier["payload_hash"],
            "content": tier["payload"],
            "locked_phrases": locked_phrases,
            "locked_words": locked_words,
            "recent_phrases": _recent_phrase_list(
                db,
                target,
                days=AUDIT_PROMPT_RECENT_DAYS,
                difficulty=diff,
            )[:AUDIT_PROMPT_MAX_RECENT_PHRASES],
            "sibling_tiers": siblings,
            "_source_kind": tier["source_kind"],
            "_existing_revision_id": tier["revision_id"],
            "_content_id": tier["content_id"],
        })

    return {
        "run_id": run_id,
        "date": target.isoformat(),
        "audit_prompt": render_audit_prompt(db),
        "items": items,
    }


def _parse_audit_json(raw: str) -> dict:
    cleaned = strip_fence(raw).strip()
    try:
        parsed = json.loads(cleaned)
    except ValueError:
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start == -1 or end <= start:
            raise ValueError("输出不是合法 JSON")
        try:
            parsed = json.loads(cleaned[start : end + 1])
        except ValueError as exc:
            raise ValueError(f"输出不是合法 JSON：{exc}") from exc
    if not isinstance(parsed, dict):
        raise ValueError("审计结果顶层必须是 JSON 对象")
    return parsed


def _validate_day_audit_submissions(
    db: Session,
    batch: dict,
    parsed: dict,
    auditor_model: str,
) -> list[tuple[dict, RevisionAuditSubmitRequest]]:
    """Validate LLM audit output for all selected tiers of a day before committing."""
    raw_results = parsed.get("results")
    if not isinstance(raw_results, list) or not raw_results:
        raise ValueError("results 必须是非空数组")

    items_by_id = {item["revision_id"]: item for item in batch["items"]}
    parsed_by_id: dict[str, dict] = {}
    errors: list[str] = []

    for idx, entry in enumerate(raw_results):
        if not isinstance(entry, dict):
            errors.append(f"results[{idx}] 必须是对象")
            continue
        rid = str(entry.get("revision_id") or "").strip()
        if not rid:
            errors.append(f"results[{idx}].revision_id 不能为空")
            continue
        if rid not in items_by_id:
            errors.append(f"results[{idx}].revision_id ({rid}) 不在本次请求列表内")
            continue
        if rid in parsed_by_id:
            errors.append(f"results[{idx}].revision_id 重复: {rid}")
            continue
        parsed_by_id[rid] = entry

    missing_ids = [item["revision_id"] for item in batch["items"] if item["revision_id"] not in parsed_by_id]
    if missing_ids:
        errors.append(f"results 缺少以下待审条目：{', '.join(missing_ids)}")

    if errors:
        raise ValueError("\n".join(errors))

    target_date = date.fromisoformat(batch["date"])
    validated_pairs: list[tuple[dict, RevisionAuditSubmitRequest]] = []
    for item in batch["items"]:
        rid = item["revision_id"]
        entry = copy.deepcopy(parsed_by_id[rid])
        entry["auditor_model"] = auditor_model
        entry["run_id"] = batch["run_id"]
        if not str(entry.get("expected_payload_hash") or "").strip():
            entry["expected_payload_hash"] = item["payload_hash"]
        try:
            submission = RevisionAuditSubmitRequest.model_validate(entry)
            _prepare_audit_application(
                db,
                item["content"],
                item["payload_hash"],
                target_date,
                item["difficulty"],
                item["locked_phrases"],
                item["locked_words"],
                submission,
            )
        except ValidationError as exc:
            errors.append(f"[{item['difficulty']} / {rid}] 字段格式错误：{exc.errors()[0].get('msg', exc)}")
            continue
        except HTTPException as exc:
            errors.append(f"[{item['difficulty']} / {rid}] {exc.detail}")
            continue
        except ValueError as exc:
            errors.append(f"[{item['difficulty']} / {rid}] {exc}")
            continue
        validated_pairs.append((item, submission))

    if errors:
        raise ValueError("\n".join(errors))
    return validated_pairs


def _record_readonly_audit(
    db: Session,
    revision: ContentRevision,
    submission: RevisionAuditSubmitRequest,
) -> ContentRevisionAudit:
    """Attach a non-mutating pass/flag audit report to an already-approved/released revision."""
    orig_payload = json.loads(revision.payload_json)
    current_hash = compute_payload_hash(orig_payload)
    diff = normalize_difficulty(getattr(revision, "difficulty", None) or orig_payload.get("difficulty")) or "intermediate"
    prepared = _prepare_audit_application(
        db,
        orig_payload,
        current_hash,
        revision.target_date,
        diff,
        [],
        [],
        submission,
    )
    audit = ContentRevisionAudit(
        id=uuid.uuid4().hex,
        revision_id=revision.id,
        auditor_model=submission.auditor_model.strip(),
        generator_model=_latest_generator_model(db, revision.id),
        verdict=submission.verdict,
        overall_score=submission.overall_score,
        post_revision_score=(
            submission.post_revision_score
            if submission.post_revision_score is not None
            else (submission.overall_score if submission.verdict == "pass" else None)
        ),
        dimension_scores_json=json.dumps(submission.dimension_scores.model_dump(), ensure_ascii=False),
        summary=submission.summary.strip(),
        cross_tier_note=(submission.cross_tier_note or "").strip() or None,
        replaced_phrase_count=0,
        replaced_word_count=0,
        report_json=json.dumps(prepared["report_payload"], ensure_ascii=False),
        payload_before_json=None,
        payload_hash_before=current_hash,
        payload_hash_after=current_hash,
        run_id=(submission.run_id or "").strip() or None,
        created_at=_next_audit_timestamp(db, revision.id),
    )
    db.add(audit)
    db.commit()
    return audit


def _validate_single_tier_submission(
    batch_date: str,
    run_id: str,
    item: dict,
    parsed: dict,
    auditor_model: str,
    existing_history: set[str],
) -> RevisionAuditSubmitRequest:
    """Validate single-tier LLM audit output in memory without touching the DB session."""
    raw_results = parsed.get("results")
    entry: Optional[dict] = None
    rid = item["revision_id"]

    if isinstance(raw_results, list) and raw_results:
        for cand in raw_results:
            if isinstance(cand, dict) and str(cand.get("revision_id") or "").strip() == rid:
                entry = cand
                break
        if entry is None and len(raw_results) == 1 and isinstance(raw_results[0], dict):
            cand_rid = str(raw_results[0].get("revision_id") or "").strip()
            if not cand_rid:
                entry = raw_results[0]
    elif "verdict" in parsed:
        # Tolerate unwrapped single-object output when auditing one tier.
        entry = parsed

    if entry is None:
        raise ValueError(f"results 缺少待审条目：{rid}")

    cleaned = copy.deepcopy(entry)
    cleaned["revision_id"] = rid
    cleaned["auditor_model"] = auditor_model
    cleaned["run_id"] = run_id
    if not str(cleaned.get("expected_payload_hash") or "").strip():
        cleaned["expected_payload_hash"] = item["payload_hash"]

    target_date = date.fromisoformat(batch_date)
    try:
        submission = RevisionAuditSubmitRequest.model_validate(cleaned)
        _prepare_audit_application(
            None,
            item["content"],
            item["payload_hash"],
            target_date,
            item["difficulty"],
            item["locked_phrases"],
            item["locked_words"],
            submission,
            existing_history=existing_history,
        )
    except ValidationError as exc:
        raise ValueError(f"[{item['difficulty']} / {rid}] 字段格式错误：{exc.errors()[0].get('msg', exc)}") from exc
    except HTTPException as exc:
        raise ValueError(f"[{item['difficulty']} / {rid}] {exc.detail}") from exc
    return submission


def _accepts_kwarg(fn, name: str) -> bool:
    try:
        params = inspect.signature(fn).parameters
    except (TypeError, ValueError):
        return False
    if name in params:
        return True
    return any(p.kind == inspect.Parameter.VAR_KEYWORD for p in params.values())


async def _audit_chat(
    cfg,
    messages: list[dict],
    *,
    item_count: int,
    on_progress: Optional[Callable[[int], None]] = None,
    on_thinking: Optional[Callable[[int], None]] = None,
    client: Optional[httpx.AsyncClient] = None,
) -> str:
    """Stream audit completion for live progress; fallback to non-streaming on non-auth errors."""
    expected_chars = max(2200, 2600 * max(1, item_count))
    received = 0
    thinking_chars = 0

    def on_thought(piece: str) -> None:
        nonlocal thinking_chars
        thinking_chars += len(piece)
        if on_thinking:
            think_pct = min(38, 12 + int(min(1.0, thinking_chars / 3500) * 26))
            on_thinking(think_pct)

    def on_delta(piece: str) -> None:
        nonlocal received
        received += len(piece)
        if on_progress:
            pct = 40 + int(min(1.0, received / expected_chars) * 50)
            on_progress(min(90, pct))

    stream_kwargs: dict = {"timeout": 240.0, "on_delta": on_delta}
    if _accepts_kwarg(chat_completion_stream, "on_thinking"):
        stream_kwargs["on_thinking"] = on_thought
    if client is not None and _accepts_kwarg(chat_completion_stream, "client"):
        stream_kwargs["client"] = client

    with ai_call_scene("content_audit"):
        try:
            return await chat_completion_stream(cfg, messages, **stream_kwargs)
        except ProviderError as exc:
            msg = str(exc)
            if "上游返回 401" in msg or "上游返回 403" in msg or "未配置 API Key" in msg:
                raise
            fallback_kwargs: dict = {"max_tokens": None, "timeout": 240.0}
            if client is not None and _accepts_kwarg(chat_completion, "client"):
                fallback_kwargs["client"] = client
            return await chat_completion(cfg, messages, **fallback_kwargs)


async def run_day_ai_audit(
    db: Session,
    target: date,
    *,
    provider_id: Optional[str] = None,
    model: Optional[str] = None,
    difficulties: Optional[list[str]] = None,
    on_progress: Optional[Callable[[int], None]] = None,
    on_status: Optional[Callable[..., None]] = None,
) -> dict:
    """Execute a fast concurrent multi-tier AI audit for `target` and persist single-canonical results."""
    from app.utils.publication import content_hash, stage_content, supersede_sibling_active_revisions

    cfg = resolve_provider(
        db,
        prompt_key=AUDIT_PROMPT_KEY,
        provider_id=provider_id,
        model=model,
    )
    if not cfg.api_key:
        raise ProviderError("所选模型供应商未配置 API Key，请先在「AI 模型与提示词」完善配置")
    if not (cfg.model or "").strip():
        raise ProviderError("所选模型供应商未指定模型名称")

    batch = build_day_audit_batch(db, target, difficulties=difficulties)
    existing_history_by_diff: dict[str, set[str]] = {
        item["difficulty"]: _all_phrase_set(db, target, difficulty=item["difficulty"])
        for item in batch["items"]
    }
    # Release read transaction before long LLM network calls (PG idle_in_transaction_session_timeout).
    db.rollback()

    total_tiers = len(batch["items"])
    tier_pcts: dict[str, int] = {item["difficulty"]: 5 for item in batch["items"]}
    tier_states: dict[str, str] = {item["difficulty"]: "queued" for item in batch["items"]}

    def _emit_status(
        *,
        stage: Optional[str] = None,
        stage_label: Optional[str] = None,
        tier_key: Optional[str] = None,
        tier_state: Optional[dict] = None,
        pct_override: Optional[int] = None,
        force_persist: bool = False,
    ) -> None:
        if tier_key and isinstance(tier_state, dict):
            if "progress" in tier_state:
                tier_pcts[tier_key] = max(tier_pcts.get(tier_key, 0), int(tier_state["progress"]))
            if "state" in tier_state:
                tier_states[tier_key] = str(tier_state["state"])
        avg_tier_pct = sum(tier_pcts.values()) / max(1, total_tiers)
        computed_pct = pct_override if pct_override is not None else min(92, 6 + int(avg_tier_pct * 0.86))
        if on_progress:
            on_progress(computed_pct)
        if on_status:
            on_status(
                pct=computed_pct,
                stage=stage,
                stage_label=stage_label,
                tier_key=tier_key,
                tier_state=tier_state,
                force_persist=force_persist,
            )

    def _aggregate_stage() -> tuple[str, str]:
        done_count = sum(1 for s in tier_states.values() if s == "done")
        repairing_count = sum(1 for s in tier_states.values() if s == "repairing")
        streaming_count = sum(1 for s in tier_states.values() if s == "streaming")
        if repairing_count > 0:
            return (
                "streaming",
                f"第 3/4 步 · 正在校准修复 {repairing_count} 档输出格式（已完成 {done_count}/{total_tiers} 档）…",
            )
        if streaming_count > 0 or done_count > 0:
            return (
                "streaming",
                f"第 3/4 步 · 并发生成五维评分与低质词条精修方案（已完成 {done_count}/{total_tiers} 档）…",
            )
        return (
            "thinking",
            f"第 2/4 步 · {total_tiers} 档并发提交至 {cfg.model}，正在深度推理与跨难度梯度比对…",
        )

    for item in batch["items"]:
        diff = item["difficulty"]
        _emit_status(
            stage="preparing",
            stage_label=f"第 1/4 步 · 已读取 {total_tiers} 档课程与历史去重词库，准备并发审阅…",
            tier_key=diff,
            tier_state={"difficulty": diff, "state": "queued", "progress": 5, "label": "等待并发提交…"},
            pct_override=6,
            force_persist=True,
        )

    async def _audit_one_tier(batch_item: dict, shared_client: httpx.AsyncClient) -> tuple[dict, RevisionAuditSubmitRequest]:
        diff = batch_item["difficulty"]
        tier_label = _TIER_LABELS.get(diff, diff)
        clean_item = {k: v for k, v in batch_item.items() if not k.startswith("_")}
        system_prompt = (
            f"{batch['audit_prompt']}\n\n"
            f"【本次单档并发审计执行要求】\n"
            f"- 当前审阅 {target.isoformat()} 的「{tier_label}」档位，已提供同日其余档位 sibling_tiers 供跨难度梯度比对。\n"
            f"- 为保证审阅速度，phrase_reviews 与 word_reviews 只需输出需要替换/精修（action=\"replace\"）或评分 < 82 的条目；完全合格保留的条目请直接省略。\n"
            f"- results 数组必须包含 revision_id=\"{clean_item['revision_id']}\"，并原样回填 expected_payload_hash=\"{clean_item['payload_hash']}\"。\n"
            f"- run_id 必须为 \"{batch['run_id']}\"，auditor_model 必须写为 \"{cfg.model}\"。\n"
            f"- 只输出一个合法 JSON 对象，不要附加任何 Markdown 解释文字。"
        )
        user_payload = json.dumps(
            {
                "run_id": batch["run_id"],
                "date": batch["date"],
                "items": [clean_item],
            },
            ensure_ascii=False,
        )
        messages: list[dict] = [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_payload},
        ]

        stage_key, stage_text = _aggregate_stage()
        _emit_status(
            stage=stage_key,
            stage_label=stage_text,
            tier_key=diff,
            tier_state={"difficulty": diff, "state": "thinking", "progress": 10, "label": "深度推理与跨档比对中…"},
            force_persist=True,
        )

        last_error = "未知错误"
        for attempt in range(2):
            def _on_tier_thinking(pct: int) -> None:
                st, lbl = _aggregate_stage()
                _emit_status(
                    stage=st,
                    stage_label=lbl,
                    tier_key=diff,
                    tier_state={
                        "difficulty": diff,
                        "state": "repairing" if attempt > 0 else "thinking",
                        "progress": pct,
                        "label": "校准推理中…" if attempt > 0 else "深度推理与跨档比对中…",
                    },
                )

            def _on_tier_delta(pct: int) -> None:
                tier_states[diff] = "repairing" if attempt > 0 else "streaming"
                st, lbl = _aggregate_stage()
                _emit_status(
                    stage=st,
                    stage_label=lbl,
                    tier_key=diff,
                    tier_state={
                        "difficulty": diff,
                        "state": "repairing" if attempt > 0 else "streaming",
                        "progress": pct,
                        "label": f"校准输出中 ({pct}%)" if attempt > 0 else f"生成评分与精修方案 ({pct}%)",
                    },
                )

            try:
                raw = await _audit_chat(
                    cfg,
                    messages,
                    item_count=1,
                    on_progress=_on_tier_delta,
                    on_thinking=_on_tier_thinking,
                    client=shared_client,
                )
            except ProviderError as exc:
                msg = str(exc)
                if "上游返回 401" in msg or "上游返回 403" in msg or "未配置 API Key" in msg or attempt == 1:
                    raise
                last_error = msg
                tier_states[diff] = "repairing"
                st, lbl = _aggregate_stage()
                _emit_status(
                    stage=st,
                    stage_label=lbl,
                    tier_key=diff,
                    tier_state={"difficulty": diff, "state": "repairing", "progress": 45, "label": "请求抖动，单档快速重试中…"},
                    force_persist=True,
                )
                messages = messages + [
                    {"role": "user", "content": f"上一次调用失败（{last_error}）。请重新严格输出一个合法 JSON 对象。"},
                ]
                continue

            try:
                parsed = _parse_audit_json(raw)
                submission = _validate_single_tier_submission(
                    batch["date"],
                    batch["run_id"],
                    batch_item,
                    parsed,
                    cfg.model,
                    existing_history_by_diff[diff],
                )
                score_text = (
                    f"{submission.overall_score}→{submission.post_revision_score}分"
                    if submission.post_revision_score is not None and submission.post_revision_score != submission.overall_score
                    else f"{submission.overall_score}分"
                )
                tier_states[diff] = "done"
                st, lbl = _aggregate_stage()
                _emit_status(
                    stage=st,
                    stage_label=lbl,
                    tier_key=diff,
                    tier_state={
                        "difficulty": diff,
                        "state": "done",
                        "progress": 100,
                        "label": f"已完成 · {score_text}",
                        "verdict": submission.verdict,
                        "score_text": score_text,
                    },
                    force_persist=True,
                )
                return batch_item, submission
            except ValueError as exc:
                last_error = str(exc)
                if attempt == 1:
                    raise ProviderError(f"AI 审计输出校验失败：{last_error}") from exc
                tier_states[diff] = "repairing"
                st, lbl = _aggregate_stage()
                _emit_status(
                    stage=st,
                    stage_label=lbl,
                    tier_key=diff,
                    tier_state={"difficulty": diff, "state": "repairing", "progress": 60, "label": "校验未通过，单档快速校准中…"},
                    force_persist=True,
                )
                messages = messages + [
                    {"role": "assistant", "content": raw[:4000]},
                    {
                        "role": "user",
                        "content": (
                            f"上一次审计结果校验未通过：\n{last_error}\n\n"
                            "请精准修复上述问题后，重新输出完整的单个合法 JSON 对象（保持 revision_id 和 expected_payload_hash 不变）。"
                        ),
                    },
                ]

        raise ProviderError(f"AI 审计失败：{last_error}")

    async with httpx.AsyncClient(timeout=240.0) as shared_client:
        validated_pairs = list(
            await asyncio.gather(*(_audit_one_tier(item, shared_client) for item in batch["items"]))
        )

    _emit_status(
        stage="saving",
        stage_label="第 4/4 步 · 正在校验填空题挖空规范并合并每档唯一待审版本…",
        pct_override=94,
        force_persist=True,
    )

    result_items: list[dict] = []
    staged_draft_count = 0
    for batch_item, submission in validated_pairs:
        diff = batch_item["difficulty"]
        cefr = batch_item["cefr_level"]
        source_kind = batch_item["_source_kind"]

        if source_kind == "pending_revision":
            supersede_sibling_active_revisions(
                db,
                target,
                diff,
                batch_item["revision_id"],
                reason="已被新一轮 AI 审核版本替代",
            )
            rev_out = apply_revision_audit(db, batch_item["revision_id"], submission)
            audit_info = rev_out.get("audit") or {}
            result_items.append({
                "revision_id": rev_out["id"],
                "difficulty": diff,
                "cefr_level": cefr,
                "source_kind": source_kind,
                "staged_new_draft": False,
                "reopened_for_review": False,
                "verdict": audit_info.get("verdict") or submission.verdict,
                "overall_score": audit_info.get("overall_score", submission.overall_score),
                "post_revision_score": audit_info.get("post_revision_score", submission.post_revision_score),
                "dimension_scores": audit_info.get("dimension_scores") or submission.dimension_scores.model_dump(),
                "summary": audit_info.get("summary") or submission.summary,
                "cross_tier_note": audit_info.get("cross_tier_note") or submission.cross_tier_note,
                "replaced_phrase_count": audit_info.get("replaced_phrase_count", 0),
                "replaced_word_count": audit_info.get("replaced_word_count", 0),
                "replacements_preview": audit_info.get("replacements_preview") or [],
            })
        elif source_kind == "approved_revision":
            rev = db.query(ContentRevision).filter_by(id=batch_item["revision_id"]).with_for_update().first()
            if rev is None:
                raise HTTPException(status_code=404, detail="待发布草稿不存在")
            supersede_sibling_active_revisions(
                db,
                target,
                diff,
                rev.id,
                reason="已被新一轮 AI 审核版本替代",
            )
            if submission.verdict == "pass":
                _record_readonly_audit(db, rev, submission)
                result_items.append({
                    "revision_id": rev.id,
                    "difficulty": diff,
                    "cefr_level": cefr,
                    "source_kind": source_kind,
                    "staged_new_draft": False,
                    "reopened_for_review": False,
                    "verdict": submission.verdict,
                    "overall_score": submission.overall_score,
                    "post_revision_score": (
                        submission.post_revision_score
                        if submission.post_revision_score is not None
                        else submission.overall_score
                    ),
                    "dimension_scores": submission.dimension_scores.model_dump(),
                    "summary": submission.summary,
                    "cross_tier_note": submission.cross_tier_note,
                    "replaced_phrase_count": 0,
                    "replaced_word_count": 0,
                    "replacements_preview": [],
                })
            else:
                # Reopen unreleased approved revision in-place so only ONE canonical draft exists.
                rev.status = "pending"
                rev.scheduled_date = None
                rev.reviewed_at = None
                db.flush()
                rev_out = apply_revision_audit(db, rev.id, submission)
                audit_info = rev_out.get("audit") or {}
                result_items.append({
                    "revision_id": rev_out["id"],
                    "difficulty": diff,
                    "cefr_level": cefr,
                    "source_kind": source_kind,
                    "staged_new_draft": False,
                    "reopened_for_review": True,
                    "verdict": audit_info.get("verdict") or submission.verdict,
                    "overall_score": audit_info.get("overall_score", submission.overall_score),
                    "post_revision_score": audit_info.get("post_revision_score", submission.post_revision_score),
                    "dimension_scores": audit_info.get("dimension_scores") or submission.dimension_scores.model_dump(),
                    "summary": audit_info.get("summary") or submission.summary,
                    "cross_tier_note": audit_info.get("cross_tier_note") or submission.cross_tier_note,
                    "replaced_phrase_count": audit_info.get("replaced_phrase_count", 0),
                    "replaced_word_count": audit_info.get("replaced_word_count", 0),
                    "replacements_preview": audit_info.get("replacements_preview") or [],
                })
        else:
            if submission.verdict == "revised":
                payload_obj = copy.deepcopy(batch_item["content"])
                payload_obj["difficulty"] = diff
                payload_obj["cefr_level"] = cefr
                staged = stage_content(
                    db,
                    ContentImport(**payload_obj),
                    base_hash=content_hash(db, target, diff),
                )
                supersede_sibling_active_revisions(
                    db,
                    target,
                    diff,
                    staged.id,
                    reason="已被新一轮 AI 审核精修草稿替代",
                )
                staged_hash = compute_payload_hash(staged.payload_json)
                staged_submission = submission.model_copy(update={"expected_payload_hash": staged_hash})
                rev_out = apply_revision_audit(db, staged.id, staged_submission)
                audit_info = rev_out.get("audit") or {}
                staged_draft_count += 1
                result_items.append({
                    "revision_id": staged.id,
                    "difficulty": diff,
                    "cefr_level": cefr,
                    "source_kind": source_kind,
                    "staged_new_draft": True,
                    "reopened_for_review": False,
                    "verdict": audit_info.get("verdict") or submission.verdict,
                    "overall_score": audit_info.get("overall_score", submission.overall_score),
                    "post_revision_score": audit_info.get("post_revision_score", submission.post_revision_score),
                    "dimension_scores": audit_info.get("dimension_scores") or submission.dimension_scores.model_dump(),
                    "summary": audit_info.get("summary") or submission.summary,
                    "cross_tier_note": audit_info.get("cross_tier_note") or submission.cross_tier_note,
                    "replaced_phrase_count": audit_info.get("replaced_phrase_count", 0),
                    "replaced_word_count": audit_info.get("replaced_word_count", 0),
                    "replacements_preview": audit_info.get("replacements_preview") or [],
                })
            else:
                existing_rev_id = batch_item.get("_existing_revision_id")
                if existing_rev_id:
                    existing_rev = db.get(ContentRevision, existing_rev_id)
                    if existing_rev is not None and compute_payload_hash(existing_rev.payload_json) == batch_item["payload_hash"]:
                        _record_readonly_audit(db, existing_rev, submission)
                result_items.append({
                    "revision_id": existing_rev_id,
                    "difficulty": diff,
                    "cefr_level": cefr,
                    "source_kind": source_kind,
                    "staged_new_draft": False,
                    "reopened_for_review": False,
                    "verdict": submission.verdict,
                    "overall_score": submission.overall_score,
                    "post_revision_score": (
                        submission.post_revision_score
                        if submission.post_revision_score is not None
                        else (submission.overall_score if submission.verdict == "pass" else None)
                    ),
                    "dimension_scores": submission.dimension_scores.model_dump(),
                    "summary": submission.summary,
                    "cross_tier_note": submission.cross_tier_note,
                    "replaced_phrase_count": 0,
                    "replaced_word_count": 0,
                    "replacements_preview": [],
                })

    return {
        "date": target.isoformat(),
        "run_id": batch["run_id"],
        "auditor_model": cfg.model,
        "provider_id": cfg.provider_id or "default",
        "provider_name": cfg.provider_name or "默认配置",
        "protocol": getattr(cfg, "protocol", "openai_compatible") or "openai_compatible",
        "audited_count": len(result_items),
        "staged_draft_count": staged_draft_count,
        "items": result_items,
    }
