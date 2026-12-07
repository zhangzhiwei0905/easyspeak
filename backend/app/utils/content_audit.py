"""跨模型内容交叉审计：盲审队列、低质自动替换校验、审计报告落库与原稿恢复。"""

import copy
import json
import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional, Union

from fastapi import HTTPException
from sqlalchemy import case
from sqlalchemy.orm import Session

from app.models.content_revision import ContentRevision, ContentRevisionAudit, GenerationJob
from app.models.daily import DailyContent
from app.models.phrase import Phrase
from app.models.word import Word
from app.schemas.admin import RevisionAuditSubmitRequest
from app.schemas.daily import ContentImport
from app.utils.activity import utc_iso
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
)
from app.utils.difficulty import cefr_for_difficulty, normalize_difficulty
from app.utils.provider import get_setting

AUDIT_PROMPT_KEY = "prompt.content_audit"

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
   - 国际音标 phonetic（默认美式 IPA）须与当前 part_of_speech 对应（如 refund 名词与动词重音不同，不得混用）。
   - 单词 meaning 必须是该单词本身的含义，不得把整个搭配意思安在单词头上（如把 impulse 译成"冲动购物"）。
   - 例句中的数字、金额单位（如 $10 off vs 10% off）、冠词、介词搭配与中文翻译一一对应。
   - 影视 source 仅允许 0–3 条且必须确有可信出处并贴合主题；存疑一律改写为 "场景编写"。
   - 本篇内部无重复或近义重复；不与输入的 recent_phrases（近 90 天同难度历史短语）重复。

【逐条判定与替换规则】
对每一条 phrase（index 0..9）和 word（index 0..9）分别评分（0–100）并判定：
- 必须替换（action: "replace"），只要满足以下任一条件：
  1. 单条评分 < 75；
  2. 触发任意硬伤：完整句子当短语、词数不在 2–6 范围、严重跑题、明显错档（偏差 ≥ 1 个大档）、例句不含 phrase 原串导致无法出填空题、音标/词性/释义事实错误、与同篇或近 90 天历史重复、context_meanings 释义错误或定义腔。
- 保留（action: "keep"）：评分 ≥ 75 且无硬伤。若仅有轻微瑕疵（如 explanation 超 60 字、例句微调对齐原串、去掉未核实影视出处、补全缺失 example_cn），同样标为 action: "replace" 并在 issues 注明为"精修"，提交修正后的完整对象。
- 整篇判定 verdict：
  - "pass"：0 条需替换/精修，且原稿综合分 ≥ 80；
  - "revised"：替换/精修了 1–11 条（含 introduction / practice_tips 精修），替换后整体达高质量标准（≥ 85）；
  - "flag"：主题本身严重不当，或 ≥ 60%（≥ 12/20）条目严重跑题/错档无法局部修补 → 不强行替换，标 flag 并在 summary 说明应驳回重生成的原因。

【严格输出格式】
只输出一个合法 JSON 对象（不含多余正文）：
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
      "summary": "中文总评（80-180字）：核心结论 + 优点 + 主要问题与替换亮点。",
      "cross_tier_note": "同日跨难度梯度简评（单档审计可为空串）",
      "phrase_reviews": [
        {
          "index": 0,
          "original_text": "原短语",
          "action": "keep | replace",
          "score": 92,
          "estimated_cefr": "B2",
          "issues": [],
          "comment": "简洁中文评语（15-50字）",
          "replace_reason": "",
          "replacement": null
        }
      ],
      "word_reviews": [
        {
          "index": 0,
          "original_text": "原单词",
          "action": "keep | replace",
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


def _locked_referenced_items(db: Session, revision: ContentRevision) -> tuple[list[str], list[str]]:
    """Return live phrases/words on the same (date, difficulty) referenced by user history."""
    if revision.base_hash == "absent":
        return [], []
    diff = normalize_difficulty(getattr(revision, "difficulty", None)) or "intermediate"
    live = db.query(DailyContent).filter_by(date=revision.target_date, difficulty=diff).first()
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


def build_audit_queue(db: Session, *, limit: int = 3, revision_id: Optional[str] = None) -> dict:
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
        pending = (
            db.query(ContentRevision)
            .filter(ContentRevision.status == "pending")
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
        locked_phrases, locked_words = _locked_referenced_items(db, revision)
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

        diff = normalize_difficulty(getattr(revision, "difficulty", None) or orig_payload.get("difficulty")) or "intermediate"
        existing_history = _all_phrase_set(db, revision.target_date, difficulty=diff)
        dup_history = sorted({
            str(merged["phrases"][idx].get("phrase") or "")
            for idx in replaced_p_idx
            if normalize_text(str(merged["phrases"][idx].get("phrase") or "")) in existing_history
        })
        if dup_history:
            raise HTTPException(status_code=422, detail=f"替换短语与同难度往期重复：{'、'.join(dup_history)}")

        validated = ContentImport.model_validate(merged)
        revision.payload_json = validated.model_dump_json()
        after_payload = json.loads(revision.payload_json)
        meta_after = {
            "introduction": after_payload.get("introduction"),
            "practice_tips": after_payload.get("practice_tips"),
        }
        payload_before_json = json.dumps(orig_payload, ensure_ascii=False)
        hash_after = compute_payload_hash(after_payload)
    else:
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
        replaced_phrase_count=len(replaced_p_idx),
        replaced_word_count=len(replaced_w_idx),
        report_json=json.dumps(report_payload, ensure_ascii=False),
        payload_before_json=payload_before_json,
        payload_hash_before=current_hash,
        payload_hash_after=hash_after,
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
