"""LLM client for generating quiz distractors / word enrichments.

Provider (base_url / api_key / model / temperature) 与 hard 干扰项提示词
支持后台管理页在 DB 里覆盖，env 只是兜底，详见 app/utils/provider.py。
"""

import asyncio
import json
import logging
import time
import httpx
from typing import Optional

logger = logging.getLogger(__name__)

HARD_DISTRACTOR_PROMPT_KEY = "prompt.hard_distractor"

# 进程内配置快照（DB 读一次，30s 复用，避免每次出题都查一遍 app_settings）
_CFG_TTL_SECONDS = 30.0
_cfg_cache: dict = {"ts": 0.0, "cfg": None, "hard_prompt": None}

_SHARED_CLIENT: Optional[httpx.AsyncClient] = None
_SEMAPHORE = asyncio.Semaphore(4)  # 并发过高会被供应商拒连（百炼实测），4 是可靠上限

# System prompt for generating near-synonym distractors
_SYSTEM_PROMPT = """你是一个英语学习助手。用户会给你一个英语短语和它的中文释义。
请生成3个与正确释义意思相近但不同的中文干扰项，用于选择题。

要求：
1. 每个干扰项2-6个汉字
2. 必须是常见、自然的中文表达
3. 与正确答案意思相近但不相同（让学生需要仔细区分）
4. 3个干扰项之间也要互不相同
5. 不要使用正确答案本身或其子串

直接返回JSON数组，不要任何其他文字。示例：
["促进", "阻碍", "导致"]"""

_USER_TEMPLATE = """短语：{phrase}
正确释义：{meaning}
请生成3个近义干扰项："""

# System prompt for generating similar English phrase distractors
_PHRASE_SYSTEM_PROMPT = """你是一个英语学习助手。用户会给你一个英语短语和它的中文释义。
请生成3个在形式或用法上容易混淆的英语短语干扰项，用于选择题。

要求：
1. 每个干扰项必须是真实的英语短语
2. 与正确短语在用词或结构上有相似之处（如共享某个单词）
3. 语义上与正确答案不同
4. 3个干扰项之间互不相同
5. 不要使用正确答案本身

直接返回JSON数组，不要任何其他文字。示例：
["break down", "break up", "break through"]"""

_PHRASE_USER_TEMPLATE = """短语：{phrase}
释义：{meaning}
请生成3个容易混淆的英语短语干扰项："""

_WORD_ENRICHMENT_SYSTEM_PROMPT = """你是一个英语学习助手。用户会给你一组英语单词、词性、中文释义和例句。
请为每个单词生成精简学习拓展，用于小程序单词卡片。

要求：
1. usage_note 用中文，最多35个汉字，说明常见用法或搭配
2. context_meanings 最多2条，每条包含 context、meaning、example
3. context 用中文短场景标签，如“电话沟通”“邮件表达”“酒店场景”；meaning 用中文，example 用英文短句
4. meaning 必须是与单词中文释义同风格的自然短语（如“冲泡咖啡或茶”），
   不得以「指」「指的是」开头——正确答案的释义风格不能和干扰项有明显差异
5. 不要编造冷僻含义，优先常见生活语境
6. 直接返回JSON对象，key为单词本身，不要任何其他文字

示例：
{
  "brew": {
    "usage_note": "常用于冲泡饮品，也可表示酝酿。",
    "context_meanings": [
      {"context": "饮品场景", "meaning": "冲泡咖啡或茶", "example": "She brews tea every morning."},
      {"context": "抽象表达", "meaning": "计划正在形成", "example": "A plan is brewing."}
    ]
  }
}"""

_WORD_ENRICHMENT_USER_TEMPLATE = """请补全这些单词的学习拓展：
{words_json}"""

_HARD_DISTRACTOR_SYSTEM_PROMPT = """你是一个英语学习测验出题助手。请为选择题生成3个“适中偏难”的干扰项。

要求：
1. 干扰项要和正确答案处在相同语义场景、词性、搭配或表达结构中，让学习者需要认真区分
2. 干扰项必须和正确答案不同，不能包含正确答案，也不能只是正确答案的同义复述
3. 如果 target_language 是 zh，只返回自然中文；如果是 en，只返回自然英文
4. 干扰项必须与正确答案同形态：正确答案是单个英文单词（meaning_to_word_choice / word_phonetic_choice），
   干扰项也必须是单个英文单词，禁止短语、禁止含空格；正确答案是英语短语（meaning_to_phrase_choice / phrase_fill_input），
   干扰项也必须是词数相近（±2词以内）的真实英语短语
5. word_phonetic_choice（音标题）的干扰项必须是发音或拼写易混的真实单词：音节数相近、
   元音相近或首音相近、长度相近；不要用一眼就能排除的完全不搭的词
6. 中文释义类干扰项要与正确答案长度相近（±4字内）、句式一致；不得以「指」「指的是」开头
7. 优先生成常见、真实、适合口语学习的选项，不要冷僻或明显无关
8. 直接返回JSON数组，不要解释，不要Markdown

示例：
["确认预订", "更改行程", "办理入住"]"""

_HARD_DISTRACTOR_USER_TEMPLATE = """题型：{question_type}
目标语言：{target_language}
题干：{prompt}
学习项：{item_text}
正确答案：{correct}
中文释义：{meaning}
词性：{part_of_speech}
例句：{example}
可参考但不要照抄的候选池：{candidates_json}

请生成3个有挑战但可区分的干扰项："""


def _get_client() -> httpx.AsyncClient:
    global _SHARED_CLIENT
    if _SHARED_CLIENT is None or _SHARED_CLIENT.is_closed:
        _SHARED_CLIENT = httpx.AsyncClient(
            timeout=httpx.Timeout(connect=5.0, read=8.0, write=5.0, pool=5.0),
            limits=httpx.Limits(max_connections=20, max_keepalive_connections=10),
        )
    return _SHARED_CLIENT


def _current_config() -> tuple[object, Optional[str]]:
    """(ProviderConfig, hard 干扰项提示词覆盖)；DB 不可用时回退 env-only。"""
    from app.utils.provider import resolve_provider, get_setting

    now = time.monotonic()
    if _cfg_cache["cfg"] is not None and now - _cfg_cache["ts"] < _CFG_TTL_SECONDS:
        return _cfg_cache["cfg"], _cfg_cache["hard_prompt"]

    cfg = None
    hard_prompt = None
    try:
        from app.database import SessionLocal
        db = SessionLocal()
        try:
            cfg = resolve_provider(db)
            raw = get_setting(db, HARD_DISTRACTOR_PROMPT_KEY)
            hard_prompt = (raw or "").strip() or None
        finally:
            db.close()
    except Exception as exc:  # noqa: BLE001 — DB 异常时退回 env 配置
        logger.warning("read provider settings from DB failed: %s", exc)
        cfg = resolve_provider(None)

    _cfg_cache.update(ts=now, cfg=cfg, hard_prompt=hard_prompt)
    return cfg, hard_prompt


def reset_config_cache() -> None:
    """后台保存配置后调用，立即生效。"""
    _cfg_cache.update(ts=0.0, cfg=None, hard_prompt=None)


async def _call_deepseek(
    system_prompt: str,
    user_message: str,
    max_tokens: int = 1200,
    read_timeout: float = 30.0,
) -> Optional[str]:
    """Rate-limited chat/completions call. Returns response content or None."""
    cfg, _ = _current_config()
    if not cfg.api_key:
        return None

    # 供应商对并发敏感（百炼 dashscope 并发超限会直接拒连）：失败后串行重试一次
    async with _SEMAPHORE:
        for attempt in (1, 2):
            try:
                client = _get_client()
                response = await client.post(
                    f"{cfg.base_url}/chat/completions",
                    headers={
                        "Authorization": f"Bearer {cfg.api_key}",
                        "Content-Type": "application/json",
                    },
                    json={
                        "model": cfg.model,
                        "messages": [
                            {"role": "system", "content": system_prompt},
                            {"role": "user", "content": user_message},
                        ],
                        "temperature": cfg.temperature,
                        "max_tokens": max_tokens,
                    },
                    timeout=httpx.Timeout(connect=5.0, read=read_timeout, write=5.0, pool=5.0),
                )

                if response.status_code != 200:
                    logger.warning("LLM API returned status %d: %s", response.status_code, response.text[:200])
                    return None

                data = response.json()
                return data["choices"][0]["message"]["content"].strip()

            except (httpx.TimeoutException, httpx.ConnectError) as e:
                logger.warning("LLM API connection error (attempt %d/2): %s: %s", attempt, type(e).__name__, e)
                if attempt == 1:
                    await asyncio.sleep(1.0)
                    continue
                return None
            except (KeyError, IndexError) as e:
                logger.warning("LLM API response parse error: %s", e)
                return None
            except Exception as e:  # noqa: BLE001 — 网关行为各异，任何异常都不能打断出题
                logger.warning("LLM API unexpected error: %s: %s", type(e).__name__, e)
                return None


def _parse_json_array(content: str, count: int) -> Optional[list[str]]:
    """Parse a JSON array from DeepSeek response content."""
    if content is None:
        return None
    try:
        if content.startswith("```"):
            content = content.split("\n", 1)[1] if "\n" in content else content[3:]
            if content.endswith("```"):
                content = content[:-3]
            content = content.strip()

        distractors = json.loads(content)

        if not isinstance(distractors, list) or len(distractors) < count:
            return None

        return [d.strip() for d in distractors if d.strip()][:count]

    except (json.JSONDecodeError, TypeError):
        return None


def _strip_json_fence(content: Optional[str]) -> Optional[str]:
    if content is None:
        return None
    content = content.strip()
    if content.startswith("```"):
        content = content.split("\n", 1)[1] if "\n" in content else content[3:]
        if content.endswith("```"):
            content = content[:-3]
        content = content.strip()
    return content


def _trim_word_enrichment(entry) -> Optional[dict]:
    if not isinstance(entry, dict):
        return None

    usage_note = str(entry.get("usage_note") or "").strip()
    contexts = []
    for item in entry.get("context_meanings") or []:
        if not isinstance(item, dict):
            continue
        context = str(item.get("context") or "").strip()
        meaning = str(item.get("meaning") or "").strip()
        example = str(item.get("example") or "").strip()
        if not context or not meaning:
            continue
        normalized = {"context": context[:40], "meaning": meaning[:80]}
        if example:
            normalized["example"] = example[:120]
        contexts.append(normalized)
        if len(contexts) >= 2:
            break

    if not usage_note and not contexts:
        return None
    return {
        "usage_note": usage_note[:80] if usage_note else None,
        "context_meanings": contexts,
    }


def _parse_word_enrichments(content: Optional[str], words: list[str]) -> dict[str, dict]:
    content = _strip_json_fence(content)
    if content is None:
        return {}
    try:
        parsed = json.loads(content)
    except (json.JSONDecodeError, TypeError):
        return {}
    if not isinstance(parsed, dict):
        return {}

    allowed = {word.strip().lower(): word for word in words if word}
    results = {}
    for raw_word, entry in parsed.items():
        key = str(raw_word or "").strip().lower()
        canonical = allowed.get(key)
        if not canonical:
            continue
        normalized = _trim_word_enrichment(entry)
        if normalized:
            results[canonical] = normalized
    return results


async def generate_distractors(phrase: str, meaning: str, count: int = 3) -> Optional[list[str]]:
    """Generate near-synonym distractors for a phrase meaning using DeepSeek."""
    content = await _call_deepseek(
        _SYSTEM_PROMPT,
        _USER_TEMPLATE.format(phrase=phrase, meaning=meaning),
    )
    raw = _parse_json_array(content, count)
    if raw is None:
        return None
    return [d for d in raw if d != meaning.strip()][:count]


async def generate_phrase_distractors(phrase: str, meaning: str, count: int = 3) -> Optional[list[str]]:
    """Generate similar English phrase distractors for meaning-to-phrase questions."""
    content = await _call_deepseek(
        _PHRASE_SYSTEM_PROMPT,
        _PHRASE_USER_TEMPLATE.format(phrase=phrase, meaning=meaning),
    )
    raw = _parse_json_array(content, count)
    if raw is None:
        return None
    return [d for d in raw if d.lower() != phrase.strip().lower()][:count]


async def generate_hard_distractors(
    *,
    question_type: str,
    correct: str,
    target_language: str = "auto",
    prompt: str = "",
    item_text: str = "",
    meaning: str = "",
    part_of_speech: str = "",
    example: str = "",
    candidates: list[str] = None,
    count: int = 3,
) -> Optional[list[str]]:
    """Generate moderately challenging distractors for learn and quiz flows."""
    _, prompt_override = _current_config()
    content = await _call_deepseek(
        prompt_override or _HARD_DISTRACTOR_SYSTEM_PROMPT,
        _HARD_DISTRACTOR_USER_TEMPLATE.format(
            question_type=question_type,
            target_language=target_language,
            prompt=prompt,
            item_text=item_text,
            correct=correct,
            meaning=meaning,
            part_of_speech=part_of_speech,
            example=example,
            candidates_json=json.dumps((candidates or [])[:20], ensure_ascii=False),
        ),
        max_tokens=1200,  # 推理模型思考过程会占用预算，220 实测导致正文为空
        read_timeout=30.0,
    )
    return _parse_json_array(content, count)


async def generate_word_enrichments(words: list[dict]) -> dict[str, dict]:
    """Generate compact usage/context notes for a batch of words."""
    if not words:
        return {}

    payload = []
    word_names = []
    for word in words[:20]:
        name = str(word.get("word") or "").strip()
        if not name:
            continue
        word_names.append(name)
        payload.append({
            "word": name,
            "part_of_speech": word.get("part_of_speech") or "",
            "meaning": word.get("meaning") or "",
            "example": word.get("example") or "",
        })

    if not payload:
        return {}

    content = await _call_deepseek(
        _WORD_ENRICHMENT_SYSTEM_PROMPT,
        _WORD_ENRICHMENT_USER_TEMPLATE.format(
            words_json=json.dumps(payload, ensure_ascii=False)
        ),
        max_tokens=3200,
        read_timeout=30.0,
    )
    return _parse_word_enrichments(content, word_names)
