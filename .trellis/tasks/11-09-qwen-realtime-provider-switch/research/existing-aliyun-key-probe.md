# Existing Aliyun credential — minimal realtime probe

Date: 2026-11-09, Asia/Shanghai.

## Authorization and boundaries

The user requested checking whether the application's existing Aliyun API key
can be used for Qwen realtime. The probe ran in the existing production API
container through the established SSH alias, using `resolve_provider(db)` to
read the effective credential in place. No key value was printed, exported,
returned to the local machine, or written into this repository.

No deploy, package install, database write, environment change, provider switch,
recording or media transfer occurred. Two short realtime sessions were opened
and closed. Zero audio input frames and zero response-generation requests were
sent. This is not a measured invoice result or a guarantee of zero charges.

## Existing configuration (non-secret metadata)

- Effective text/image host: `dashscope.aliyuncs.com`.
- Text API path: `/compatible-mode/v1`.
- Effective text model: `deepseek-v4.1-flash-1017`.
- Effective API key source: database `ai.api_key`; image configuration currently
  inherits the same key.
- No workspace/realtime configuration keys were found in `app_settings`, and no
  workspace/realtime environment configuration was present in the API container.
- Existing container WebSocket client version: `17.4`. It was not changed; the
  implemented release's declared/tested dependency remains `15.0.1`.

## Observations

1. Authenticated `GET /compatible-mode/v1/models`: **HTTP 200**; response includes
   exactly `qwen3.8-omni-flash-realtime` among other realtime model IDs.
2. Minimal authenticated WebSocket connection to
   `wss://dashscope.aliyuncs.com/api-ws/v1/realtime?model=qwen3.8-omni-flash-realtime`:
   **`session.created`**, returned model **`qwen3.8-omni-flash-realtime`**.
3. A second connection sent the actual `TUTOR_SESSION` object from
   `backend/app/utils/qwen_relay.py` in one `session.update` event:
   **`session.updated`**, returned model **`qwen3.8-omni-flash-realtime`**.
   Accepted settings:
   - modalities: `['text', 'audio']`;
   - turn detection: `semantic_vad`; returned `create_response: true` and
     `interrupt_response: true`;
   - input transcription model: `qwen3-asr-flash-realtime`;
   - input/output PCM, output voice `Tina`.
   The echoed audio configuration did not include sampling rates; no waveform was
   tested, so this does not independently validate actual resampling/playback.
4. No workspace ID was returned in session metadata or workspace response headers.

## Conclusion and rollout caveats

**The existing key is accepted for the target realtime model and the current
application session configuration. A separate new API key is not required on
this evidence.** Real microphone recognition, speech generation, interruption,
latency, echo behavior, quota settlement and invoice cost remain untested.

The shared compatibility endpoint actually worked for this key and model today,
contrary to an overly broad inference that it could never initialize this model.
Official regional/workspace guidance still favors workspace-specific hosts for
new capabilities. The subsequent approved follow-up explicitly revises the local
resolver policy: valid nonempty workspace retains its regional host; empty
workspace + Beijing uses only the exact shared URL above. Invalid nonempty
workspace, unsupported region/model and workspace-less Singapore remain invalid.
Readiness and relay share endpoint validation with no arbitrary URL field or
runtime retry/fallback. Offline regression evidence is in `../implementation-report.md`.
This does not authorize deployment or promise newer-feature/ongoing support.
The follow-up makes no further live calls and does not retrieve the production key.

The same existing key can be configured explicitly as the backend-only
`QWEN_REALTIME_API_KEY`. The current implementation deliberately does not
silently inherit text-model credentials from the database. Do not change existing
text/image credentials or enable Qwen globally merely because this probe passed.
