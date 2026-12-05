# v0.27.11 - Speaking STT ISO 639-3 Fix, Recorder Readiness & Signed Android APK - 20261205-123836

Date: 2026-12-05 12:38:36 Asia/Shanghai

## Release identity

- Site: https://easyspeak.amazingzz.xyz
- Pre-deploy live health: `{"status":"ok","version":"0.27.10"}`.
- Version: **0.27.10 -> 0.27.11** (PATCH +1 under `.trellis/spec/backend/release-versioning.md`: accept ElevenLabs Scribe v3 ISO 639-3 `"eng"`, reject non-Latin echoes under hinted `"en"`, add microphone capture readiness/tail-flush/level meter + non-empty chunk error reporting, prevent PostgreSQL 25s idle-transaction kills on speaking STT/LLM/TTS awaits, and release signed OTA-capable Android APK `v0.27.11` / `versionCode 5`).
- Work commit: `36d8806`.
- Web release identity: `20261205-123836`; changelog label `2026-12-05 12:38:36` Asia/Shanghai.
- API container activation (`easyspeak-api-1`): `2026-12-05 13:16:05` Asia/Shanghai (`2026-12-05T05:16:05.01461361Z`).
- Public health after activation: `{"status":"ok","version":"0.27.11"}`.

## Shipped changes

- **ElevenLabs STT ISO 639-3 & input hygiene (`backend/app/utils/speaking_audio.py`, `backend/app/routers/speaking.py`)**:
  - Root cause confirmed on live ElevenLabs `scribe_v3`: `language_code` returns `"eng"` (ISO 639-3) for English audio rather than `"en"`, which caused `speaking_audio.py` to reject valid English speech with `422 not_english`. Added `_normalize_english_language()` accepting `"en"`, `"eng"`, and `"en-*"` normalized to `"en"`.
  - Rejected non-Latin transcripts (e.g. Chinese spoken under hinted `language_code="en"`) with `unsupported_language` and punctuation-only transcripts with `empty_transcript`.
  - Stripped MIME codec suffixes (e.g. `audio/webm;codecs=opus` -> `audio/webm`) in the multipart upload and added safe metadata-only diagnostic warnings on STT failures.
- **PostgreSQL 25s `idle_in_transaction_session_timeout` guard (`backend/app/routers/speaking.py`, `backend/app/utils/speaking_evaluator.py`)**:
  - Added `db.rollback()` before `await speaking_audio.transcribe_audio(...)`, `await chat_completion(...)` (both `evaluate_transcript` and `generate_summary`), `_finish_summary`, and `await speaking_audio.synthesize_speech(...)`, snapshotting required identifiers/score attributes prior to rollback and re-querying ORM rows before commit.
- **Frontend speaking recorder readiness & UX (`web/src/hooks/useSpeakingRecorder.ts`, `web/src/pages/Speaking.tsx`, `web/src/pages/Speaking.css`)**:
  - Added a real-stream microphone warmup gate (`requesting` until active `AudioContext`/`AnalyserNode` signal peak > `0.0004` + initial chunk, capped at `3000ms` / `2500ms`) so CoreAudio / Bluetooth HFP warmup (~1.5–3s) is excluded from elapsed speech time instead of clipping short answers into `empty_transcript`.
  - Added `180ms` tail-flush (`stopping`) before finalizing real-stream recordings, switched iOS Safari `audio/mp4` to monolithic `recorder.start()` without 250ms timeslice, replaced the silent `chunks.length === 0` early return with an explicit user alert, exposed a live 4-bar `.speaking-mic-meter`, and cleared `pendingRecording` ("重试评价") on non-retryable `4xx` responses.
- **Signed OTA-capable Android APK (`android/app/build.gradle`)**:
  - Bumped `versionName` to `"0.27.11"` (`versionCode 5`), synced all 4 Capacitor plugins including `@capgo/capacitor-updater@8.54.2` (`autoUpdate: false`, `resetWhenUpdate: true`) and native `NativeUpdaterPlugin`, and built a release-signed APK.

## Guarded Web + Backend deployment

`deploy/release_v02711.py` deployed the 4-file backend patch (`app/config.py`, `app/routers/speaking.py`, `app/utils/speaking_audio.py`, `app/utils/speaking_evaluator.py`) alongside the rebuilt Web/PWA bundle.

- Upload: `/home/zhangzhiwei/apps/easyspeak/release-uploads/20261205-123836`
- Release state: `releases/achievement-20261205-123836/state.json`
- Previous backend/Web: `backend-20261205-121240` / `web-20261205-121240`
- Current backend/Web: `backend-20261205-123836` / `web-20261205-123836`
- Candidate image: `sha256:27e9aacc73026a689537b6a3a28434461316fbd75e87200237c8df717d977792` (`easyspeak-api:achievements-20261205-123836`)
- Previous/rollback image: `sha256:0ccffc16e2e8e530507efdc992e234604af5fb14a1b6d5a0e2d33e137ce08ae2` (`easyspeak-api:rollback-20261205-123836`)
- Database backup: `database.dump`, `1658122` bytes, SHA-256 `8491eff6add7c7fd6228decd24f69a6d975cf47e8297103eb0cabe38dff74958`.
- Re-linked `/home/zhangzhiwei/apps/easyspeak/web/downloads -> /home/zhangzhiwei/apps/easyspeak/downloads`.

## Signed Android APK & Staged Mobile OTA Draft (`v0.27.11`)

- **Android APK (live via `easyspeak-latest.apk` symlink & `app.mobile_release.android`)**:
  - Latest alias URL: `https://easyspeak.amazingzz.xyz/downloads/easyspeak-latest.apk` (`-> EasySpeak-v0.27.11-release.apk`)
  - Versioned URL: `https://easyspeak.amazingzz.xyz/downloads/EasySpeak-v0.27.11-release.apk`
  - Package: `xyz.amazingzz.easyspeak`, `versionName = "0.27.11"`, `versionCode = 5`
  - Size: `8373388` bytes
  - APK SHA-256: `6d9f774cadb6a4de290a56376703c8e6399a3e0ca7c04f9418f071383d16dd6d`
  - Signer #1 DN: `CN=EasySpeak, OU=Mobile, O=EasySpeak, L=Shanghai, ST=Shanghai, C=CN` (cert SHA-256 `fb42b5c70db70e21cda2bf86111d68b09f14caac5d0e78de8f10529c564f1e29`)
- **Staged Mobile OTA Draft (`pending_ota`, live `ota` preserved at `v0.27.10`)**:
  - Bundle URL: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.27.11.zip`
  - Size: `3713017` bytes
  - Bundle SHA-256: `7769b618845520eba517d0becc05e6c0c6f7921a05be906343fa83f1fb9c6245`
  - Gate: `min_native_version = 0.26.1`, `min_native_build = 4`, `mandatory = false`

## Artifact hashes

- Backend archive (`backend-patch.tar.gz`) SHA-256: `370ef43b91121e3f703cb86570ea79b4a98d006fbfbc8d34f3a4da87002b4471`
- Web archive (`web.tar.gz`) SHA-256: `6c40f8dcd7c2f5aac3130ed87f4986d0a03b48e87f98d1ad68a987d563dff2c2`
- Release `manifest.json` SHA-256: `edfc01b45770c6b49c4057d83cc13708369bdac19876d6789379244eea2ea5d3`
- Public `index.html` SHA-256: `b54f9931211324196261f254a42fd75a122872f5c4978537dc98bd3d4b8e572a`
- Public `sw.js` SHA-256: `175f5ff8553cbe1f4c5440f57adb7a375c67e95c34f733f2ed383d916e4b26a1`
- Public main JS (`assets/index-JRwO4GiQ.js`) SHA-256: `5a0baf4ce90e7061f18a58ea8b45370265352ca4093a901fda9339c3beb42874`
- Public main CSS (`assets/index-BtM-VH9Q.css`) SHA-256: `8dd3a81b58fab06dcb4220247853769df928b73f7ed2a0dda3ecb8090906d5be`

## Verification

- Backend unit tests (`test_speaking.py` 17, `test_admin_speaking.py` 10, `test_app_release.py` 6, `test_autofill.py` 10, `test_admin_content_ai.py` 49): 92/92 passed.
- Web lint (`cd web && npm run lint`) & Web build (`cd web && npm run build`): passed cleanly.
- Playwright pre-release suites (`tests/changelog.spec.ts`, `tests/speaking.spec.ts`, `tests/admin.spec.ts`, `tests/mobile-update-modal.spec.ts`): 64/64 passed.
- Local & server isolated `--network none` smoke (`release_v02711_smoke.py`): passed.
- Signed Android APK (`apksigner verify`, `aapt2 dump badging`, `assets/capacitor.config.json` inspection): passed.
- Live verification on `https://easyspeak.amazingzz.xyz`:
  - `GET /api/v1/health` -> `200 {"status":"ok","version":"0.27.11"}`.
  - `GET /api/v1/app/release-notes` -> `200`, `current_version: "0.27.10"`, `items: ["0.27.10", "0.27.9", "0.27.7"]`.
  - `GET /api/v1/app/update-check?platform=android&native_version=0.27.11&native_build=5` -> `200`, `action: "none"`.
  - `GET /api/v1/app/update-check?platform=android&native_version=0.26.1&native_build=4&bundle_version=0.27.10` -> `200`, `action: "native_update"`.
  - `GET /downloads/easyspeak-latest.apk`, `GET /downloads/EasySpeak-v0.27.11-release.apk`, and `GET /downloads/ota/easyspeak-ota-0.27.11.zip` -> `200` with exact sizes & SHA-256 hashes.
  - Public Web assets (`163` files from `manifest.json`) verified byte-for-byte; server permission audit clean (`[]`).
  - Live `speaking_audio.transcribe_audio` probe on ~0.65s synthesized `"Thank you."` inside `easyspeak-api-1` -> `TranscriptResult(text='Thank you.', language_code='en', language_probability=1.0, audio_duration_seconds=0.6501875)`.

## Rollback

```bash
cd ~/apps/easyspeak/release-uploads/20261205-123836
umask 022
python3 release_v02711.py rollback \
  --release 20261205-123836 \
  --folder "$PWD" \
  --root "$HOME/apps/easyspeak"
ln -sfn /home/zhangzhiwei/apps/easyspeak/downloads /home/zhangzhiwei/apps/easyspeak/web/downloads
```
