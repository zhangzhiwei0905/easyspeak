# ElevenLabs speaking audio contract

Verified against the official ElevenLabs documentation on 2026-11-20.

## Speech to text

- Endpoint: `POST https://api.elevenlabs.io/v1/speech-to-text`
- Content type: `multipart/form-data`
- Authentication: server-side `xi-api-key`
- Required form field: `model_id`
- Audio field: `file`
- Supported input: major audio and video formats, 100 ms minimum audio.
- English can be specified with `language_code=en`.
- `no_verbatim=true` removes filler words, false starts and non-speech sounds for
  supported models. This feature evaluates written English quality, so verbatim
  fillers are not required.
- `tag_audio_events=false` and `diarize=false` are sufficient for one learner and
  one utterance.
- A synchronous response includes `text`, `language_code`,
  `language_probability`, ordered `words`, and optional `audio_duration_secs`.
- The documentation lists `scribe_v3` and also includes `scribe_v2` examples.
  The implementation must use an explicit configured model and verify account
  access before activation.

## Text to speech

- Endpoint: `POST https://api.elevenlabs.io/v1/text-to-speech/{voice_id}`
- Content type: `application/json`
- Authentication: server-side `xi-api-key`
- Required body field: `text`
- `model_id` defaults to `eleven_multilingual_v2`.
- The default response audio format is `mp3_44100_128`.
- `voice_id` is selected by the server; the browser cannot submit an arbitrary
  voice or endpoint.
- A successful response is the generated audio file.

## Repository evidence

- `backend/app/config.py` already defines `ELEVENLABS_API_KEY`,
  `ELEVENLABS_AGENT_ID`, and `ELEVENLABS_API_BASE`.
- The existing key and API base can be reused, but `ELEVENLABS_AGENT_ID` is not
  required for direct STT/TTS.
- The existing `/tts` route is Fish-first with Youdao/Baidu fallback and must not
  be reused for this feature without a strict provider-specific path.
- `backend/app/utils/provider.py` resolves the text model from database settings,
  then environment variables, then defaults. The code default is not hardcoded
  DeepSeek. The actual evaluator model must be configured and recorded.

## Security and privacy

- Never send the ElevenLabs API key to the browser.
- Never log audio bytes, multipart bodies, transcript text, TTS text, provider
  response bodies, voice IDs paired with user content, or API keys.
- Do not persist user audio. The browser may keep a short-lived Blob until the
  result is returned or the page is left.
- Provider-side retention remains subject to ElevenLabs account settings and
  the request's `enable_logging` policy. EasySpeak must not claim provider-side
  deletion or zero retention unless explicitly configured and verified.
