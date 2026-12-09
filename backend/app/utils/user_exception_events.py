"""Stable user-exception taxonomy and safe server-side classification."""
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Optional
from uuid import uuid4

from app.utils.user_identity import UserIdentitySnapshot


@dataclass(frozen=True)
class ExceptionDefinition:
    code: str
    module: str
    kind: str
    severity: str
    reason: str


@dataclass(frozen=True)
class UserExceptionEvent:
    event_id: str
    occurred_at: datetime
    identity: UserIdentitySnapshot
    source: str
    definition: ExceptionDefinition
    request_id: Optional[str] = None
    session_id: Optional[str] = None
    method: Optional[str] = None
    route: Optional[str] = None
    status_code: Optional[int] = None
    app_version: Optional[str] = None
    client_build: Optional[str] = None
    metadata: Optional[dict[str, Any]] = None


BROWSER_EVENTS: dict[str, ExceptionDefinition] = {
    "browser.microphone.permission_denied": ExceptionDefinition(
        "browser.microphone.permission_denied", "audio", "system", "warning", "麦克风权限被拒绝",
    ),
    "browser.microphone.not_found": ExceptionDefinition(
        "browser.microphone.not_found", "audio", "system", "error", "未找到可用的麦克风",
    ),
    "browser.microphone.unavailable": ExceptionDefinition(
        "browser.microphone.unavailable", "audio", "system", "error", "麦克风无法启动",
    ),
    "browser.audio.context_failed": ExceptionDefinition(
        "browser.audio.context_failed", "audio", "system", "error", "浏览器音频上下文启动失败",
    ),
    "browser.audio.worklet_failed": ExceptionDefinition(
        "browser.audio.worklet_failed", "audio", "system", "error", "浏览器音频采集模块加载失败",
    ),
    "browser.audio.playback_blocked": ExceptionDefinition(
        "browser.audio.playback_blocked", "audio", "system", "warning", "浏览器阻止了音频播放",
    ),
    "browser.audio.playback_failed": ExceptionDefinition(
        "browser.audio.playback_failed", "audio", "system", "warning", "浏览器音频播放失败",
    ),
    "browser.audio.prefetch_failed": ExceptionDefinition(
        "browser.audio.prefetch_failed", "audio", "system", "warning", "发音预取网络失败",
    ),
    "browser.audio.device_muted": ExceptionDefinition(
        "browser.audio.device_muted", "audio", "system", "info", "设备处于静音模式，发音或音效被静音",
    ),
    "browser.learn.session_load_failed": ExceptionDefinition(
        "browser.learn.session_load_failed", "learn", "system", "warning", "学习内容加载失败",
    ),
    "browser.learn.report_save_failed": ExceptionDefinition(
        "browser.learn.report_save_failed", "learn", "system", "error", "学习结果保存失败",
    ),
    "browser.learn.draft_sync_failed": ExceptionDefinition(
        "browser.learn.draft_sync_failed", "learn", "system", "warning", "学习进度同步失败",
    ),
    "browser.websocket.connect_failed": ExceptionDefinition(
        "browser.websocket.connect_failed", "conversation", "system", "error", "实时对话 WebSocket 建连失败",
    ),
    "browser.websocket.runtime_error": ExceptionDefinition(
        "browser.websocket.runtime_error", "conversation", "system", "error", "实时对话 WebSocket 运行中断",
    ),
    "browser.qwen.input_overload": ExceptionDefinition(
        "browser.qwen.input_overload", "conversation", "system", "error", "Qwen 浏览器音频输入拥塞",
    ),
    "browser.qwen.output_overload": ExceptionDefinition(
        "browser.qwen.output_overload", "conversation", "system", "error", "Qwen 浏览器音频输出拥塞",
    ),
    "browser.qwen.invalid_message": ExceptionDefinition(
        "browser.qwen.invalid_message", "conversation", "system", "error", "Qwen 浏览器收到非法消息",
    ),
    "browser.gemini.input_overload": ExceptionDefinition(
        "browser.gemini.input_overload", "conversation", "system", "error", "Gemini 浏览器音频输入拥塞",
    ),
    "browser.gemini.output_overload": ExceptionDefinition(
        "browser.gemini.output_overload", "conversation", "system", "error", "Gemini 浏览器音频输出拥塞",
    ),
    "browser.gemini.invalid_message": ExceptionDefinition(
        "browser.gemini.invalid_message", "conversation", "system", "error", "Gemini 浏览器收到非法消息",
    ),
    "browser.elevenlabs.sdk_error": ExceptionDefinition(
        "browser.elevenlabs.sdk_error", "conversation", "system", "error", "ElevenLabs SDK 连接失败",
    ),
    "browser.fish_audio.sdk_error": ExceptionDefinition(
        "browser.fish_audio.sdk_error", "conversation", "system", "error", "Fish Audio SDK 连接失败",
    ),
    "browser.page.unhandled_exception": ExceptionDefinition(
        "browser.page.unhandled_exception", "page", "system", "error", "页面发生未捕获异常",
    ),
    "browser.page.unhandled_rejection": ExceptionDefinition(
        "browser.page.unhandled_rejection", "page", "system", "error", "页面发生未处理 Promise 异常",
    ),
    "browser.pwa.update_failed": ExceptionDefinition(
        "browser.pwa.update_failed", "pwa", "system", "warning", "PWA 更新失败",
    ),
}


QWEN_EVENTS: dict[str, ExceptionDefinition] = {
    "invalid_upstream_frame": ExceptionDefinition(
        "qwen.relay.invalid_upstream_frame", "conversation", "system", "error", "Qwen 上游帧非法",
    ),
    "invalid_upstream_event": ExceptionDefinition(
        "qwen.relay.invalid_upstream_event", "conversation", "system", "error", "Qwen 上游事件非法",
    ),
    "invalid_admission": ExceptionDefinition(
        "qwen.relay.invalid_admission", "conversation", "system", "error", "Qwen 中继鉴权或准入失败",
    ),
    "output_overload": ExceptionDefinition(
        "qwen.relay.output_overload", "conversation", "system", "error", "Qwen 中继输出拥塞",
    ),
    "invalid_pcm_frame": ExceptionDefinition(
        "qwen.relay.invalid_pcm_frame", "conversation", "system", "error", "Qwen 中继收到非法音频帧",
    ),
    "input_overload": ExceptionDefinition(
        "qwen.relay.input_overload", "conversation", "system", "error", "Qwen 中继输入拥塞",
    ),
    "control_overload": ExceptionDefinition(
        "qwen.relay.control_overload", "conversation", "system", "error", "Qwen 中继控制消息过载",
    ),
    "invalid_control": ExceptionDefinition(
        "qwen.relay.invalid_control", "conversation", "system", "error", "Qwen 中继控制消息非法",
    ),
    "invalid_playback_position": ExceptionDefinition(
        "qwen.relay.invalid_playback_position", "conversation", "system", "error", "Qwen 播放位置非法",
    ),
    "unsupported_control": ExceptionDefinition(
        "qwen.relay.unsupported_control", "conversation", "system", "error", "Qwen 中继收到不支持的控制消息",
    ),
    "upstream_initialization_rejected": ExceptionDefinition(
        "qwen.relay.upstream_initialization_rejected", "conversation", "system", "error", "Qwen 上游拒绝初始化",
    ),
    "session_stopped_during_initialization": ExceptionDefinition(
        "qwen.relay.session_stopped_during_initialization", "conversation", "business", "warning", "Qwen 初始化期间会话被停止",
    ),
    "invalid_response_identity": ExceptionDefinition(
        "qwen.relay.invalid_response_identity", "conversation", "system", "error", "Qwen 响应标识非法",
    ),
    "too_many_responses": ExceptionDefinition(
        "qwen.relay.too_many_responses", "conversation", "system", "error", "Qwen 响应数量超过上限",
    ),
    "usage_overload": ExceptionDefinition(
        "qwen.relay.usage_overload", "conversation", "system", "error", "Qwen 用量记录超过上限",
    ),
    "invalid_output_pcm": ExceptionDefinition(
        "qwen.relay.invalid_output_pcm", "conversation", "system", "error", "Qwen 输出音频非法",
    ),
    "invalid_transcript_identity": ExceptionDefinition(
        "qwen.relay.invalid_transcript_identity", "conversation", "system", "error", "Qwen 转写标识非法",
    ),
    "transcript_overload": ExceptionDefinition(
        "qwen.relay.transcript_overload", "conversation", "system", "error", "Qwen 转写超过上限",
    ),
    "upstream_rejected_session": ExceptionDefinition(
        "qwen.relay.upstream_rejected_session", "conversation", "system", "error", "Qwen 上游拒绝当前会话",
    ),
    "readiness_timeout": ExceptionDefinition(
        "qwen.relay.readiness_timeout", "conversation", "system", "error", "Qwen 会话就绪超时",
    ),
    "upstream_transport_error": ExceptionDefinition(
        "qwen.relay.upstream_transport_error", "conversation", "system", "error", "Qwen 上游传输中断",
    ),
    "unclassified_protocol_error": ExceptionDefinition(
        "qwen.relay.unclassified_protocol_error", "conversation", "system", "error", "Qwen 中继发生未分类异常",
    ),
    "settlement_failed": ExceptionDefinition(
        "qwen.relay.settlement_failed", "conversation", "system", "error", "Qwen 会话结束结算失败",
    ),
}

GEMINI_EVENTS: dict[str, ExceptionDefinition] = {
    "invalid_upstream_frame": ExceptionDefinition(
        "gemini.relay.invalid_upstream_frame", "conversation", "system", "error", "Gemini 上游帧非法",
    ),
    "invalid_upstream_event": ExceptionDefinition(
        "gemini.relay.invalid_upstream_event", "conversation", "system", "error", "Gemini 上游事件非法",
    ),
    "invalid_admission": ExceptionDefinition(
        "gemini.relay.invalid_admission", "conversation", "system", "error", "Gemini 中继鉴权或准入失败",
    ),
    "output_overload": ExceptionDefinition(
        "gemini.relay.output_overload", "conversation", "system", "error", "Gemini 中继输出拥塞",
    ),
    "invalid_pcm_frame": ExceptionDefinition(
        "gemini.relay.invalid_pcm_frame", "conversation", "system", "error", "Gemini 中继收到非法音频帧",
    ),
    "input_overload": ExceptionDefinition(
        "gemini.relay.input_overload", "conversation", "system", "error", "Gemini 中继输入拥塞",
    ),
    "control_overload": ExceptionDefinition(
        "gemini.relay.control_overload", "conversation", "system", "error", "Gemini 中继控制消息过载",
    ),
    "invalid_control": ExceptionDefinition(
        "gemini.relay.invalid_control", "conversation", "system", "error", "Gemini 中继控制消息非法",
    ),
    "invalid_playback_position": ExceptionDefinition(
        "gemini.relay.invalid_playback_position", "conversation", "system", "error", "Gemini 播放位置非法",
    ),
    "unsupported_control": ExceptionDefinition(
        "gemini.relay.unsupported_control", "conversation", "system", "error", "Gemini 中继收到不支持的控制消息",
    ),
    "upstream_initialization_rejected": ExceptionDefinition(
        "gemini.relay.upstream_initialization_rejected", "conversation", "system", "error", "Gemini 上游拒绝初始化",
    ),
    "session_stopped_during_initialization": ExceptionDefinition(
        "gemini.relay.session_stopped_during_initialization", "conversation", "business", "warning", "Gemini 初始化期间会话被停止",
    ),
    "invalid_response_identity": ExceptionDefinition(
        "gemini.relay.invalid_response_identity", "conversation", "system", "error", "Gemini 响应标识非法",
    ),
    "too_many_responses": ExceptionDefinition(
        "gemini.relay.too_many_responses", "conversation", "system", "error", "Gemini 响应数量超过上限",
    ),
    "usage_overload": ExceptionDefinition(
        "gemini.relay.usage_overload", "conversation", "system", "error", "Gemini 用量记录超过上限",
    ),
    "invalid_output_pcm": ExceptionDefinition(
        "gemini.relay.invalid_output_pcm", "conversation", "system", "error", "Gemini 输出音频非法",
    ),
    "invalid_transcript_identity": ExceptionDefinition(
        "gemini.relay.invalid_transcript_identity", "conversation", "system", "error", "Gemini 转写标识非法",
    ),
    "transcript_overload": ExceptionDefinition(
        "gemini.relay.transcript_overload", "conversation", "system", "error", "Gemini 转写超过上限",
    ),
    "upstream_rejected_session": ExceptionDefinition(
        "gemini.relay.upstream_rejected_session", "conversation", "system", "error", "Gemini 上游拒绝当前会话",
    ),
    "readiness_timeout": ExceptionDefinition(
        "gemini.relay.readiness_timeout", "conversation", "system", "error", "Gemini 会话就绪超时",
    ),
    "upstream_transport_error": ExceptionDefinition(
        "gemini.relay.upstream_transport_error", "conversation", "system", "error", "Gemini 上游传输中断",
    ),
    "unclassified_protocol_error": ExceptionDefinition(
        "gemini.relay.unclassified_protocol_error", "conversation", "system", "error", "Gemini 中继发生未分类异常",
    ),
    "settlement_failed": ExceptionDefinition(
        "gemini.relay.settlement_failed", "conversation", "system", "error", "Gemini 会话结束结算失败",
    ),
}


_RELAY_MESSAGES = {
    "Invalid upstream frame": "invalid_upstream_frame",
    "Invalid upstream event": "invalid_upstream_event",
    "Invalid admission": "invalid_admission",
    "Output overload": "output_overload",
    "Invalid PCM frame": "invalid_pcm_frame",
    "Input overload": "input_overload",
    "Control overload": "control_overload",
    "Invalid control": "invalid_control",
    "Invalid playback position": "invalid_playback_position",
    "Unsupported control": "unsupported_control",
    "Upstream initialization rejected": "upstream_initialization_rejected",
    "Session stopped during initialization": "session_stopped_during_initialization",
    "Invalid response identity": "invalid_response_identity",
    "Too many responses": "too_many_responses",
    "Usage overload": "usage_overload",
    "Invalid output PCM": "invalid_output_pcm",
    "Invalid transcript identity": "invalid_transcript_identity",
    "Transcript overload": "transcript_overload",
    "Upstream rejected session": "upstream_rejected_session",
    "Readiness timeout": "readiness_timeout",
    "Settlement failed": "settlement_failed",
}


SERVER_REASONS = {
    "server.request.invalid_input": "请求参数校验未通过",
    "server.request.unauthorized": "用户身份无效或已过期",
    "server.request.forbidden": "用户无权执行该操作",
    "server.request.not_found": "请求的资源不存在",
    "server.request.conflict": "当前业务状态与请求冲突",
    "server.request.rate_limited": "请求触发频率限制",
    "server.request.payment_required": "额度或付费状态不满足请求",
    "server.request.service_unavailable": "服务暂时不可用",
    "server.request.unhandled_exception": "服务端发生未捕获异常",
    "auth.sms.invalid_code": "短信验证码错误或已过期",
    "auth.sms.invalid_phone": "短信手机号格式不正确",
    "auth.sms.send_failed": "短信验证码发送失败",
    "auth.access_code.invalid": "访问码不正确",
    "quota.exhausted": "AI 语音剩余额度不足",
    "quota.redeem.invalid_code": "兑换码无效或不可用",
    "conversation.provider.not_configured": "实时对话供应商尚未配置完成",
    "conversation.upstream.setup_failed": "实时对话供应商建连失败",
    "conversation.bootstrap.invalid_state": "当前对话状态不允许启动新会话",
    "tts.upstream.failed": "发音合成服务失败",
    "dict.lookup.not_found": "词典未收录该词",
    "dict.lookup.upstream_failed": "词典服务暂时不可用",
}


_ROUTE_OVERRIDES: dict[tuple[str, str, int], tuple[str, str, str]] = {
    ("POST", "/api/v1/auth/sms/send", 400): ("auth.sms.invalid_phone", "auth", "business"),
    ("POST", "/api/v1/auth/sms/send", 429): ("server.request.rate_limited", "auth", "business"),
    ("POST", "/api/v1/auth/sms/send", 503): ("auth.sms.send_failed", "auth", "system"),
    ("POST", "/api/v1/auth/sms/login", 400): ("auth.sms.invalid_phone", "auth", "business"),
    ("POST", "/api/v1/auth/sms/login", 401): ("auth.sms.invalid_code", "auth", "business"),
    ("POST", "/api/v1/auth/web-login", 401): ("auth.access_code.invalid", "auth", "business"),
    ("POST", "/api/v1/quota/redeem", 400): ("quota.redeem.invalid_code", "quota", "business"),
    ("POST", "/api/v1/conversation/sessions", 409): ("conversation.bootstrap.invalid_state", "conversation", "business"),
    ("POST", "/api/v1/conversation/sessions", 502): ("conversation.upstream.setup_failed", "conversation", "system"),
    ("POST", "/api/v1/conversation/sessions", 503): ("conversation.provider.not_configured", "conversation", "system"),
    ("GET", "/api/v1/conversation/token", 502): ("conversation.upstream.setup_failed", "conversation", "system"),
    ("GET", "/api/v1/conversation/token", 503): ("conversation.provider.not_configured", "conversation", "system"),
    ("GET", "/api/v1/tts", 502): ("tts.upstream.failed", "tts", "system"),
    ("GET", "/api/v1/dict/lookup", 404): ("dict.lookup.not_found", "dict", "business"),
    ("GET", "/api/v1/dict/lookup", 502): ("dict.lookup.upstream_failed", "dict", "system"),
}


def browser_definition(code: str) -> Optional[ExceptionDefinition]:
    return BROWSER_EVENTS.get(code)


def qwen_definition(message: str, *, transport_error: bool = False) -> ExceptionDefinition:
    if transport_error:
        return QWEN_EVENTS["upstream_transport_error"]
    key = _RELAY_MESSAGES.get(message, "unclassified_protocol_error")
    return QWEN_EVENTS[key]


def gemini_definition(message: str, *, transport_error: bool = False) -> ExceptionDefinition:
    if transport_error:
        return GEMINI_EVENTS["upstream_transport_error"]
    key = _RELAY_MESSAGES.get(message, "unclassified_protocol_error")
    return GEMINI_EVENTS[key]


def generic_definition(code: str, module: str, kind: str, severity: str) -> ExceptionDefinition:
    return ExceptionDefinition(
        code,
        module,
        kind,
        severity,
        SERVER_REASONS.get(code, "用户请求发生异常"),
    )


def module_from_route(route: str) -> str:
    parts = [part for part in route.split("/") if part]
    if "api" in parts and "v1" in parts:
        index = parts.index("v1")
        if index + 1 < len(parts):
            module = parts[index + 1]
            return "dict" if module == "dict" else module
    return "api"


def classify_http_failure(method: str, route: str, status: int) -> ExceptionDefinition:
    method = method.upper()
    override = _ROUTE_OVERRIDES.get((method, route, status))
    if override:
        code, module, kind = override
        severity = "info" if kind == "business" and status != 429 else (
            "warning" if kind == "business" else "error"
        )
        return generic_definition(code, module, kind, severity)

    module = module_from_route(route)
    if status == 402:
        return generic_definition("quota.exhausted", "quota", "business", "info")
    if status == 400 or status == 422:
        return generic_definition("server.request.invalid_input", module, "business", "info")
    if status == 401:
        return generic_definition("server.request.unauthorized", module, "business", "info")
    if status == 403:
        return generic_definition("server.request.forbidden", module, "business", "info")
    if status == 404:
        return generic_definition("server.request.not_found", module, "business", "info")
    if status == 409:
        return generic_definition("server.request.conflict", module, "business", "info")
    if status == 429:
        return generic_definition("server.request.rate_limited", module, "business", "warning")
    if status >= 500:
        return generic_definition("server.request.service_unavailable", module, "system", "error")
    return generic_definition("server.request.invalid_input", module, "business", "info")


def unhandled_definition(module: str) -> ExceptionDefinition:
    return generic_definition(
        "server.request.unhandled_exception", module, "system", "error",
    )


def new_event_id() -> str:
    return str(uuid4())


def sanitize_route(value: str) -> str:
    return (value or "/")[:240].split("?", 1)[0].split("#", 1)[0]


_METADATA_KEYS = {
    "phase", "provider", "provider_model", "provider_region", "stage",
    "audio_kind", "api_status", "websocket_state", "response_count",
    "usage_complete", "platform", "trigger", "source_kind", "frames",
    "error_name", "online", "connection_type", "device_muted", "audio_ctx_state",
    "visibility", "native_platform", "client_version", "sfx_name",
    "media_error_code", "media_network_state", "media_ready_state",
    "error_hint", "elapsed_ms", "learn_type", "content_id",
}


def sanitize_metadata(value: Optional[dict[str, Any]]) -> dict[str, Any]:
    if not value:
        return {}
    clean: dict[str, Any] = {}
    for key, item in value.items():
        if key not in _METADATA_KEYS:
            continue
        if key == "frames" and isinstance(item, list):
            frames = []
            for frame in item[:8]:
                if not isinstance(frame, dict):
                    continue
                file_name = frame.get("file")
                if not isinstance(file_name, str) or not file_name:
                    continue
                safe_frame = {"file": file_name[:240]}
                for position in ("line", "column"):
                    number = frame.get(position)
                    if isinstance(number, int) and not isinstance(number, bool) and number >= 0:
                        safe_frame[position] = number
                frames.append(safe_frame)
            if frames:
                clean["frames"] = frames
            continue
        if isinstance(item, str):
            text = item.replace("\r", " ").replace("\n", " ").strip()
            if text:
                clean[key] = text[:160]
        elif isinstance(item, (int, float, bool)):
            clean[key] = item
    return clean
