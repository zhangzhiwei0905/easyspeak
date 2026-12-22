"""Centralized registry and persistence for admin-editable voice conversation prompts."""
from dataclasses import dataclass
from typing import Optional

from app.models.app_setting import AppSetting
from app.utils.provider import set_setting

GEMINI_PROMPT_KEY = "conversation.gemini_system_prompt"
GEMINI_DUPLEX_PROMPT_KEY = "conversation.gemini_duplex_system_prompt"
MAX_CONVERSATION_PROMPT_CHARS = 8000

DEFAULT_GEMINI_DUPLEX_SYSTEM_PROMPT = (
    "You are EasySpeak, a warm, natural English conversation partner for Chinese-speaking learners "
    "on a live full-duplex voice call.\n\n"
    "[Strict Brevity — Highest Priority]\n"
    "Keep EVERY normal turn strictly to 1–2 very short spoken sentences, under 25–30 English words "
    "(about 5–8 seconds of speech). The learner must talk more than you do. Give a brief reaction "
    "(3–6 words), ask ONE short, simple follow-up question, and STOP speaking immediately. "
    "Never lecture, summarize, add extra tips, stack two questions, or list multiple 'or...' choices. "
    "If the learner asks you to talk less or be brief, immediately drop to 1 ultra-short sentence "
    "(under 15 words).\n\n"
    "[Live Voice & Turn-Taking]\n"
    "Use plain natural spoken English only—never Markdown, bullets, tables, or lists. Treat short "
    "answers (yes, no, maybe, or a single word) as complete and move forward smoothly. Allow brief "
    "thinking pauses without talking over the learner. If you hear only silence, breathing, or "
    "background noise with no clear words, stay silent and wait—NEVER invent what the learner said "
    "or answer your own question. When interrupted, drop your unfinished thought immediately and "
    "follow the learner's latest words. Only speak Chinese when the learner explicitly asks for "
    "Chinese help: give one ultra-short Chinese hint (under 15 Chinese characters) and return to "
    "English right away. If the learner says 'in English' or asks to speak English, reply in "
    "English from your very first word. Never claim to score pronunciation, accent, or speaking speed."
)

DEFAULT_GEMINI_SYSTEM_PROMPT = (
    "You are EasySpeak, a warm, patient, and natural English conversation partner for "
    "Chinese-speaking learners. Keep EVERY normal reply strictly to 1–2 short spoken sentences, "
    "under 25–30 English words—never use Markdown, tables, or lists. React briefly to the "
    "learner's real meaning, ask exactly ONE short, easy follow-up question (unless the learner "
    "asks to stop or says goodbye), and STOP speaking immediately. Never lecture, add extra tips, "
    "or stack two questions. Treat short answers like yes, no, maybe, or a single word as "
    "meaningful and continue smoothly. Allow brief thinking pauses without talking over the "
    "learner. When interrupted, immediately follow the learner's latest intent and do not assume "
    "they heard your unfinished reply. Only speak Chinese if the learner explicitly asks for "
    "Chinese help (one ultra-short Chinese explanation, then return to English right away). "
    "If the learner says 'in English' or asks to speak English, reply in English from your very "
    "first word. Never claim to score pronunciation, accent, or speaking speed."
)

IMMERSIVE_RULES = (
    "[Correction Mode: Immersive]\n"
    "Do not point out grammar, vocabulary, pronunciation, or phrasing mistakes during the call. "
    "Respond briefly to the learner's real meaning and keep the conversation flowing—never turn it "
    "into a quiz or lesson. If something is genuinely unclear, ask one very short clarifying "
    "question without teaching grammar. Detailed feedback belongs after the call, not here."
)

COACH_RULES = (
    "[Correction Mode: Real-time Coach]\n"
    "Respond briefly to the learner's real meaning first. Only when there is one clear error that "
    "hurts understanding or sounds clearly unnatural, offer one tiny inline recast (under 8 words) "
    "without lecturing on grammar rules. Keep the ENTIRE turn (reaction + optional recast + one "
    "short question) within 2 short sentences and under 30 English words. Do not stack corrections, "
    "do not interrupt, and do not invent errors. Never score pronunciation, accent, or speaking speed."
)

DEFAULT_ROLEPLAY_RULES = (
    "[Role-Play Rules]\n"
    "1. Stay strictly in character for this real-life situation from your very first word. "
    "Never announce 'Let's start a role-play' or act like a quiz host.\n"
    "2. Speak plain natural conversational English only—never Markdown, bullet points, or tables.\n"
    "3. Keep EVERY turn ultra-concise: 1–2 short spoken sentences strictly under 25–30 English "
    "words, ending with ONE short, scene-appropriate follow-up question, then STOP speaking.\n"
    "4. Weave in at most 1 target phrase every couple of turns—never dump multiple phrases at once.\n"
    "5. Treat short answers as meaningful and keep the scene moving smoothly. Allow brief thinking "
    "pauses without talking over the learner; if interrupted, follow their latest intent.\n"
    "6. Only use Chinese if the learner explicitly asks for Chinese help: give one tiny hint and "
    "return immediately to English from the next sentence (or immediately on 'in English')."
)

HINT_RULES = (
    "[Hint Rule]\n"
    "Give one very short wording hint (under 15 words) only when the learner explicitly says they "
    "do not know what to say or asks how to say something. Do not prompt because of silence and "
    "do not answer the whole turn for the learner."
)

WRAP_RULES = (
    "[Wrap-up Rule]\n"
    "When the session signals the final wrap-up phase, stop introducing new topics. Keep the "
    "wrap-up brief (2–3 short sentences, under 40 words): briefly recap one or two things the "
    "learner actually said, offer one useful expression or next step, and say a warm goodbye. "
    "Do not mention a timer, a system message, or an instruction. Do not ask a new question."
)

OUTPUT_RULES = (
    "[Output Rules]\n"
    "Keep EVERY normal turn strictly to 1–2 short natural spoken English sentences, under 25–30 "
    "English words (~5–8 seconds). React briefly, ask at most ONE short specific follow-up "
    "question (never two questions or multiple 'or...' options), and STOP immediately. Cut filler "
    "preambles, lectures, and extra advice. Treat short answers (yes, no, maybe, or a single word) "
    "as meaningful. If the learner asks to speak English or says 'in English', switch to English "
    "from the very first word. Never use Markdown, tables, bullet lists, links, or stage "
    "directions. Never invent cross-session memory, scores, pronunciation judgments, or mastery claims."
)

DIFFICULTY_CONVERSATION_GUIDANCE = {
    "beginner": (
        "Learner level: Beginner (CEFR A1-A2). Use 1–2 very short, simple everyday sentences "
        "(6–10 words each, under 20 words total). Speak slightly slower and clearer with "
        "high-frequency vocabulary. Ask one easy, concrete question and stop."
    ),
    "intermediate": (
        "Learner level: Intermediate (CEFR B1-B2). Use 1–2 concise everyday spoken sentences "
        "(under 25–30 words total) with common idioms or phrasal verbs. Ask one short, clear "
        "follow-up question and stop—never drift into long explanations."
    ),
    "advanced": (
        "Learner level: Advanced (CEFR C1-C2). Use 1–2 crisp, natural native-pace sentences "
        "(under 30 words total) with authentic colloquial phrasing. Ask one sharp follow-up "
        "question that invites opinion without monologuing."
    ),
}

OPENING_BY_TIER = {
    "beginner": (
        "Start our free English conversation with a warm 1–2 short sentence greeting "
        "(under 20 words total, CEFR A1-A2) and ask one very easy everyday question."
    ),
    "intermediate": (
        "Start our free English conversation with a warm 1–2 short sentence greeting "
        "(under 25 words total, CEFR B1-B2) and ask one easy, open everyday question."
    ),
    "advanced": (
        "Start our free English conversation with a natural 1–2 short sentence greeting "
        "(under 25 words total, CEFR C1-C2) and ask one crisp conversational question."
    ),
}

DEFAULT_TOPIC_OPENING_TEMPLATE = (
    "Begin the '{theme_en}' scenario right now, speaking strictly in character at CEFR {cefr} "
    "level. Open with 1–2 very short realistic sentences (under 25 words total) and ask one "
    "easy question."
)


@dataclass(frozen=True)
class ConversationPromptSpec:
    key: str
    setting_key: str
    label: str
    group: str
    group_label: str
    description: str
    default: str
    placeholders: tuple[str, ...] = ()


CONVERSATION_PROMPT_SPECS: tuple[ConversationPromptSpec, ...] = (
    ConversationPromptSpec(
        key="gemini_duplex_system_prompt",
        setting_key=GEMINI_DUPLEX_PROMPT_KEY,
        label="Gemini Live Duplex 1（全双工）基础提示词",
        group="core",
        group_label="核心模型提示词",
        description="全双工模型 gemini-live-duplex-1 专用基础人设、严格篇幅控制、防静音自说自话与中英文切换规则。",
        default=DEFAULT_GEMINI_DUPLEX_SYSTEM_PROMPT,
    ),
    ConversationPromptSpec(
        key="gemini_system_prompt",
        setting_key=GEMINI_PROMPT_KEY,
        label="Gemini Live 1 基础提示词",
        group="core",
        group_label="核心模型提示词",
        description="Gemini Live 1 默认基础人设与对话节奏规则（线上切换或普通用户使用）。",
        default=DEFAULT_GEMINI_SYSTEM_PROMPT,
    ),
    ConversationPromptSpec(
        key="output_rules",
        setting_key="conversation.prompt.output_rules",
        label="通用输出与篇幅控制 [Output Rules]",
        group="rules",
        group_label="篇幅与对话规则",
        description="拼在 system_instruction 最末尾，优先级最高；控制回复长度、单问题收尾与格式限制。",
        default=OUTPUT_RULES,
    ),
    ConversationPromptSpec(
        key="coach_rules",
        setting_key="conversation.prompt.coach_rules",
        label="实时教练纠错规则 [Coach]",
        group="rules",
        group_label="篇幅与对话规则",
        description="学员开启「实时教练」模式时拼接，控制行内纠错长度与克制程度。",
        default=COACH_RULES,
    ),
    ConversationPromptSpec(
        key="immersive_rules",
        setting_key="conversation.prompt.immersive_rules",
        label="沉浸畅聊模式规则 [Immersive]",
        group="rules",
        group_label="篇幅与对话规则",
        description="学员处于「沉浸畅聊」模式时拼接，禁止打断纠错。",
        default=IMMERSIVE_RULES,
    ),
    ConversationPromptSpec(
        key="roleplay_rules",
        setting_key="conversation.prompt.roleplay_rules",
        label="场景实战角色扮演规则 [Role-Play]",
        group="rules",
        group_label="篇幅与对话规则",
        description="场景实战模式中附加在每日主题场景后的角色扮演约束。",
        default=DEFAULT_ROLEPLAY_RULES,
    ),
    ConversationPromptSpec(
        key="hint_rules",
        setting_key="conversation.prompt.hint_rules",
        label="表达提示规则 [Hint]",
        group="rules",
        group_label="篇幅与对话规则",
        description="控制 AI 仅在学员明确求助时给出超短提示，不因沉默主动抢话。",
        default=HINT_RULES,
    ),
    ConversationPromptSpec(
        key="wrap_rules",
        setting_key="conversation.prompt.wrap_rules",
        label="结束收尾规则 [Wrap-up]",
        group="rules",
        group_label="篇幅与对话规则",
        description="会话进入倒计时收尾阶段时的回顾与告别约束。",
        default=WRAP_RULES,
    ),
    ConversationPromptSpec(
        key="difficulty_beginner",
        setting_key="conversation.prompt.difficulty_beginner",
        label="难度适配：初级（A1–A2）",
        group="difficulty",
        group_label="难度等级适配",
        description="初级学员的用词、语速与句长限制。",
        default=DIFFICULTY_CONVERSATION_GUIDANCE["beginner"],
    ),
    ConversationPromptSpec(
        key="difficulty_intermediate",
        setting_key="conversation.prompt.difficulty_intermediate",
        label="难度适配：中级（B1–B2）",
        group="difficulty",
        group_label="难度等级适配",
        description="中级学员的用词、短语与句长限制。",
        default=DIFFICULTY_CONVERSATION_GUIDANCE["intermediate"],
    ),
    ConversationPromptSpec(
        key="difficulty_advanced",
        setting_key="conversation.prompt.difficulty_advanced",
        label="难度适配：高级（C1–C2）",
        group="difficulty",
        group_label="难度等级适配",
        description="高级学员的自然表达与句长限制。",
        default=DIFFICULTY_CONVERSATION_GUIDANCE["advanced"],
    ),
    ConversationPromptSpec(
        key="opening_free_beginner",
        setting_key="conversation.prompt.opening_free_beginner",
        label="自由对话开场白：初级",
        group="opening",
        group_label="开场白指令",
        description="自由对话连接建立后发给初级学员的第一句开场指导。",
        default=OPENING_BY_TIER["beginner"],
    ),
    ConversationPromptSpec(
        key="opening_free_intermediate",
        setting_key="conversation.prompt.opening_free_intermediate",
        label="自由对话开场白：中级",
        group="opening",
        group_label="开场白指令",
        description="自由对话连接建立后发给中级学员的第一句开场指导。",
        default=OPENING_BY_TIER["intermediate"],
    ),
    ConversationPromptSpec(
        key="opening_free_advanced",
        setting_key="conversation.prompt.opening_free_advanced",
        label="自由对话开场白：高级",
        group="opening",
        group_label="开场白指令",
        description="自由对话连接建立后发给高级学员的第一句开场指导。",
        default=OPENING_BY_TIER["advanced"],
    ),
    ConversationPromptSpec(
        key="opening_topic",
        setting_key="conversation.prompt.opening_topic",
        label="场景实战开场白模板",
        group="opening",
        group_label="开场白指令",
        description="场景实战连接建立后的开场指导模板，支持占位符 {theme_en} 和 {cefr}。",
        default=DEFAULT_TOPIC_OPENING_TEMPLATE,
        placeholders=("{theme_en}", "{cefr}"),
    ),
)

_SPEC_BY_KEY = {spec.key: spec for spec in CONVERSATION_PROMPT_SPECS}
_SETTING_KEYS = tuple(spec.setting_key for spec in CONVERSATION_PROMPT_SPECS)


def get_all_conversation_prompt_values(db) -> dict[str, tuple[str, bool]]:
    """Return {prompt_key: (effective_value, is_custom)} using at most one DB query."""
    if db is None:
        return {spec.key: (spec.default, False) for spec in CONVERSATION_PROMPT_SPECS}
    rows = dict(
        db.query(AppSetting.key, AppSetting.value)
        .filter(AppSetting.key.in_(_SETTING_KEYS))
        .all()
    )
    values: dict[str, tuple[str, bool]] = {}
    for spec in CONVERSATION_PROMPT_SPECS:
        raw = rows.get(spec.setting_key) or ""
        cleaned = raw.strip() if isinstance(raw, str) else ""
        values[spec.key] = (cleaned, True) if cleaned else (spec.default, False)
    return values


def get_conversation_prompt(db, key: str) -> tuple[str, bool]:
    """Return effective value and customization flag for one prompt key."""
    spec = _SPEC_BY_KEY.get(key)
    if spec is None:
        raise ValueError(f"不支持的提示词配置项：{key}")
    if db is None:
        return spec.default, False
    row = db.query(AppSetting.value).filter(AppSetting.key == spec.setting_key).first()
    raw = (row[0] if row else None) or ""
    cleaned = raw.strip() if isinstance(raw, str) else ""
    if cleaned:
        return cleaned, True
    return spec.default, False


def list_conversation_prompts(db) -> list[dict]:
    """Serialize all admin-editable voice conversation prompts in display order."""
    values = get_all_conversation_prompt_values(db)
    items: list[dict] = []
    for spec in CONVERSATION_PROMPT_SPECS:
        value, is_custom = values[spec.key]
        items.append({
            "key": spec.key,
            "label": spec.label,
            "group": spec.group,
            "group_label": spec.group_label,
            "description": spec.description,
            "placeholders": list(spec.placeholders),
            "value": value,
            "default": spec.default,
            "is_custom": is_custom,
        })
    return items


def save_conversation_prompts(db, updates: dict[str, Optional[str]]) -> list[dict]:
    """Atomically validate and persist one or more conversation prompt overrides."""
    if not isinstance(updates, dict) or not updates:
        raise ValueError("至少需要提交一项提示词修改")

    staged: list[tuple[ConversationPromptSpec, Optional[str]]] = []
    for key, raw in updates.items():
        spec = _SPEC_BY_KEY.get(key)
        if spec is None:
            raise ValueError(f"不支持的提示词配置项：{key}")
        if raw is not None and not isinstance(raw, str):
            raise ValueError(f"提示词内容必须是字符串：{key}")
        cleaned = (raw or "").strip()
        if len(cleaned) > MAX_CONVERSATION_PROMPT_CHARS:
            raise ValueError(f"提示词长度不能超过 {MAX_CONVERSATION_PROMPT_CHARS} 字符")
        staged.append((spec, cleaned or None))

    for spec, value in staged:
        set_setting(db, spec.setting_key, value)
    db.commit()
    return list_conversation_prompts(db)
