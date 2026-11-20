# v0.18.0 - scenario translation speaking - 20261120-104359

Date: 2026-11-20 10:43:59

- Site: https://easyspeak.amazingzz.xyz
- Version: **0.17.1 -> 0.18.0** (MINOR). Web release identity `20261120-103703`; the corresponding changelog label is `2026-11-20 10:37:03`.
- Commits: speaking API `aa6b25e`; speaking Web UI `319abad`; release instructions `03d8f4b`; release wrapper, version and changelog `ba97ba8`.
- API activation: container started at `2026-11-20T02:43:26.041821033Z`, or `2026-11-20 10:43:26` Asia/Shanghai.
- Web activation: symlink switched at `2026-11-20 10:43:59` Asia/Shanghai.

## Scope

Add `/practice/speaking`: a learner starts a real-life scene, sees ten Chinese
prompts in order, records one English translation at a time, and receives
immediate transcript-based feedback. ElevenLabs is the only STT and TTS
provider. The production text evaluator is `deepseek-v4.1-flash-1017` through
the DashScope OpenAI-compatible endpoint.

Feedback covers semantic accuracy, grammar, text organization, naturalness and
context fit. It can explain substitutions such as `would` versus `could`, show
the smallest correction, give the most natural version and provide up to two
alternatives. It does not score pronunciation, accent, pace, pauses or acoustic
fluency. Raw recordings are request-local and are never persisted.

The release is default-independent of the existing realtime conversation
provider policy and does not change its quota, history or provider choice.

## Guarded deployment

Production received five non-secret speaking settings while retaining the
existing ElevenLabs API key and API base:

```dotenv
SPEAKING_ENABLED=true
ELEVENLABS_STT_MODEL=scribe_v3
ELEVENLABS_TTS_MODEL=eleven_multilingual_v2
ELEVENLABS_TTS_VOICE_ID=cjVigY5qzO86Huf0OWal
SPEAKING_MAX_AUDIO_SECONDS=30
```

`deploy/release_speaking.py` reuses the guarded versioned release flow and
packages exactly these nine backend files:

```text
app/config.py
app/main.py
app/models/__init__.py
app/models/speaking.py
app/routers/speaking.py
app/schemas/speaking.py
app/utils/speaking_audio.py
app/utils/speaking_evaluator.py
app/utils/speaking_seed.py
```

The wrapper verified archive scope and hashes, static hashes, the staged
runtime diff and config/manifest version agreement. It preserved the live
runtime and environment except for `APP_VERSION`, tagged the old image for
rollback, took a fresh `pg_dump`, checked the idle realtime lease/transport
guard before restart, and restored the previous backend automatically if the
new API did not report `0.18.0`.

- Release files: `release-uploads/20261120-103703/`.
- API and Web: `releases/backend-20261120-103703`, `releases/web-20261120-103703`.
- API image: `easyspeak-api:achievements-20261120-103703`.
- Upload hashes: manifest `697089c27a26ff22e95aea2d13c619dd84d91a27e7189d930fc7196f927f22af`; backend patch `f60cee3c31a261bb183b2fd4129fddffdd4093e5bfd82c9d97eccfca6685ba9b`; Web archive `a4d879454ce48efd642192ff50a0cfc2b4a263d609ec693c50d54ebc8473c232`.
- Release state: `releases/achievement-20261120-103703/state.json`.
- Database backup: `releases/achievement-20261120-103703/database.dump`, 514565 bytes, mode `0600`, SHA-256 `5609e8c19d2adb68179a142b529d620e45a195cd1c7f92b8e9e9df09c63bf6d8`.
- Environment backup: `env-backups/.env.20261120-103703`, mode `0600`, SHA-256 `9d9158fd3b39f086d2e41659ac3550625fbee11ffaf0886c01f8f0d811590e1b`. The original 1462 bytes are byte-identical to the prefix of the active 1634-byte `.env`.
- Previous targets: `releases/backend-20261118-170159`, `releases/web-20261118-170159`; rollback image `easyspeak-api:rollback-20261120-103703`.

## Verification

- Offline checks passed: 10 focused speaking tests; 503 full backend tests with 34 isolated-PostgreSQL cases skipped by their existing precondition; 93 deploy release tests; 15 changelog Playwright cases; and the clean feature-on production build.
- The isolated candidate image passed the network-disabled SQLite speaking smoke. It created and read the four speaking tables, exercised immediate attempt evaluation with mocked providers, rejected cross-user access and persisted no original audio.
- A minimal paid ElevenLabs TTS->STT smoke passed with 20523 audio bytes, a 25-character English transcript, detected language `eng` and 1.2074375 seconds duration.
- Server-local and public health both returned `0.18.0`. API startup logs were clean.
- PostgreSQL has all four tables. The `hotel-check-in` scene has exactly ten prompts. `speaking_attempts.audio_duration_seconds` is the only audio-named field; there are no `bytea` or OID audio columns.
- A request to `/api/v1/speaking/scenes` with an invalid Bearer token returned `401` and `Cache-Control: no-store`.
- Public `/` and `/sw.js` returned `200` with `Cache-Control: no-cache`; all **97/97** manifest files matched their SHA-256 digests. The service worker registers `/api/v1/speaking/` as `NetworkOnly` with `fetch(..., {cache: "no-store"})`.
- Production browser smoke at `/practice/speaking` rendered the login gate at 390px and 1440px, retained the direct route, and had no horizontal overflow.

No authenticated production microphone session, production evaluator response
or Safari/iOS device audio check was performed. Those remain user-account and
physical-device acceptance checks. No Git push was performed.

## Rollback

The code rollback keeps additive speaking tables and transcript data. It uses
the idle conversation guard, restores both previous versioned symlinks and
restarts with the saved previous image. The database dump is emergency
evidence only; do not restore it over ongoing production user data during a
code rollback.

```bash
cd ~/apps/easyspeak/release-uploads/20261120-103703
umask 022
python3 release_speaking.py rollback \
  --release 20261120-103703 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
```

After rollback, verify both public health and Web assets before declaring the
operation complete.
