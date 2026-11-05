# Voice Release 20261105-175044

Date: 2026-11-05, Asia/Shanghai.
Public site: `https://easyspeak.amazingzz.xyz`.
Entry: Profile -> voice conversation, or `/conversation` after sign-in.

## Scope

- Published the authenticated ElevenLabs WebRTC token proxy and enabled the
  existing Web/PWA conversation route/entry.
- Backend patch is exactly `app/config.py`, `app/main.py`, and
  `app/routers/conversation.py`. Staging was copied from the live backend,
  not the dirty local backend tree. Existing dependencies were hash-checked.
- API key and Agent ID are server-only settings; only the three
  `ELEVENLABS_*` environment values changed. Staged `.env` permissions 0600.
- Existing database URL and JWT secret verified unchanged. Database container
  remains `ea3dee60e4141398b25bc532f0fb36afe1fb94203f8091f4850df556348d50df`.
- No migrations, content imports, learning submissions, SMS calls, native
  builds, Git staging or commits. The API container was recreated.

## Layout And Integrity

Paths below are relative to `/home/zhangzhiwei/apps/easyspeak`.

- Live backend: `releases/backend-20261105-175044`.
- Live web: `releases/web-20261105-175044`.
- Previous backend: `releases/backend-20261103-084622`.
- Previous web: `releases/web-20261105-154911`.
- Upload helpers/artifacts: `releases/upload-voice-20261105-175044/`.
- State, private database backup: `releases/conversation-20261105-175044/`.
- Backup SHA256:
  `9fa95fff6f6edf6fa76ae016f1ba25bedb2fb34266f87d9ce312455e524f55ff`.
- New image:
  `sha256:f1a26f4cb4fabe049a2c793a68eb54cc9ae22e36efc7ebc2d5a59e6d89e6c076`.
- Rollback image: `easyspeak-api:rollback-20261105-175044`.
- Public index SHA256:
  `557d8a919d70b09284052c9f76d402565a8706a15f5e7f5509e9a17baa2b8d85`.
- Main JS: `/assets/index-D2SFvxlW.js`; CSS: `/assets/index-DRsMZ0Qr.css`.
- Package secret scan passed for all 66 backend/static files.
- Previous content-hashed resources and Workbox scripts were retained.

## Agent Configuration

- Private/authenticated access; English first message; existing prompt and
  voice preserved; server duration limit 600 seconds.
- User transcript, agent response/correction, interruption and audio client
  events enabled.
- Recording disabled for new sessions; existing history not targeted.
  Transcript retention is unchanged and should not be confused with audio
  recording being disabled.

## Verification

- Frontend lint/build pass; existing large-chunk warning remains.
- Current focused browser regression: 28 passed (conversation + Profile).
  Earlier full frontend run: 128 passed, followed by final 15-case voice
  regression. No claim that the full suite was rerun in this release turn.
- Related backend tests: 12 passed.
- Release helper unit tests: 10 passed (voice + static safety).
- Staged image: 8 voice proxy tests pass using SQLite and `--network none`.
- Staged image can obtain a real token from ElevenLabs on the server.
- Live API healthy; token route registered; missing/invalid authentication
  rejected by the public endpoint.
- Public entry/JS/CSS hashes match local build. `sw.js` is no-cache and sends
  conversation requests through NetworkOnly, before general API caching.
- Public real-browser login gate and mocked authenticated route entry tested
  at 390/1440px, with no overflow or page errors. No production account or
  learning data was used for those UI checks.
- Local real voice smoke used a temporary SQLite database, real EasySpeak
  login/JWT/token proxy and Chrome WebRTC with a synthetic microphone.
  Agent transcript and a nonzero remote audio signal were observed; mute,
  unmute and ending/releasing captured tracks passed with no browser errors.
- First smoke had a reporting/child-process teardown race, not a voice
  connection failure. The process exit promise is now registered before
  termination and reused, avoiding a missed child `exit` event.
- Two smoke sessions were confirmed done by the official API:
  durations 2s and 1s; raw `cost` / `charging.call_charge` values 9 and 8;
  `llm_charge` 0; `has_audio` false for both. These are raw API billing
  fields, not dollar amounts. No additional calls made by public UI smoke.

## Remaining Acceptance

- Physical-device microphone permission, real user speech recognition,
  natural interruption and audible output quality need user confirmation.
- Automated smoke ended after the first agent greeting; it did not observe
  a user transcript and does not establish natural turn-taking.
- Local full backend suite previously had one unrelated distractor ranking
  failure. Distractor files were excluded from this release.
- Physical-device PWA upgrades were not exercised.
- Trellis task stays in progress; do not archive on deployment alone.

## Rollback

Only while this remains the active release:

```sh
ssh aliyun 'python3 /home/zhangzhiwei/apps/easyspeak/releases/upload-voice-20261105-175044/release_conversation.py rollback --release 20261105-175044 --folder /home/zhangzhiwei/apps/easyspeak/releases/upload-voice-20261105-175044 --root /home/zhangzhiwei/apps/easyspeak'
```

Restores the previous API and frontend with compatibility assets retained.
Do not restore the database backup: no schema change was made, and restoring
would overwrite subsequent user activity. Live rollback was not exercised.

Local public evidence: `.stitch/deployments/20261105-175044/`.
Synthetic session screenshot: `screenshots/voice-live/session-ended.png`.
