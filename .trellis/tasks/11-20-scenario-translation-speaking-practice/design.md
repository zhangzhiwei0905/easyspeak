# 情景翻译口语练习 - 技术设计

Status: implemented behind default-off switches. Offline verification is
recorded in `verification.md`; paid provider, production model, PostgreSQL and
physical-device activation still require separate approval.

## 1. Architecture and boundaries

Create a new scenario-translation practice path instead of adapting the
full-duplex `/conversation` page:

```text
Browser /practice/speaking
  -> authenticated scene and session APIs
  -> MediaRecorder creates one short English audio Blob
  -> POST attempt audio
       -> validate owner, scene, prompt, duration and file size
       -> ElevenLabs POST /v1/speech-to-text
       -> text LLM evaluator with a server-owned rubric
       -> validate structured feedback
       -> persist transcript and feedback, discard audio
  <- transcript + feedback
  -> user presses play
       -> POST attempt playback selection
       -> ElevenLabs POST /v1/text-to-speech/{voice_id}
  <- same-origin MP3 bytes
```

The browser never receives an ElevenLabs key. The speaking feature does not
create `ConversationSession` rows and does not call the realtime Agents SDK.
Existing conversation provider selection, quota, settlement and history remain
unchanged.

## 2. Configuration and readiness

Add backend-only settings:

```dotenv
SPEAKING_ENABLED=false
ELEVENLABS_STT_MODEL=scribe_v3
ELEVENLABS_TTS_MODEL=eleven_multilingual_v2
ELEVENLABS_TTS_VOICE_ID=
SPEAKING_MAX_AUDIO_SECONDS=30
```

Reuse `ELEVENLABS_API_KEY` and `ELEVENLABS_API_BASE`. The speaking feature is
ready only when all of these are present and valid:

- `SPEAKING_ENABLED=true`.
- API key and HTTPS API base.
- Allowed STT and TTS model IDs.
- A server-owned voice ID.
- A nonempty evaluator provider resolved from the existing text AI settings.
- At least one valid enabled scene containing exactly 10 prompts.

The feature uses one audio-provider family object:

```python
class SpeakingAudioProvider:
    async def transcribe(...)
    async def synthesize(...)
```

Only `ElevenLabsSpeakingAudioProvider` is implemented. There is no audio-provider
fallback. Fish, Qwen, Youdao and Baidu are absent from this dependency graph.

The text evaluator reuses `resolve_provider(db)` and `chat_completion()` from
`backend/app/utils/provider.py`, with temperature `0.2` and bounded output.
The current repository default is not guaranteed to be DeepSeek. Production
configuration must be checked before activation; every result records the
actual resolved model and whether it is DeepSeek.

## 3. Data model

Add a focused `backend/app/models/speaking.py`.

### speaking_scenes

- `id` integer primary key
- `slug` unique stable identifier
- `title`, `description`, `setting`
- `user_role`, `counterpart_role`, `register`, `difficulty`
- `communicative_goal`
- `objectives_json` for 2-4 learner goals
- `version` positive integer
- `enabled` boolean
- timestamps

### speaking_prompts

- `id` integer primary key
- `scene_id` foreign key
- `sequence` 1-10
- `chinese_text`
- `communicative_intent`
- `reference_answers_json`
- `key_language_json` for optional useful words/structures
- unique `(scene_id, sequence)`

### speaking_sessions

- `session_id` UUID string primary business identifier
- `openid` owner
- `scene_id`, `scene_version`
- `scene_snapshot_json` containing the frozen 10 prompts and scene metadata
- `current_sequence` 1-10
- `status` (`in_progress`, `completed`, `abandoned`)
- `started_at`, `completed_at`, `created_at`
- `summary_json`, `summary_model`, `summary_status`
- `best_attempt_ids_json` mapping sequence to the selected best attempt

### speaking_attempts

- `attempt_id` UUID string
- `client_attempt_id` idempotency UUID supplied by the browser
- unique `(session_id, client_attempt_id)`
- `session_id`, `openid`, `prompt_id`, `sequence`, `attempt_number`
- `transcript`
- `stt_provider`, `stt_model`, `stt_language`, `stt_language_probability`,
  `audio_duration_seconds`
- `evaluator_provider`, `evaluator_model`, `evaluator_is_deepseek`
- `feedback_json`
- `score`
- `created_at`

No audio column, object-storage upload or transcript-derived audio cache is
created. Schema setup follows the repository's additive startup migration
pattern. Fresh, populated and repeated SQLite/PostgreSQL initialization must be
tested.

Scene seeds are server-owned. The first vertical slice uses one 10-prompt scene;
the release target is a small curated set, not runtime generation. Sessions copy
a scene snapshot so later scene edits cannot change an active or historical
session.

## 4. API contracts

All routes are JWT-authenticated and return `Cache-Control: no-store`.

### GET /api/v1/speaking/scenes

Return enabled scene summaries only:

```json
{
  "scenes": [
    {
      "id": 1,
      "slug": "hotel-check-in",
      "title": "酒店入住",
      "description": "向前台办理入住并确认房间需求。",
      "difficulty": "basic",
      "prompt_count": 10
    }
  ]
}
```

### GET /api/v1/speaking/scenes/{scene_id}

Return scene metadata and all 10 Chinese prompts. Do not expose evaluator
prompts, provider credentials or reference answer audio.

### POST /api/v1/speaking/sessions

Request:

```json
{ "scene_id": 1 }
```

Validate the owner and enabled scene, freeze the scene version and create an
`in_progress` session at sequence 1. Repeated Start creates a new session; MVP
does not resume an abandoned session.

### POST /api/v1/speaking/sessions/{session_id}/attempts

`multipart/form-data`:

```text
prompt_id: integer
client_attempt_id: UUID
duration_ms: integer
audio: file
```

Flow:

1. Lock the owned session row.
2. Verify `in_progress`, expected prompt/sequence and no other attempt currently
   evaluating.
3. Check MIME signature, 2 MB maximum, 100 ms minimum and 30 s maximum.
4. Return an existing result if `client_attempt_id` was already completed.
5. Call ElevenLabs STT with `language_code=en`, configured model,
   `no_verbatim=true`, `tag_audio_events=false` and `diarize=false`.
6. Reject empty/oversized text or unusable language result without calling the
   evaluator.
7. Build the evaluator prompt and call the text LLM at temperature `0.2`.
8. Parse and validate JSON with Pydantic; allow one repair call at most.
9. Save the attempt and return the stored response.

Response:

```json
{
  "attempt_id": "uuid",
  "sequence": 3,
  "transcript": "I would appreciate it if you could help me.",
  "feedback": {
    "score": 88,
    "verdict": "good",
    "dimension_scores": {},
    "corrected_translation": "...",
    "most_natural_version": "...",
    "alternative_versions": [],
    "diagnoses": [],
    "overall_comment_zh": "...",
    "retry_focus": "..."
  },
  "evaluator": {
    "model": "deepseek-...",
    "is_deepseek": true
  },
  "can_advance": true
}
```

Do not advance `current_sequence` in this endpoint. The learner may retry the
same prompt first.

### POST /api/v1/speaking/sessions/{session_id}/advance

Request the next sequence only when the current prompt has at least one valid
attempt. Choose the current best attempt, persist the mapping, increment
`current_sequence` atomically, and return the next prompt plus progress. At
sequence 10, finalize the session and generate the summary instead.

### POST /api/v1/speaking/attempts/{attempt_id}/playback

Request:

```json
{ "variant": "corrected | natural | alternative", "alternative_index": 0 }
```

Resolve the owned saved attempt on the server, select only an existing evaluated
string, call ElevenLabs TTS, and return MP3 bytes. Reject arbitrary text and
cross-user access. Use a bounded in-process LRU keyed by
`(provider, voice_id, model, text)` and never switch provider on failure.

### GET /api/v1/speaking/sessions/{session_id}

Return owned session progress, best attempts and summary. This supports the
current page and post-completion refresh without introducing a full history
list.

## 5. Evaluation contract

The versioned prompt is in
`research/evaluator-prompt-v1.md`. The server constructs the user message from
the frozen scene snapshot and current prompt.

Dimensions and maximums:

| Field | Maximum |
| --- | ---: |
| `semantic_accuracy` | 30 |
| `grammar` | 25 |
| `expression_flow` | 20 |
| `naturalness` | 15 |
| `context_fit` | 10 |

The server computes `score` as the sum of validated dimensions. This avoids
trusting an inconsistent model-supplied total. Verdict ranges are derived
server-side from the computed score.

Each diagnosis may include a `contrast` block. The prompt requires it for modal
verbs, tense, collocation, register and similar confusions. The `would/could`
example is a release fixture:

- Chinese: `如果你能帮我拿一下行李，我会非常感激。`
- User: `I could be very grateful if you can help me carry my luggage.`
- Corrected: `I would be very grateful if you could help me carry my luggage.`
- Natural: `I'd really appreciate it if you could help me with my luggage.`

The evaluator must explain the conditional/politeness roles of `would` and
`could`, not merely replace one word.

The prompt explicitly forbids audio-based claims. Backend validation additionally
rejects a `pronunciation` field or unsupported diagnosis categories.

## 6. Scene summary

After sequence 10:

- Select one best attempt per prompt using highest score, then most recent on a
  tie.
- Compute the scene score as the rounded average of those 10 best scores.
- Aggregate dimension averages and issue types deterministically.
- Ask the text LLM for a bounded summary of strengths, recurring problems and
  2-3 recap prompts.

The LLM summary cannot alter deterministic scores. If summary generation fails,
store `summary_status=failed`, retain aggregates and offer retry. The page shows
the deterministic result immediately.

## 7. Frontend design

Add `/practice/speaking` behind `__SPEAKING_ENABLED__`:

- Scene selection page: compact list, difficulty, prompt count and Start.
- Practice page: scene identity, `进度 N/10`, Chinese prompt, role/intent, large
  microphone control and recording timer.
- Recording states: permission pending, recording, stopped/uploading,
  transcribing/evaluating, feedback, retry required.
- Feedback: transcript first, then score, at most one expanded contrast at a
  time, corrected/natural versions and playback buttons.
- Actions: `重录当前句`, `播放示范`, `下一句`; only one primary action at a time.
- Summary: scene score, dimension summary, recurring problems, recap prompts and
  `重新练习`.

Use the existing Playful Geometric tokens and AppShell. Avoid nested cards,
oversized hero sections and auto-play. Use lucide microphone, stop, play,
rotate and arrow icons with accessible labels. Text must wrap at 360/390 px.

Implement a small `useSpeakingRecorder` around `MediaRecorder`:

- request microphone only after user action;
- choose a supported MIME type for the browser;
- stop at 30 seconds;
- revoke Blob URLs and stop tracks on cleanup;
- never write audio to localStorage, IndexedDB, Cache Storage or Capacitor.

Playback fetches same-origin bytes after the user presses play, uses an in-memory
Blob URL and stops audio on retry, advance, summary and unmount.

## 8. Security, logging and operations

- Keys, voice ID, evaluator system prompt and provider payloads stay server-side.
- Do not log multipart bodies, STT response bodies, transcript text, model
  responses or TTS text.
- Fixed diagnostic codes cover permission denial, recorder format failure,
  upload too large, STT failure, evaluator invalid output, summary failure and
  TTS failure without raw content.
- Use `NetworkOnly` and `no-store` for the speaking APIs.
- Per-user rate limits apply to session creation, upload/evaluation and TTS.
- MVP does not deduct the existing realtime conversation quota and must state
  that practice text is retained locally for review while audio is not stored.
  A later billing decision is required before public paid rollout.

## 9. Compatibility and rollback

- Add the schema and APIs without modifying existing conversation tables.
- Guard the frontend route/navigation with `__SPEAKING_ENABLED__` and guard
  backend routes with `SPEAKING_ENABLED`.
- On backend readiness failure, return 503 and do not call any provider.
- Rolling back hides the route and stops new sessions. Additive tables remain;
  no user transcript data is dropped automatically.
- Keep ElevenLabs STT/TTS and evaluator model IDs configurable so a paid-provider
  incident can disable the feature without changing existing conversation
  providers.
