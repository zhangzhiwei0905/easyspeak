# Realtime provider research

Verified on 2026-11-09. Public documentation research only; no paid calls or secret inspection.

## Existing application evidence

- `web/src/pages/Conversation.tsx:3`: `@elevenlabs/react` owns WebRTC transport. The page also owns connection state, transcript replacement, mute, quota countdown, cancellation and teardown. Extract transport without redesigning the page.
- `backend/app/routers/conversation.py:42`: `_request_conversation_token(...)` proxies ElevenLabs credentials server-side. The authenticated token route grants at most `min(600, balance_seconds)` and creates a pending conversation row.
- `backend/app/models/quota.py:40`: `ConversationSession` currently has no provider discriminator; `conversation_id` is unique and nullable. Existing rows must migrate as ElevenLabs, not whatever provider is currently selected.
- `backend/app/utils/quota.py:220`: `settle_session(...)` currently assumes ElevenLabs. `call_duration_secs` is authoritative for ElevenLabs; browser duration alone is explicitly unverified.
- `backend/scripts/reconcile_conversation_usage.py:79`: reconciliation currently queries pending/unverified sessions without provider filtering. Do not query Qwen IDs against ElevenLabs.
- `backend/app/models/app_setting.py`: `AppSetting` is a persisted key/value store. `backend/app/utils/provider.py` provides `get_setting`, `set_setting`, and secret masking. Its existing text/image resolver must not accidentally inherit or expose voice credentials.
- `backend/app/routers/admin.py:287`: existing authenticated configuration GET/PUT conventions can be reused for a separate conversation config resource.
- `web/src/pages/Admin.tsx:159`: settings currently renders `AISettingsPanel`; add a dedicated voice provider section without coupling it to text/image save operations.
- `backend/app/main.py:79`: startup uses `create_all` plus incremental schema helpers. `create_all` alone does not alter existing conversation tables. Test migration twice on an old schema and on a fresh schema.
- `web/tests/conversation.spec.ts:5`: tests currently replace the ElevenLabs import in page source. Refactoring transport requires a stable test seam and coverage for both adapters.

## Verified newest Qwen model

- Model: `qwen3.8-omni-flash-realtime`; default voice listed as `Tina`.
- Sources: https://help.aliyun.com/zh/model-studio/qwen3-8-omni-flash-realtime and https://help.aliyun.com/zh/model-studio/realtime
- English input/output supported. Supports WebSocket, WebRTC and AOQ.
- Beijing audio price: CNY 6 input / 12 output per million tokens. Text input/output: CNY 1.5 / 4.5 per million tokens. Audio output and its accompanying text are charged separately. Context can add usage: fresh-audio estimates are not total session cost.
- History media limits (100 audio turns / 600 audio seconds) are history retention limits, NOT a ten-minute session cutoff.
- Region/workspace/API key must match. Recommend Beijing for a mainland deployment, pending deployment confirmation; configuration must allow Singapore rather than hardcoding a global endpoint.

## WebRTC contract

Source: https://help.aliyun.com/zh/model-studio/omni-realtime-webrtc-access

- Regional endpoint: `https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/api/v1/webrtc/realtime?model=qwen3.8-omni-flash-realtime`, or `{WorkspaceId}.ap-southeast-1.maas.aliyuncs.com` for Singapore.
- POST SDP with `Content-Type: application/sdp` and Bearer API key. An application backend forwards offer/answer SDP; no AOQ token is required. Long-lived API keys stay server-side.
- Native browser WebRTC; no dedicated Alibaba WebRTC SDK. RTP carries audio; DataChannel carries model events/text.
- Wait for `session.created`, send `session.update`, then wait for `session.updated` before enabling upstream media. A connected peer alone is not model readiness.
- WebRTC only supports VAD mode, not Manual mode. Do not send PCM `input_audio_buffer.append` through this transport.
- `response.audio.done` means generation ended, not that local playback finished.
- No independently verified server-side attach/control API or per-session duration lookup was found in the examined docs. This is a research limitation, NOT proof such APIs cannot exist. A backend SDP proxy alone cannot enforce termination of direct browser-to-provider media. Client DataChannel usage reports must not become verified billing.

## WebSocket/events contract

Sources:
- https://help.aliyun.com/zh/model-studio/omni-realtime-websocket-access
- https://help.aliyun.com/zh/model-studio/client-events
- https://help.aliyun.com/zh/model-studio/server-events

- Wait for `session.created` / `session.update` / `session.updated` before audio input.
- `semantic_vad` is available for Qwen3.8 and filters background/backchannels; evaluate it for learner pauses. `semantic_vad_ec` is more interruption-sensitive and targets customer-service/business scenarios; do not assume it is best for tutoring.
- `response.cancel` cancels model response; playback cancellation and stale queue suppression still belong to the application.
- `response.done` contains usage. Deduplicate by provider response ID and retain final available usage, including terminal/cancelled responses; no missing telemetry should be represented as zero confirmed cost.
- A backend-owned upstream WebSocket permits trusted receipt of usage and a server-controlled connection deadline. This adds audio forwarding bandwidth, browser PCM capture/resampling/playback code and lifecycle complexity compared with direct WebRTC.
- Backend-observed connected duration is application practice-time accounting, not a provider invoice duration. Token usage, currency estimates, and user quota seconds must remain distinct.

## Confirmed backend relay decision and exact WS contract

The user selected backend relay on 2026-11-09 to retain backend control of Qwen session duration. Direct Qwen WebRTC/AOQ is excluded from the planned implementation.

Further original-document inspection confirmed:

- Beijing WS: `wss://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/api-ws/v1/realtime?model=qwen3.8-omni-flash-realtime`.
- Singapore WS: `wss://{WorkspaceId}.ap-southeast-1.maas.aliyuncs.com/api-ws/v1/realtime?model=qwen3.8-omni-flash-realtime`.
- Official guidance favors workspace-specific domains for Qwen3.8/current capabilities.
  The initial blanket rejection of legacy hosts is superseded by the authorized
  zero-audio probe in `existing-aliyun-key-probe.md`: the exact target model and
  actual tutor `session.update` initialized on Beijing's shared
  `wss://dashscope.aliyuncs.com/api-ws/v1/realtime?model=qwen3.8-omni-flash-realtime`.
  The approved follow-up allows only this host/model with empty workspace + Beijing;
  valid workspace keeps its regional host. Invalid workspace, unsupported model/region
  and workspace-less Singapore fail closed. This is not a guarantee of newer
  features, ongoing compatibility or full speech quality/cost. No runtime fallback,
  arbitrary endpoint field or implicit text/image key inheritance is permitted.
- Mono PCM16LE input at 16000 Hz and output at 24000 Hz provide the selected compatible baseline. Prefer nested `session.audio.input.format`, `session.audio.output.format` and `session.audio.output.voice` rather than legacy flat format/voice keys.
- Learner transcription is `session.input_audio_transcription: {"model":"qwen3-asr-flash-realtime"}`; the documented model value is fixed. SDK `enable_input_audio_transcription` is not a top-level protocol field.
- User events: `conversation.item.input_audio_transcription.delta` and `.completed`, with completed `transcript` as the final text. Assistant events: `response.audio_transcript.delta` and `.done`. Audio: `response.audio.delta`; interruption detection: `input_audio_buffer.speech_started`.
- `response.cancel` errors when no response is active; handle that race without turning an otherwise healthy session into a fatal error.
- The examined current client reference does not document `conversation.item.truncate`, item deletion or a comparable history-edit control. Do not import an OpenAI event or claim exact unplayed-context removal. Real practice quality must validate interruption continuation before enablement.
- `backend/requirements.txt:2` has `uvicorn[standard]`, but no explicit WebSocket client requirement. Declare/test the direct dependency used by the relay.
- `deploy/nginx-easyspeak.conf:17` currently proxies `/api/` without explicit WebSocket Upgrade/Connection headers. Add and test a relay-specific proxy configuration.
- Raw PCM is 32 KB/s input plus 48 KB/s output, about 48 MB over a fully active ten-minute call before base64/transport overhead. Server egress and model usage are distinct costs.

## Implementation verification gates

Freeze representative event fixtures in tests before adapter code. Production proxy upgrade/timeouts, real Qwen acceptance of the chosen nested session configuration, ASR usage charges, WebView audio behavior, multi-worker ownership, crash recovery and interruption continuation still require implementation/opt-in runtime validation. Public docs are not evidence of a successfully connected paid session. Do not assume a deployment or server restart leaves old tables or abandoned sessions correct.

## Validation references

- `backend/tests/test_conversation.py`: token/auth/no-store/error behavior.
- `backend/tests/test_quota.py`: grants, settlement, duplicate reports and reconciliation.
- `web/tests/conversation.spec.ts`: connection, permission, transcript, mute, cancellation and page lifecycle.
- `.trellis/spec/frontend/realtime-conversation.md`: existing security, UX, lifecycle, quota and release contracts.
- `web/package.json`: `npm run lint`, `npm run build`, `npm test` (Playwright).

The web fetch helper rejected this host's fake-IP resolution. Original public pages were instead inspected with Python urllib; no network security configuration was changed.
