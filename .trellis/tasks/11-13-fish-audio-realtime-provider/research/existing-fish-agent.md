# Existing Fish Agent lookup

User authorized a read-only lookup through the existing backend `FISH_API_KEY`
on 2026-11-13. No key, prompt, token or upstream response body was printed, and
no Agent/session mutation or paid audio call occurred.

`GET https://api.fish.audio/v1/agent/agents` returned HTTP 200 with one Agent:

- Name: `英语口语陪练老师`
- Agent ID: `1b3480ded54d471f995371ae199a2390`
- Workspace ID: `e3de50d38a4a4e3199d5227195b8e27b`
- Status: `active`

`GET /v1/agent/agents/1b3480ded54d471f995371ae199a2390/config` returned HTTP
200. Selected non-secret fields:

- `voice.engine = live3`
- `voice.speaking_language = en`
- `voice.tts_model = drama-3` (cascade fallback, not the selected primary engine)
- `voice.voice_id = fedd4495ae0047fcab4a855064fdec68`
- `conversation.interruptible = true`
- `conversation.record_audio = false`
- `conversation.max_duration_seconds = 1200`

This is the config endpoint's current draft view, not independent proof of every
published field. Before activation, set the hard cap to 600 seconds, publish,
and verify the published runtime behavior. EasySpeak's per-user backend deadline
remains necessary because balances can be below 600 seconds and Fish does not
support a per-session duration override.

## Approved cap update

The user explicitly approved changing only the maximum duration and republishing.
On 2026-11-13:

- `PATCH /v1/agent/agents/1b3480ded54d471f995371ae199a2390/config` with only
  `{"conversation":{"max_duration_seconds":600}}` returned HTTP 200.
- `POST /v1/agent/agents/1b3480ded54d471f995371ae199a2390/publish` returned
  HTTP 200 and version 4.
- Config read-back returned `max_duration_seconds = 600`.

No other field was intentionally changed. No conversation session was created.
