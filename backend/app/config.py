"""Application configuration."""
from pydantic_settings import BaseSettings
from functools import lru_cache
import os


class Settings(BaseSettings):
    # App
    APP_NAME: str = "EasySpeak API"
    APP_VERSION: str = "0.29.18"
    DEBUG: bool = True

    # Database (PostgreSQL required, configure in .env)
    DATABASE_URL: str

    # Admin API Key (for content import from Hermes)
    ADMIN_API_KEY: str = "change-me-in-production"

    # WeChat Mini Program
    WECHAT_APP_ID: str = ""
    WECHAT_APP_SECRET: str = ""

    # Web/PWA access-code login (personal use). Empty WEB_ACCESS_CODE disables the endpoint.
    WEB_ACCESS_CODE: str = ""
    WEB_USER_OPENID: str = "web_owner"

    # 手机号短信登录（阿里云号码认证服务，同 forjing saas）。三项留空 = 通道未配置，
    # DEBUG 时回退本地验证码；OTP_MASTER_CODE 万能码只放行已注册账号。
    ALIYUN_PNS_KEY_ID: str = ""
    ALIYUN_PNS_KEY_SECRET: str = ""
    ALIYUN_PNS_SIGN_NAME: str = ""
    OTP_DEV_ALLOW: bool = False
    OTP_MASTER_CODE: str = ""
    # 审核专用测试账号：固定手机号 + 固定 6 位验证码（仅放行该单号，不解锁其他用户）
    REVIEW_TEST_PHONE: str = ""
    REVIEW_TEST_CODE: str = ""

    # 邮箱验证码登录/注册（SMTP，适配 163 / 126 / QQ / Gmail；复用 EasyStock 配置习惯）
    SMTP_HOST: str = ""
    SMTP_PORT: int = 465
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_USE_SSL: bool = True
    SMTP_FROM_NAME: str = "EasySpeak"

    # JWT
    JWT_SECRET_KEY: str = "change-me-in-production"
    JWT_ALGORITHM: str = "HS256"
    JWT_EXPIRE_MINUTES: int = 60 * 24 * 30  # 30 days

    # Obsidian data path (for importing historical data)
    OBSIDIAN_DATA_PATH: str = os.path.expanduser(
        "~/Documents/obsidianFiles/koenigsegg/英语口语"
    )

    # DeepSeek API (for generating quiz distractors)
    DEEPSEEK_API_KEY: str = ""
    DEEPSEEK_API_URL: str = "https://api.deepseek.com/v1"

    # Fish Audio TTS（发音主源；FISH_API_KEY 留空则直接走有道/百度兜底链路）
    # 分流规则（见 routers/tts.py）：单个词走有道词典源（重音标准），
    # 短语/例句走 Fish 合成。model 放请求头而非 body（官方 API 约定）；
    # type 1/2 映射到两个音色。
    # FISH_PROXY：api.fish.audio 在国内服务器上被 DNS 污染 + SNI 阻断，
    # 需经本机代理（如 mihomo 的 http://host.docker.internal:7890）中转；留空 = 直连
    #
    # 语气预留（默认关闭，免费模型 s2.1-pro-free 直接用官方默认参数）：
    # 充值后可把 FISH_SENTENCE_MODEL 切到 drama-3，配合 FISH_DIRECTION 用自然语言
    # 导演语气（如 "warm and friendly"）；方向标记仅 drama-3 语义（s2.1 会把方括号
    # 念出来，故只在 drama-3 时注入）。FISH_TEMPERATURE：0 = 不传（官方默认 0.7）
    FISH_API_KEY: str = ""
    FISH_TTS_URL: str = "https://api.fish.audio/v1/tts"
    FISH_MODEL: str = "s2.1-pro-free"
    FISH_VOICE_TYPE1: str = ""  # type=1 音色 reference_id
    FISH_VOICE_TYPE2: str = ""  # type=2 音色 reference_id
    FISH_PROXY: str = ""
    FISH_SENTENCE_MODEL: str = ""  # 合成模型；空 = FISH_MODEL
    FISH_TEMPERATURE: float = 0.0  # >0 生效（如 0.8 更活），0 = 官方默认
    FISH_DIRECTION: str = ""  # drama-3 语气方向，如 "warm and friendly"

    # Fish Audio Agents（实时全双工；与上方 TTS 配置和额度相互独立）
    FISH_AGENT_ID: str = ""
    FISH_AGENT_API_BASE: str = "https://api.fish.audio"
    FISH_AGENT_ENGINE: str = "live3"

    # 每日内容生成（OpenAI 兼容 chat/completions；后台 AI 设置的 DB 配置优先于这些 env）
    GLM_API_KEY: str = ""
    GLM_API_BASE: str = "https://open.bigmodel.cn/api/paas/v4"
    GLM_MODEL: str = "glm-4.7"

    # 主题配图（OpenAI 兼容 images/generations；后台 AI 设置的 DB 配置优先于这些 env；
    # base_url/api_key 留空 = 继承上方文本模型的配置。付费操作，IMAGE_ENABLED 默认关闭）
    IMAGE_API_BASE: str = ""
    IMAGE_API_KEY: str = ""
    IMAGE_MODEL: str = "wan2.7-image-pro"
    IMAGE_SIZE: str = ""  # 空 = 不传 size，用模型默认分辨率
    IMAGE_ENABLED: bool = False
    DAILY_IMAGE_DIR: str = "data/daily-images"

    # 本地离线 ECDICT 词典 SQLite 路径（由 backend/scripts/build_ecdict.py 从开源 skywind3000/ECDICT 生成；
    # 文件存在时优先离线查词，未命中再回退本地课程词库与有道代理；留空或文件不存在时自动跳过）
    ECDICT_DB_PATH: str = "data/dict/ecdict.sqlite"

    # 阿里云 OSS（可选；四项都填了图片就存 OSS，留空存本地 DAILY_IMAGE_DIR）。
    # 复用 forjing 项目的私有桶（RAM 子账号仅授该桶 Put/Get/Delete），独立 easyspeak/ 前缀。
    OSS_BUCKET: str = ""
    OSS_ENDPOINT: str = ""  # 如 oss-cn-shenzhen.aliyuncs.com（不带 bucket 前缀、不带 https://）
    OSS_ACCESS_KEY_ID: str = ""
    OSS_ACCESS_KEY_SECRET: str = ""

    # ElevenLabs Conversational AI
    QWEN_REALTIME_API_KEY: str = ""
    QWEN_REALTIME_WORKSPACE_ID: str = ""
    QWEN_REALTIME_MODEL: str = "qwen3.8-omni-flash-realtime"
    QWEN_REALTIME_REGION: str = "cn-beijing"
    # Exact web/WebView origins, comma separated; never use wildcard admission.
    CONVERSATION_ALLOWED_ORIGINS: str = "http://localhost:5173,http://127.0.0.1:5173,capacitor://localhost,https://localhost"
    ELEVENLABS_API_KEY: str = ""
    ELEVENLABS_AGENT_ID: str = ""
    ELEVENLABS_API_BASE: str = "https://api.elevenlabs.io"
    ELEVENLABS_PROXY: str = ""  # 可选 HTTP/HTTPS 代理；国内服务器可直连时留空

    # Gemini Live API（Google AI Studio API Key + Ultra/Developer Program Credit；经后端中继）
    GEMINI_API_KEY: str = ""
    GEMINI_LIVE_MODEL: str = "gemini-live-1"
    GEMINI_LIVE_VOICE: str = "Aoede"
    GEMINI_LIVE_API_VERSION: str = "v1beta"
    GEMINI_LIVE_THINKING_LEVEL: str = "minimal"  # minimal | low | medium | high；留空省略 thinkingConfig
    GEMINI_DUPLEX_MODEL: str = "gemini-live-duplex-1"
    GEMINI_DUPLEX_VOICE: str = "Fola"
    GEMINI_DUPLEX_LANGUAGE: str = "en-US"
    GEMINI_DUPLEX_API_VERSION: str = "v1beta"
    GEMINI_DUPLEX_THINKING_LEVEL: str = "low"  # low | medium | high；留空省略 thinking_level（gemini-live-duplex-1 不支持 minimal）
    GEMINI_PROXY: str = ""  # 可选 HTTP/HTTPS 代理（如 http://host.docker.internal:7890），同时用于 Gemini Live 与官方 Gemini 模型供应商；留空直连

    # 情景翻译口语练习（独立于实时对话；STT 与示范音固定使用 ElevenLabs）
    SPEAKING_ENABLED: bool = False
    ELEVENLABS_STT_MODEL: str = "scribe_v3"
    ELEVENLABS_TTS_MODEL: str = "eleven_multilingual_v2"
    ELEVENLABS_TTS_VOICE_ID: str = ""
    SPEAKING_MAX_AUDIO_SECONDS: int = 30

    # 例句/短语 TTS 分层策略（ElevenLabs Bella/Alice；单词仍走有道词典源）：
    # fixed = 课程/训练营固定内容（最高质 eleven_v4 + L1/L2 持久化缓存）
    # dynamic = AI 复盘/角色扮演/即时反馈（低延迟 eleven_v4_turbo + 同音色缓存）
    ELEVENLABS_TTS_ENABLED: bool = True
    ELEVENLABS_TTS_FIXED_MODEL: str = "eleven_v4"
    ELEVENLABS_TTS_DYNAMIC_MODEL: str = "eleven_v4_turbo"
    ELEVENLABS_TTS_VOICE_US: str = "hpp4J3VqNfWAUOO0d1Us"  # Bella
    ELEVENLABS_TTS_VOICE_UK: str = "Xb7hH8MSUJpSbSDYk0k2"  # Alice
    TTS_CACHE_DIR: str = "data/tts-cache"
    TTS_PREWARM_ON_PUBLISH: bool = False

    # 对话额度（内测赠送分钟数可被 DB 设置 conversation_gift_minutes 覆盖；
    # 开话门槛：余额低于该秒数时 token 端点返回 402 quota_exhausted）
    CONVERSATION_GIFT_MINUTES: int = 15
    CONVERSATION_MIN_START_SECONDS: int = 60

    # Apple Push Notification service (iOS direct APNs via HTTP/2 + .p8 Token Key)
    APNS_KEY_ID: str = ""
    APNS_TEAM_ID: str = ""
    APNS_BUNDLE_ID: str = "xyz.amazingzz.easyspeak"
    APNS_PRIVATE_KEY: str = ""
    APNS_PRIVATE_KEY_PATH: str = ""
    APNS_USE_SANDBOX: bool = False

    # Bark 管理员运营通知（新用户注册 / 每日打卡完成；后台「Bark 通知」DB 配置优先于这些 env）
    BARK_URL: str = ""
    BARK_ENABLED: bool = False
    BARK_NOTIFY_REGISTER: bool = True
    BARK_NOTIFY_CHECKIN: bool = True
    BARK_GROUP: str = "EasySpeak"
    BARK_PROXY: str = ""

    class Config:
        env_file = ".env"
        env_file_encoding = "utf-8"


@lru_cache()
def get_settings() -> Settings:
    return Settings()
